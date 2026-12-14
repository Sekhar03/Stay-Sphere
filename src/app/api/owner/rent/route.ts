export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db/prisma";
import { requireAuth } from "@/lib/auth/rbac";
import { canManageProperty, resolveScopedPropertyAccess } from "@/lib/auth/ownership";
import { Role, RentScheduleStatus, PaymentStatus, PaymentMethod, PaymentType } from "@/lib/constants";
import { generateSecureReference } from "@/lib/billing/split";
import { invalidateCachePrefix } from "@/lib/cache/redisCache";

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth([Role.PG_OWNER, Role.PG_STAFF, Role.SUPER_ADMIN]);
    if ("errorResponse" in auth) return auth.errorResponse;

    const scope = await resolveScopedPropertyAccess(auth.user);
    if ("errorResponse" in scope) {
      return NextResponse.json({ rentSchedules: [] });
    }
    const propertyFilter = scope.access.propertyWhere as any;
    const hasPropertyScope = !scope.access.unrestricted;

    const schedules = await prisma.rentSchedule.findMany({
      where: hasPropertyScope
        ? {
            tenantProfile: {
              OR: [
                { currentBed: { room: { property: propertyFilter } } },
                { allocations: { some: { bed: { room: { property: propertyFilter } } } } },
              ],
            },
          }
        : undefined,
      include: {
        tenantProfile: {
          include: {
            user: { select: { id: true, name: true, email: true, phone: true } },
            currentBed: {
              include: {
                room: {
                  include: {
                    property: { select: { id: true, name: true } },
                  },
                },
              },
            },
          },
        },
        invoices: {
          include: { payments: true },
        },
      },
      orderBy: { dueDate: "desc" },
    });

    const formattedSchedules = schedules.map((rs) => {
      const bDate = new Date(rs.billingMonth);
      return {
        ...rs,
        month: bDate.getUTCMonth() + 1,
        year: bDate.getUTCFullYear(),
        tenant: rs.tenantProfile,
      };
    });

    return NextResponse.json({ rentSchedules: formattedSchedules });
  } catch (error) {
    console.error("Owner fetch rent error:", error);
    return NextResponse.json({ error: "Failed to fetch rent records" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth([Role.PG_OWNER, Role.PG_STAFF, Role.SUPER_ADMIN]);
    if ("errorResponse" in auth) return auth.errorResponse;

    const body = await req.json();
    const { rentScheduleId, amount, paymentMethod, referenceNumber, notes } = body;

    const parsedAmount = Number(amount);
    if (!rentScheduleId || !Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      return NextResponse.json({ error: "Rent Schedule ID and a valid positive amount are required" }, { status: 400 });
    }

    const schedule = await prisma.rentSchedule.findUnique({
      where: { id: rentScheduleId },
      include: {
        tenantProfile: {
          include: {
            user: { select: { id: true, name: true, email: true } },
            currentBed: { include: { room: { select: { propertyId: true } } } },
            allocations: {
              where: { isActive: true },
              take: 1,
              include: { bed: { include: { room: { select: { propertyId: true } } } } },
            },
          },
        },
      },
    });

    if (!schedule) {
      return NextResponse.json({ error: "Rent schedule not found" }, { status: 404 });
    }

    if (auth.user.role !== Role.SUPER_ADMIN) {
      const propId =
        schedule.tenantProfile.currentBed?.room?.propertyId ||
        schedule.tenantProfile.allocations?.[0]?.bed?.room?.propertyId;
      if (!propId || !(await canManageProperty(auth.user, propId))) {
        return NextResponse.json({ error: "Forbidden: Not your tenant's schedule" }, { status: 403 });
      }
    }

    if (schedule.status === RentScheduleStatus.PAID || schedule.status === RentScheduleStatus.WAIVED) {
      return NextResponse.json(
        { error: "This rent schedule has already been marked as settled." },
        { status: 400 }
      );
    }

    const bDate = new Date(schedule.billingMonth);
    const month = bDate.getUTCMonth() + 1;
    const year = bDate.getUTCFullYear();

    const result = await prisma.$transaction(async (tx) => {
      // 1. Mark schedule as PAID
      const updatedSchedule = await tx.rentSchedule.update({
        where: { id: rentScheduleId },
        data: {
          status: RentScheduleStatus.PAID,
          paidAt: new Date(),
        },
      });

      // 2. Reuse existing unpaid invoice on this schedule or create one
      const existingOpenInvoice = await tx.invoice.findFirst({
        where: { rentScheduleId: schedule.id, isPaid: false },
        orderBy: { createdAt: "desc" },
      });

      const invoice = existingOpenInvoice
        ? await tx.invoice.update({
            where: { id: existingOpenInvoice.id },
            data: {
              amount: parsedAmount,
              totalAmount: parsedAmount,
              isPaid: true,
            },
          })
        : await tx.invoice.create({
            data: {
              invoiceNumber: generateSecureReference(`INV-${year}${String(month).padStart(2, "0")}`, 4),
              tenantProfileId: schedule.tenantProfileId,
              rentScheduleId: schedule.id,
              amount: parsedAmount,
              totalAmount: parsedAmount,
              isPaid: true,
            },
          });

      // 3. Create payment record
      const receiptNumber = referenceNumber || `REC-${Date.now()}`;
      const payment = await tx.payment.create({
        data: {
          invoiceId: invoice.id,
          amount: parsedAmount,
          paymentType: PaymentType.MONTHLY_RENT,
          paymentMethod: paymentMethod || PaymentMethod.CASH,
          status: PaymentStatus.SUCCESS,
          receiptNumber,
        },
      });

      // Audit log
      await tx.auditLog.create({
        data: {
          userId: auth.user.userId,
          action: "MANUAL_RENT_COLLECTION",
          entityType: "RENT_SCHEDULE",
          entityId: rentScheduleId,
          metadata: JSON.stringify({ amount: parsedAmount, paymentMethod, receiptNumber, notes }),
        },
      });

      return { updatedSchedule, payment, invoice };
    });

    await Promise.allSettled([
      invalidateCachePrefix("owner:overview:"),
      invalidateCachePrefix("admin:stats:"),
    ]);

    return NextResponse.json({
      message: "Payment recorded successfully",
      ...result,
    });
  } catch (error: any) {
    console.error("Record manual payment error:", error);
    return NextResponse.json({ error: "Failed to record payment" }, { status: 500 });
  }
}
