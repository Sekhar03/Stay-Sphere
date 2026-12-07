export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db/prisma";
import { requireAuth } from "@/lib/auth/rbac";
import { canManageProperty, resolveScopedPropertyAccess } from "@/lib/auth/ownership";
import { BedStatus, Permissions, Role } from "@/lib/constants";

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth(
      [Role.PG_OWNER, Role.PG_STAFF, Role.SUPER_ADMIN],
      Permissions.TENANT_READ
    );
    if ("errorResponse" in auth) return auth.errorResponse;

    const scope = await resolveScopedPropertyAccess(auth.user);
    if ("errorResponse" in scope) {
      return NextResponse.json({ notices: [] });
    }

    const propertyFilter = scope.access.propertyWhere as any;
    const hasPropertyScope = !scope.access.unrestricted;

    const allocations = await prisma.tenantAllocation.findMany({
      where: {
        ...(hasPropertyScope ? { bed: { room: { property: propertyFilter } } } : {}),
        OR: [
          { noticeStatus: { in: ["PENDING_ACCEPTANCE", "ACCEPTED", "INSPECTION_VERIFIED", "COMPLETED"] } },
          { bed: { status: BedStatus.NOTICE } },
          { isActive: true, checkOutDate: { not: null } },
        ],
      },
      include: {
        tenantProfile: {
          include: {
            user: { select: { id: true, name: true, email: true, phone: true } },
          },
        },
        bed: {
          include: {
            room: {
              include: {
                property: { select: { id: true, name: true, noticePeriodDays: true, securityDeposit: true } },
              },
            },
          },
        },
      },
      orderBy: [{ isActive: "desc" }, { updatedAt: "desc" }],
      take: 50,
    });

    const notices = allocations.map((a) => ({
      id: a.id,
      allocationId: a.id,
      bedId: a.bedId,
      bedNumber: a.bed?.bedNumber || "",
      roomNumber: a.bed?.room?.roomNumber || "",
      propertyId: a.bed?.room?.property?.id || "",
      propertyName: a.bed?.room?.property?.name || "",
      securityDeposit: a.bed?.room?.securityDeposit || a.bed?.room?.property?.securityDeposit || 15000,
      monthlyRent: a.monthlyRent,
      isActive: a.isActive,
      bedStatus: a.bed?.status,
      noticeStatus:
        a.noticeStatus || (!a.isActive ? "COMPLETED" : a.bed?.status === BedStatus.NOTICE ? "PENDING_ACCEPTANCE" : "ACCEPTED"),
      noticeStartDate: a.noticeStartDate || a.updatedAt,
      checkOutDate: a.checkOutDate,
      noticeReason: a.noticeReason || "Relocating",
      noticeNotes: a.noticeNotes || null,
      refundUpiOrBank: a.refundUpiOrBank || null,
      noticeReviewedBy: a.noticeReviewedBy || null,
      noticeAcceptedAt: a.noticeAcceptedAt || null,
      inspectionVerifiedAt: a.inspectionVerifiedAt || null,
      inspectionNotes: a.inspectionNotes || null,
      deductionsAmount: a.deductionsAmount ?? 0,
      settlementAmount: a.settlementAmount ?? null,
      tenantName: a.tenantProfile?.user?.name || "Resident",
      tenantPhone: a.tenantProfile?.user?.phone || "",
      tenantEmail: a.tenantProfile?.user?.email || "",
      isKycVerified: Boolean(a.tenantProfile?.isKycVerified),
      idProofType: a.tenantProfile?.idProofType || null,
    }));

    return NextResponse.json({ notices });
  } catch (error) {
    console.error("Fetch move-out notices error:", error);
    return NextResponse.json({ error: "Failed to fetch move-out notices" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireAuth(
      [Role.PG_OWNER, Role.PG_STAFF, Role.SUPER_ADMIN],
      Permissions.BOOKING_CHECKOUT
    );
    if ("errorResponse" in auth) return auth.errorResponse;

    const body = await req.json();
    const {
      allocationId,
      bedId,
      action,
      noticeStartDate,
      checkOutDate,
      inspectionNotes,
      deductionsAmount = 0,
      rejectionReason,
    } = body;

    if (!["ACCEPT_NOTICE", "VERIFY_INSPECTION", "REJECT_NOTICE"].includes(action)) {
      return NextResponse.json(
        { error: "Invalid action. Expected ACCEPT_NOTICE, VERIFY_INSPECTION, or REJECT_NOTICE." },
        { status: 400 }
      );
    }

    if (action === "REJECT_NOTICE" && (!rejectionReason || !String(rejectionReason).trim())) {
      return NextResponse.json({ error: "Rejection reason is required." }, { status: 400 });
    }

    const parsedDeductions = Number(deductionsAmount);
    if (!Number.isFinite(parsedDeductions) || parsedDeductions < 0) {
      return NextResponse.json({ error: "Deductions amount must be non-negative" }, { status: 400 });
    }

    const alloc = await prisma.tenantAllocation.findFirst({
      where: allocationId ? { id: allocationId } : { bedId, isActive: true },
      include: {
        bed: { include: { room: { include: { property: true } } } },
        tenantProfile: { include: { user: { select: { id: true, name: true } } } },
      },
    });

    if (!alloc) {
      return NextResponse.json({ error: "Notice allocation not found" }, { status: 404 });
    }

    if (!(await canManageProperty(auth.user, alloc.bed.room.propertyId))) {
      return NextResponse.json({ error: "Forbidden: Not your property" }, { status: 403 });
    }

    if (!alloc.isActive) {
      return NextResponse.json({ error: "Allocation is already checked out" }, { status: 400 });
    }

    let parsedStart: Date | undefined;
    if (noticeStartDate) {
      parsedStart = new Date(noticeStartDate);
      if (Number.isNaN(parsedStart.getTime())) {
        return NextResponse.json({ error: "Invalid noticeStartDate format" }, { status: 400 });
      }
    }

    let parsedCheckout: Date | undefined;
    if (checkOutDate) {
      parsedCheckout = new Date(checkOutDate);
      if (Number.isNaN(parsedCheckout.getTime())) {
        return NextResponse.json({ error: "Invalid checkOutDate format" }, { status: 400 });
      }
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (action === "ACCEPT_NOTICE") {
        await tx.bed.update({
          where: { id: alloc.bedId },
          data: { status: BedStatus.NOTICE },
        });
        return tx.tenantAllocation.update({
          where: { id: alloc.id },
          data: {
            noticeStatus: "ACCEPTED",
            noticeStartDate: parsedStart || alloc.noticeStartDate || new Date(),
            checkOutDate: parsedCheckout || alloc.checkOutDate,
            noticeAcceptedAt: new Date(),
            noticeReviewedBy: auth.user.name,
          },
        });
      }

      if (action === "VERIFY_INSPECTION") {
        return tx.tenantAllocation.update({
          where: { id: alloc.id },
          data: {
            noticeStatus: "INSPECTION_VERIFIED",
            noticeAcceptedAt: alloc.noticeAcceptedAt || new Date(),
            noticeReviewedBy: alloc.noticeReviewedBy || auth.user.name,
            inspectionVerifiedAt: new Date(),
            inspectionNotes: inspectionNotes ? String(inspectionNotes).trim() : "Room inspection verified",
            deductionsAmount: parsedDeductions,
          },
        });
      }

      // REJECT_NOTICE
      await tx.bed.update({
        where: { id: alloc.bedId },
        data: { status: BedStatus.OCCUPIED },
      });
      return tx.tenantAllocation.update({
        where: { id: alloc.id },
        data: {
          noticeStatus: "REJECTED",
          noticeReviewedBy: auth.user.name,
          inspectionNotes: String(rejectionReason).trim(),
          checkOutDate: null,
        },
      });
    });

    const tenantUserId = alloc.tenantProfile?.user?.id;
    if (tenantUserId) {
      const titleMap: Record<string, string> = {
        ACCEPT_NOTICE: `Move-Out Notice Accepted: Room ${alloc.bed.room.roomNumber}`,
        VERIFY_INSPECTION: `Room Inspection Verified: Room ${alloc.bed.room.roomNumber}`,
        REJECT_NOTICE: `Move-Out Notice Declined: Room ${alloc.bed.room.roomNumber}`,
      };
      const messageMap: Record<string, string> = {
        ACCEPT_NOTICE: `Your move-out notice has been accepted & verified by ${auth.user.name}. Notice period is active through ${(updated.checkOutDate || new Date()).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}.`,
        VERIFY_INSPECTION: `Room inspection & electricity/damage check completed by ${auth.user.name}. Verified deductions: ₹${parsedDeductions}. ${inspectionNotes || ""}`,
        REJECT_NOTICE: `Your move-out notice request was declined by ${auth.user.name}. Reason: ${rejectionReason}`,
      };
      await prisma.notification
        .create({
          data: {
            userId: tenantUserId,
            title: titleMap[action],
            message: messageMap[action],
            link: "/dashboard?tab=accommodation",
          },
        })
        .catch(() => {});
    }

    await prisma.auditLog.create({
      data: {
        userId: auth.user.userId,
        action: `MOVEOUT_NOTICE_${action}`,
        entityType: "TENANT_ALLOCATION",
        entityId: alloc.id,
        metadata: JSON.stringify({ action, deductionsAmount: parsedDeductions, inspectionNotes, rejectionReason }),
      },
    });

    return NextResponse.json({
      success: true,
      allocation: updated,
    });
  } catch (error) {
    console.error("Review move-out notice error:", error);
    return NextResponse.json({ error: "Failed to update notice status" }, { status: 500 });
  }
}
