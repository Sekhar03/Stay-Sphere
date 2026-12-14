import { Queue, Worker, Job } from "bullmq";
import Redis from "ioredis";
import prisma from "@/lib/db/prisma";
import { sendEmail, getRentReminderTemplate } from "@/lib/email/mailer";
import { format, addDays, isSameDay, isBefore } from "date-fns";

const redisUrl = process.env.REDIS_URL;

let redisConnection: Redis | null = null;
if (redisUrl) {
  try {
    redisConnection = new Redis(redisUrl, {
      // Redis is optional for the reminder scan (it can run directly), so do
      // not keep an infinite reconnect loop alive when it is unavailable.
      maxRetriesPerRequest: 1,
      enableReadyCheck: false,
      enableOfflineQueue: false,
      lazyConnect: true,
      retryStrategy: (times) => (times > 2 ? null : Math.min(times * 250, 1000)),
    });
    redisConnection.on("error", (err) => {
      // Graceful error logging without crashing node process
      console.warn("[Redis] Connection notice:", err.message);
    });
  } catch (e) {
    console.warn("[Redis] Initialization failed:", e);
    redisConnection = null;
  }
}

export const RENT_REMINDER_QUEUE_NAME = "rent-reminders";

export const rentReminderQueue = redisConnection
  ? new Queue(RENT_REMINDER_QUEUE_NAME, { connection: redisConnection })
  : null;

/**
 * Calculate pro-rated rent when a tenant checks in mid-month during the
 * target billing month; returns full monthlyRent for prior-month residents.
 */
export function calculateProRatedRent(
  monthlyRent: number,
  checkInDate: Date | null | undefined,
  billingMonth: Date
): number {
  if (!checkInDate) return monthlyRent;
  const sameMonth =
    checkInDate.getUTCFullYear() === billingMonth.getUTCFullYear() &&
    checkInDate.getUTCMonth() === billingMonth.getUTCMonth();
  if (!sameMonth || checkInDate.getUTCDate() <= 1) return monthlyRent;

  const daysInMonth = new Date(
    Date.UTC(billingMonth.getUTCFullYear(), billingMonth.getUTCMonth() + 1, 0)
  ).getUTCDate();
  const remainingDays = Math.max(1, daysInMonth - checkInDate.getUTCDate() + 1);
  // Multiply before dividing to preserve integer precision before rounding
  return Math.round((monthlyRent * remainingDays) / daysInMonth);
}

/**
 * Idempotently generate monthly RentSchedule invoices for all active tenant
 * allocations for the current billing month (1st of month -> due on 5th).
 * Uses a single batch INSERT ... ON CONFLICT DO NOTHING (skipDuplicates) instead of 2N queries.
 */
export async function generateMonthlyRentInvoices(referenceDate = new Date()): Promise<number> {
  const billingMonth = new Date(
    Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth(), 1)
  );
  const dueDate = new Date(
    Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth(), 5)
  );

  const activeAllocations = await prisma.tenantAllocation.findMany({
    where: { isActive: true },
    include: {
      bed: {
        include: {
          room: true,
        },
      },
    },
  });

  const initialStatus = referenceDate > dueDate ? "DUE" : "UPCOMING";
  const rows: {
    tenantProfileId: string;
    billingMonth: Date;
    dueDate: Date;
    amount: number;
    lateFee: number;
    totalPayable: number;
    status: string;
  }[] = [];

  for (const alloc of activeAllocations) {
    const baseRent = Number(alloc.bed?.room?.monthlyRent || 0);
    if (!baseRent || baseRent <= 0) continue;
    const monthlyRent = calculateProRatedRent(baseRent, alloc.checkInDate, billingMonth);
    rows.push({
      tenantProfileId: alloc.tenantProfileId,
      billingMonth,
      dueDate,
      amount: monthlyRent,
      lateFee: 0,
      totalPayable: monthlyRent,
      status: initialStatus,
    });
  }

  if (rows.length === 0) return 0;

  const res = await prisma.rentSchedule.createMany({
    data: rows,
    skipDuplicates: true,
  });

  return res.count;
}

/**
 * Core business logic that executes the rent reminder check across all active tenants.
 * Can be triggered directly by Cron/API or via BullMQ worker!
 */
export async function executeRentReminderBatch() {
  console.log("⏰ [Rent Scheduler] Starting automated rent reminder scan...");
  const today = new Date();
  const startOfTodayUtc = new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())
  );

  try {
    const generated = await generateMonthlyRentInvoices(today);
    if (generated > 0) {
      console.log(`🧾 [Rent Scheduler] Generated ${generated} monthly rent invoice(s).`);
    }
  } catch (err) {
    console.warn("[Rent Scheduler] Invoice generation warning:", err);
  }

  // Batch transition all past-due UPCOMING/DUE schedules to OVERDUE in 1 SQL write
  await prisma.rentSchedule.updateMany({
    where: {
      status: { in: ["UPCOMING", "DUE"] },
      dueDate: { lt: startOfTodayUtc },
    },
    data: { status: "OVERDUE" },
  });

  // Fetch only UPCOMING/DUE/OVERDUE schedules with today's sent email check (avoids loading full emailLogs history)
  const schedules = await prisma.rentSchedule.findMany({
    where: {
      status: { in: ["UPCOMING", "DUE", "OVERDUE"] },
    },
    include: {
      tenantProfile: {
        include: {
          user: { select: { name: true, email: true } },
          allocations: {
            where: { isActive: true },
            take: 1,
            include: {
              bed: {
                include: {
                  room: {
                    include: {
                      property: { select: { name: true } },
                    },
                  },
                },
              },
            },
          },
        },
      },
      emailLogs: {
        where: {
          sentAt: { gte: startOfTodayUtc },
          status: { startsWith: "SENT" },
        },
        select: { id: true },
        take: 1,
      },
    },
  });

  const results = {
    scanned: schedules.length,
    remindersSent: 0,
    alreadyNotified: 0,
  };

  const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
  const emailTasks: (() => Promise<void>)[] = [];

  for (const schedule of schedules) {
    const tenant = schedule.tenantProfile.user;
    const allocation = schedule.tenantProfile.allocations[0];
    const property = allocation?.bed.room.property;
    const room = allocation?.bed.room;

    if (!property || !room) continue;

    const dueDate = new Date(schedule.dueDate);
    let reminderType: "UPCOMING" | "DUE_TODAY" | "OVERDUE" | null = null;

    const fiveDaysBefore = addDays(dueDate, -5);
    if (isSameDay(today, fiveDaysBefore) || (isBefore(fiveDaysBefore, today) && isBefore(today, dueDate))) {
      reminderType = "UPCOMING";
    } else if (isSameDay(today, dueDate)) {
      reminderType = "DUE_TODAY";
    } else if (isBefore(dueDate, today)) {
      reminderType = "OVERDUE";
    }

    if (!reminderType) continue;

    if (schedule.emailLogs.length > 0) {
      results.alreadyNotified++;
      continue;
    }

    const payUrl = `${appUrl}/dashboard?tab=rent&scheduleId=${schedule.id}`;
    const html = getRentReminderTemplate({
      tenantName: tenant.name,
      propertyName: property.name,
      roomNumber: room.roomNumber,
      amount: Number(schedule.totalPayable),
      dueDate: format(dueDate, "dd MMMM yyyy"),
      status: reminderType,
      payUrl,
    });

    const subject =
      reminderType === "OVERDUE"
        ? `[Urgent] Rent Payment Overdue for ${property.name}`
        : reminderType === "DUE_TODAY"
        ? `Rent Payment Due Today - ${property.name}`
        : `Upcoming Rent Reminder - ${property.name}`;

    const tpl = `RENT_REMINDER_${reminderType}`;
    emailTasks.push(async () => {
      await sendEmail({
        to: tenant.email,
        subject,
        html,
        template: tpl,
        rentScheduleId: schedule.id,
      });
      results.remindersSent++;
    });
  }

  // Bounded-concurrency dispatch (5 parallel emails per batch)
  const CONCURRENCY = 5;
  for (let i = 0; i < emailTasks.length; i += CONCURRENCY) {
    await Promise.allSettled(emailTasks.slice(i, i + CONCURRENCY).map((fn) => fn()));
  }

  console.log(` [Rent Scheduler] Completed: ${results.remindersSent} sent, ${results.alreadyNotified} already notified.`);
  return results;
}

/**
 * Initializes BullMQ Worker if Redis is active
 */
export function initRentWorker() {
  if (!redisConnection) return null;

  const worker = new Worker(
    RENT_REMINDER_QUEUE_NAME,
    async (job: Job) => {
      console.log(`Processing BullMQ job: ${job.name} (ID: ${job.id})`);
      return await executeRentReminderBatch();
    },
    { connection: redisConnection }
  );

  worker.on("completed", (job) => {
    console.log(`Rent reminder job ${job.id} completed!`);
  });

  worker.on("failed", (job, err) => {
    console.error(`Rent reminder job ${job?.id} failed with error:`, err);
  });

  return worker;
}
