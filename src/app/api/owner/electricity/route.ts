export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db/prisma";
import { requireAuth } from "@/lib/auth/rbac";
import { canManageProperty, resolveScopedPropertyAccess } from "@/lib/auth/ownership";
import { Role } from "@/lib/constants";
import { allocateExactBillSplit } from "@/lib/billing/split";
import { invalidateCachePrefix } from "@/lib/cache/redisCache";

// GET /api/owner/electricity - Get all rooms with current active tenants for meter reading
export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth([Role.PG_OWNER, Role.PG_STAFF, Role.SUPER_ADMIN]);
    if ("errorResponse" in auth) return auth.errorResponse;

    const scope = await resolveScopedPropertyAccess(auth.user);
    if ("errorResponse" in scope) {
      return NextResponse.json({ rooms: [] });
    }
    const propertyFilter = scope.access.propertyWhere as any;

    const properties = await prisma.pGProperty.findMany({
      where: propertyFilter,
      select: {
        id: true,
        name: true,
        address: {
          select: {
            city: true,
          },
        },
        rooms: {
          where: { isActive: true },
          select: {
            id: true,
            roomNumber: true,
            floorNumber: true,
            sharingType: true,
            beds: {
              select: {
                id: true,
                bedNumber: true,
                status: true,
                allocations: {
                  where: { isActive: true },
                  take: 1,
                  select: {
                    id: true,
                    tenantProfileId: true,
                    tenantProfile: {
                      select: {
                        id: true,
                        user: { select: { id: true, name: true, phone: true, email: true } },
                      },
                    },
                  },
                },
              },
            },
          },
          orderBy: { roomNumber: "asc" },
        },
      },
    });

    const formattedRooms = properties.flatMap((p: any) =>
      p.rooms.map((r: any) => {
        const activeOccupants = r.beds
          .map((b: any) => {
            const alloc = b.allocations[0];
            if (!alloc) return null;
            return {
              allocationId: alloc.id,
              tenantProfileId: alloc.tenantProfileId,
              userId: alloc.tenantProfile?.user?.id,
              name: alloc.tenantProfile?.user?.name,
              phone: alloc.tenantProfile?.user?.phone,
              bedNumber: b.bedNumber,
            };
          })
          .filter(Boolean);

        return {
          propertyId: p.id,
          propertyName: p.name,
          city: p.address?.city || "Bangalore",
          roomId: r.id,
          roomNumber: r.roomNumber,
          floor: r.floorNumber,
          sharingType: r.sharingType,
          totalBeds: r.beds.length,
          occupiedBeds: activeOccupants.length,
          occupants: activeOccupants,
        };
      })
    );

    return NextResponse.json({ rooms: formattedRooms });
  } catch (error) {
    console.error("Fetch rooms for electricity error:", error);
    return NextResponse.json({ error: "Failed to fetch room meter data" }, { status: 500 });
  }
}

// POST /api/owner/electricity - Split meter bill across room occupants and update rent schedules
export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth([Role.PG_OWNER, Role.PG_STAFF, Role.SUPER_ADMIN]);
    if ("errorResponse" in auth) return auth.errorResponse;

    const body = await req.json();
    const {
      roomId,
      previousReading,
      currentReading,
      ratePerUnit = 10,
      billingMonth, // e.g. "2026-11-01"
      notes,
    } = body;

    if (!roomId) {
      return NextResponse.json({ error: "Room ID is required" }, { status: 400 });
    }

    const prev = Number(previousReading ?? 0);
    const curr = Number(currentReading ?? 0);
    const rate = Number(ratePerUnit ?? 10);

    if (!Number.isFinite(prev) || !Number.isFinite(curr) || prev < 0 || curr < prev) {
      return NextResponse.json(
        { error: "Readings must be non-negative and current reading cannot be lower than previous reading" },
        { status: 400 }
      );
    }

    if (!Number.isFinite(rate) || rate <= 0 || rate > 100) {
      return NextResponse.json(
        { error: "Rate per unit must be a positive number up to 100" },
        { status: 400 }
      );
    }

    const netUnits = curr - prev;
    const totalRoomBill = Math.round(netUnits * rate);

    const room = await prisma.room.findUnique({
      where: { id: roomId },
      include: {
        property: { select: { id: true, name: true, ownerId: true } },
        beds: {
          include: {
            allocations: {
              where: { isActive: true },
              take: 1,
              include: {
                tenantProfile: {
                  include: { user: { select: { id: true, name: true, phone: true } } },
                },
              },
            },
          },
        },
      },
    });

    if (!room) {
      return NextResponse.json({ error: "Room not found" }, { status: 404 });
    }

    if (!(await canManageProperty(auth.user, room.property.id))) {
      return NextResponse.json({ error: "Forbidden: Not your property" }, { status: 403 });
    }

    // Collect all active tenants in this room
    const activeTenants = room.beds
      .flatMap((b) => b.allocations)
      .filter((a) => a.isActive && a.tenantProfile)
      .map((a) => ({
        tenantProfileId: a.tenantProfileId,
        userId: a.tenantProfile.user.id,
        name: a.tenantProfile.user.name,
        phone: a.tenantProfile.user.phone,
        bedId: a.bedId,
      }));

    if (activeTenants.length === 0) {
      return NextResponse.json(
        {
          error: "No active tenants currently occupy this room to split the electricity bill.",
          totalBill: totalRoomBill,
          netUnits,
        },
        { status: 400 }
      );
    }

    // Exact integer rupee conservation via Hamilton's Largest Remainder Method
    const splitAllocations = allocateExactBillSplit(
      totalRoomBill,
      activeTenants.map((t) => ({ id: t.tenantProfileId }))
    );
    const shareByTenantId = new Map(splitAllocations.map((a) => [a.id, a.share]));
    const perTenantShare = splitAllocations[0]?.share ?? 0;

    const billingDate = billingMonth ? new Date(billingMonth) : new Date();
    // Normalize to first of month in UTC (consistent with rentQueue.ts)
    const startOfMonth = new Date(
      Date.UTC(billingDate.getUTCFullYear(), billingDate.getUTCMonth(), 1)
    );
    const dueDate = new Date(
      Date.UTC(billingDate.getUTCFullYear(), billingDate.getUTCMonth(), 5)
    );
    const nextMonthStart = new Date(
      Date.UTC(billingDate.getUTCFullYear(), billingDate.getUTCMonth() + 1, 1)
    );
    const nextMonthDueDate = new Date(
      Date.UTC(billingDate.getUTCFullYear(), billingDate.getUTCMonth() + 1, 5)
    );

    // Apply charges in a database transaction
    const settledTenants = await prisma.$transaction(async (tx) => {
      const results: any[] = [];

      for (const tenant of activeTenants) {
        const tenantShare = shareByTenantId.get(tenant.tenantProfileId) ?? perTenantShare;

        // Find RentSchedule for this month
        let targetMonthStart = startOfMonth;
        let targetDueDate = dueDate;
        let schedule = await tx.rentSchedule.findFirst({
          where: {
            tenantProfileId: tenant.tenantProfileId,
            billingMonth: startOfMonth,
          },
        });

        // Never modify or reopen an already-PAID/WAIVED schedule (avoids double-charging rent);
        // roll the electricity charge onto the upcoming next-month schedule instead.
        if (schedule && (schedule.status === "PAID" || schedule.status === "WAIVED")) {
          targetMonthStart = nextMonthStart;
          targetDueDate = nextMonthDueDate;
          schedule = await tx.rentSchedule.findFirst({
            where: {
              tenantProfileId: tenant.tenantProfileId,
              billingMonth: nextMonthStart,
            },
          });
        }

        if (schedule) {
          const newAmount = schedule.amount + tenantShare;
          const newTotal = schedule.totalPayable + tenantShare;
          schedule = await tx.rentSchedule.update({
            where: { id: schedule.id },
            data: {
              amount: newAmount,
              totalPayable: newTotal,
            },
          });

          // Keep any open unpaid invoice for this schedule synchronized
          await tx.invoice.updateMany({
            where: { rentScheduleId: schedule.id, isPaid: false },
            data: {
              amount: newAmount,
              totalAmount: newTotal,
            },
          });
        } else {
          schedule = await tx.rentSchedule.create({
            data: {
              tenantProfileId: tenant.tenantProfileId,
              billingMonth: targetMonthStart,
              dueDate: targetDueDate,
              amount: tenantShare,
              totalPayable: tenantShare,
              status: "DUE",
            },
          });
        }

        // Send In-App notification to tenant
        try {
          await tx.notification.create({
            data: {
              userId: tenant.userId,
              title: `Electricity Bill Calculated: Room ${room.roomNumber}`,
              message: `Sub-meter reading: ${netUnits} units @ ₹${rate}/unit = ₹${totalRoomBill}. Split across ${activeTenants.length} occupants: Your share is ₹${tenantShare}. Added to your ${targetMonthStart.toLocaleString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" })} bill.`,
              link: "/dashboard",
            },
          });
        } catch (e) {
          console.warn("Notification create warning:", e);
        }

        results.push({
          tenantName: tenant.name,
          phone: tenant.phone,
          shareAmount: tenantShare,
          scheduleId: schedule.id,
        });
      }

      // Record Audit Log
      await tx.auditLog.create({
        data: {
          userId: auth.user.userId,
          action: "SUB_METER_BILL_SPLIT",
          entityType: "ROOM",
          entityId: room.id,
          metadata: JSON.stringify({
            roomNumber: room.roomNumber,
            propertyName: room.property.name,
            previousReading: prev,
            currentReading: curr,
            netUnits,
            ratePerUnit: rate,
            totalRoomBill,
            occupantsCount: activeTenants.length,
            perTenantShare,
            notes,
          }),
        },
      });

      return results;
    });

    await Promise.allSettled([invalidateCachePrefix("owner:overview:")]);

    return NextResponse.json({
      message: `Electricity bill of ₹${totalRoomBill} successfully split among ${activeTenants.length} occupants!`,
      roomNumber: room.roomNumber,
      netUnits,
      ratePerUnit: rate,
      totalRoomBill,
      perTenantShare,
      tenants: settledTenants,
    });
  } catch (error: any) {
    console.error("Sub-meter bill split error:", error);
    return NextResponse.json(
      { error: "Failed to calculate electricity bill split" },
      { status: 500 }
    );
  }
}
