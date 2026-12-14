export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db/prisma";
import { requireAuth } from "@/lib/auth/rbac";
import { canManageProperty, resolveScopedPropertyAccess } from "@/lib/auth/ownership";
import { Role, BedStatus, BookingStatus, Permissions } from "@/lib/constants";
import { invalidateCachePrefix } from "@/lib/cache/redisCache";

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth(
      [Role.PG_OWNER, Role.PG_STAFF, Role.SUPER_ADMIN],
      Permissions.BOOKING_CHECKOUT
    );
    if ("errorResponse" in auth) return auth.errorResponse;

    const body = await req.json();
    const {
      bedId,
      allocationId,
      depositAmount,
      deductions = 0,
      deductionReason = "None",
      refundAmount,
      paymentMethod = "UPI",
      settlementNotes,
    } = body;

    if (!bedId && !allocationId) {
      return NextResponse.json({ error: "Bed ID or Allocation ID required" }, { status: 400 });
    }

    const scope = await resolveScopedPropertyAccess(auth.user);
    if ("errorResponse" in scope) return scope.errorResponse;

    // 1. Find bed within caller's managed properties
    let targetBed: any = null;
    let alloc: any = null;

    if (bedId) {
      targetBed = await prisma.bed.findFirst({
        where: {
          OR: [
            { id: bedId },
            { bedNumber: bedId },
            { bedNumber: bedId.replace(/^Room\s*/i, "").trim() },
          ],
          ...(scope.access.unrestricted ? {} : { room: { property: scope.access.propertyWhere as any } }),
        },
        include: {
          room: true,
          allocations: {
            where: { isActive: true },
            take: 1,
            include: {
              tenantProfile: {
                include: { user: { select: { id: true, name: true } } },
              },
            },
          },
        },
      });
      alloc = targetBed?.allocations?.[0];
    }

    if (!alloc && allocationId) {
      alloc = await prisma.tenantAllocation.findUnique({
        where: { id: allocationId },
        include: {
          bed: { include: { room: true } },
          tenantProfile: { include: { user: { select: { id: true, name: true } } } },
        },
      });
      if (alloc) targetBed = alloc.bed;
    }

    if (!targetBed) {
      return NextResponse.json({ error: "Bed or active allocation not found" }, { status: 404 });
    }

    if (!(await canManageProperty(auth.user, targetBed.room.propertyId))) {
      return NextResponse.json({ error: "Forbidden: Not your property" }, { status: 403 });
    }

    const tenantUser = alloc?.tenantProfile?.user;
    const effectiveDeposit =
      depositAmount !== undefined && depositAmount !== null && depositAmount !== ""
        ? depositAmount
        : Number(targetBed.room?.securityDeposit ?? 0);
    const parsedDeposit = Number(effectiveDeposit);
    const parsedDeductions = Number(deductions);
    if (!Number.isFinite(parsedDeposit) || parsedDeposit < 0 || !Number.isFinite(parsedDeductions) || parsedDeductions < 0) {
      return NextResponse.json({ error: "Deposit and deductions must be non-negative numbers" }, { status: 400 });
    }
    const finalRefund =
      refundAmount !== undefined
        ? Number(refundAmount)
        : Math.max(0, parsedDeposit - parsedDeductions);
    if (!Number.isFinite(finalRefund) || finalRefund < 0) {
      return NextResponse.json({ error: "Refund amount must be a non-negative number" }, { status: 400 });
    }

    // 2-4. Atomically release bed, close active allocation, and detach tenant profile
    await prisma.$transaction(async (tx) => {
      await tx.bed.update({
        where: { id: targetBed.id },
        data: { status: BedStatus.AVAILABLE },
      });

      if (alloc) {
        await tx.tenantAllocation.update({
          where: { id: alloc.id },
          data: {
            isActive: false,
            checkOutDate: new Date(),
            noticeStatus: "COMPLETED",
            noticeAcceptedAt: alloc.noticeAcceptedAt || new Date(),
            inspectionVerifiedAt: alloc.inspectionVerifiedAt || new Date(),
            inspectionNotes: deductionReason || alloc.inspectionNotes || "Move-out inspection clear",
            deductionsAmount: parsedDeductions,
            settlementAmount: finalRefund,
            noticeReviewedBy: auth.user.name,
          },
        });
      }

      if (alloc?.tenantProfileId) {
        await tx.tenantProfile.update({
          where: { id: alloc.tenantProfileId },
          data: { currentBedId: null },
        });
      }

      await tx.tenantProfile.updateMany({
        where: { currentBedId: targetBed.id },
        data: { currentBedId: null },
      });

      if (alloc?.bookingId) {
        const booking = await tx.booking.findUnique({
          where: { id: alloc.bookingId },
          select: { id: true, status: true },
        });
        if (booking && booking.status !== BookingStatus.COMPLETED && booking.status !== BookingStatus.CANCELLED) {
          await tx.booking.update({
            where: { id: booking.id },
            data: { status: BookingStatus.COMPLETED },
          });
          await tx.bookingStatusHistory.create({
            data: {
              bookingId: booking.id,
              fromStatus: booking.status,
              toStatus: BookingStatus.COMPLETED,
              changedBy: auth.user.name,
              remarks: "Resident checked out and deposit settled",
            },
          });
        }
      }
    });

    // 5. Notify the departing tenant
    if (tenantUser?.id) {
      try {
        await prisma.notification.create({
          data: {
            userId: tenantUser.id,
            title: "Checkout & Deposit Refund Complete",
            message: `Your checkout is complete. Deposit refund of ₹${finalRefund} (${paymentMethod}) has been processed.${deductions > 0 ? ` Deductions: ₹${deductions} (${deductionReason}).` : ""} Thank you for staying with StaySphere!`,
            link: "/dashboard",
          },
        });
      } catch (e) {
        console.warn("Checkout notification warning:", e);
      }
    }

    // 6. Audit Log
    await prisma.auditLog.create({
      data: {
        userId: auth.user.userId,
        action: "TENANT_CHECKOUT_SETTLED",
        entityType: "BED",
        entityId: targetBed.id,
        metadata: JSON.stringify({
          bedNumber: targetBed.bedNumber,
          tenantName: tenantUser?.name,
          depositAmount: parsedDeposit,
          deductions: parsedDeductions,
          deductionReason,
          finalRefund,
          paymentMethod,
          settlementNotes,
        }),
      },
    });

    await Promise.allSettled([
      invalidateCachePrefix(`property:detail:${targetBed.room.propertyId}`),
      invalidateCachePrefix("properties:list:"),
      invalidateCachePrefix("owner:overview:"),
      invalidateCachePrefix("admin:stats:"),
    ]);

    return NextResponse.json({
      message: "Checkout processed and bed is now AVAILABLE",
      bedNumber: targetBed.bedNumber,
      status: BedStatus.AVAILABLE,
      refundSettled: finalRefund,
    });
  } catch (error: any) {
    console.error("Checkout settlement error:", error);
    return NextResponse.json({ error: "Failed to process checkout" }, { status: 500 });
  }
}
