export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db/prisma";
import { requireAuth } from "@/lib/auth/rbac";
import { Role, BedStatus } from "@/lib/constants";

function buildTimeline(allocation: any, currentBedStatus?: string) {
  const isCheckedOut = allocation ? !allocation.isActive : false;
  const accepted =
    Boolean(allocation?.noticeAcceptedAt) ||
    ["ACCEPTED", "INSPECTION_VERIFIED", "COMPLETED"].includes(allocation?.noticeStatus || "") ||
    isCheckedOut;
  const inspected =
    Boolean(allocation?.inspectionVerifiedAt) ||
    ["INSPECTION_VERIFIED", "COMPLETED"].includes(allocation?.noticeStatus || "") ||
    isCheckedOut;
  const settled = isCheckedOut || allocation?.noticeStatus === "COMPLETED";

  return [
    {
      step: "Notice Submitted",
      done: Boolean(currentBedStatus === BedStatus.NOTICE || allocation?.noticeStartDate || allocation?.checkOutDate),
      date: allocation?.noticeStartDate || allocation?.updatedAt || null,
    },
    {
      step: "Owner / Staff Accepted",
      done: accepted,
      date: allocation?.noticeAcceptedAt || null,
    },
    {
      step: "Room Inspected & Verified",
      done: inspected,
      date: allocation?.inspectionVerifiedAt || null,
    },
    {
      step: "Deductions Verified",
      done: inspected || settled,
      date: allocation?.inspectionVerifiedAt || null,
    },
    {
      step: "Deposit Refunded",
      done: settled,
      date: settled ? allocation?.checkOutDate || null : null,
    },
  ];
}

export async function GET() {
  try {
    const auth = await requireAuth([Role.CUSTOMER_TENANT]);
    if ("errorResponse" in auth) return auth.errorResponse;

    const tenantProfile = await prisma.tenantProfile.findUnique({
      where: { userId: auth.user.userId },
      include: {
        currentBed: {
          include: {
            room: {
              include: {
                property: true,
              },
            },
          },
        },
        allocations: {
          where: { isActive: true },
          take: 1,
        },
      },
    });

    if (!tenantProfile) {
      return NextResponse.json({ activeNotice: false });
    }

    let currentBed = tenantProfile.currentBed;
    const allocation = tenantProfile.allocations?.[0];

    if (!currentBed && allocation?.bedId) {
      currentBed = (await prisma.bed.findUnique({
        where: { id: allocation.bedId },
        include: { room: { include: { property: true } } },
      })) as any;
    }

    // Also inspect latest completed move-out settlement if tenant has no active bed right now
    if (!currentBed) {
      const lastCompleted = await prisma.tenantAllocation.findFirst({
        where: { tenantProfileId: tenantProfile.id, isActive: false, noticeStatus: "COMPLETED" },
        orderBy: { checkOutDate: "desc" },
        include: { bed: { include: { room: { include: { property: true } } } } },
      });

      return NextResponse.json({
        activeNotice: false,
        lastSettlement: lastCompleted || null,
      });
    }

    const isNoticeActive =
      currentBed.status === BedStatus.NOTICE ||
      ["PENDING_ACCEPTANCE", "ACCEPTED", "INSPECTION_VERIFIED"].includes(allocation?.noticeStatus || "") ||
      Boolean(allocation?.checkOutDate && allocation?.isActive);

    return NextResponse.json({
      activeNotice: isNoticeActive,
      noticeStatus: allocation?.noticeStatus || (isNoticeActive ? "PENDING_ACCEPTANCE" : null),
      noticeStartDate: allocation?.noticeStartDate || null,
      noticeReason: allocation?.noticeReason || null,
      noticeNotes: allocation?.noticeNotes || null,
      refundUpiOrBank: allocation?.refundUpiOrBank || null,
      noticeReviewedBy: allocation?.noticeReviewedBy || null,
      noticeAcceptedAt: allocation?.noticeAcceptedAt || null,
      inspectionVerifiedAt: allocation?.inspectionVerifiedAt || null,
      inspectionNotes: allocation?.inspectionNotes || null,
      deductionsAmount: allocation?.deductionsAmount ?? null,
      settlementAmount: allocation?.settlementAmount ?? null,
      bed: currentBed,
      allocation,
      noticePeriodDays: currentBed.room?.property?.noticePeriodDays || 30,
      checkOutDate: allocation?.checkOutDate || null,
      settlementTimeline: isNoticeActive ? buildTimeline(allocation, currentBed.status) : [],
    });
  } catch (error) {
    console.error("Fetch notice status error:", error);
    return NextResponse.json({ error: "Failed to fetch notice status" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth([Role.CUSTOMER_TENANT]);
    if ("errorResponse" in auth) return auth.errorResponse;

    const body = await req.json();
    const { noticeStartDate, vacatingDate, reason, refundUpiOrBank, notes } = body;

    let parsedStartDate = new Date();
    if (noticeStartDate) {
      parsedStartDate = new Date(noticeStartDate);
      if (Number.isNaN(parsedStartDate.getTime())) {
        return NextResponse.json({ error: "Invalid noticeStartDate format" }, { status: 400 });
      }
    }

    if (vacatingDate && Number.isNaN(new Date(vacatingDate).getTime())) {
      return NextResponse.json({ error: "Invalid vacatingDate format" }, { status: 400 });
    }

    const tenantProfile = await prisma.tenantProfile.findUnique({
      where: { userId: auth.user.userId },
      include: {
        user: { select: { name: true, phone: true, email: true } },
        currentBed: {
          include: {
            room: {
              include: {
                property: {
                  include: {
                    owner: true,
                  },
                },
              },
            },
          },
        },
        allocations: {
          where: { isActive: true },
          take: 1,
        },
      },
    });

    let currentBed = tenantProfile?.currentBed;
    const allocation = tenantProfile?.allocations?.[0];

    if (!currentBed && allocation?.bedId) {
      currentBed = (await prisma.bed.findUnique({
        where: { id: allocation.bedId },
        include: { room: { include: { property: { include: { owner: true } } } } },
      })) as any;
    }

    if (!tenantProfile || !currentBed) {
      return NextResponse.json({ error: "No active PG stay found to serve notice for" }, { status: 400 });
    }

    const property = currentBed.room.property;
    const noticeDays = property?.noticePeriodDays || 30;

    let checkoutDateTime: Date;
    if (vacatingDate) {
      checkoutDateTime = new Date(vacatingDate);
      if (checkoutDateTime <= parsedStartDate) {
        return NextResponse.json(
          { error: "Vacating date must be after notice period start date" },
          { status: 400 }
        );
      }
    } else {
      checkoutDateTime = new Date(parsedStartDate);
      checkoutDateTime.setDate(checkoutDateTime.getDate() + noticeDays);
    }

    const updatedAlloc = await prisma.$transaction(async (tx) => {
      await tx.bed.update({
        where: { id: currentBed!.id },
        data: { status: BedStatus.NOTICE },
      });

      if (allocation) {
        return tx.tenantAllocation.update({
          where: { id: allocation.id },
          data: {
            noticeStatus: "PENDING_ACCEPTANCE",
            noticeStartDate: parsedStartDate,
            checkOutDate: checkoutDateTime,
            noticeReason: reason ? String(reason).trim() : "Relocating",
            noticeNotes: notes ? String(notes).trim() : null,
            refundUpiOrBank: refundUpiOrBank ? String(refundUpiOrBank).trim() : null,
            noticeAcceptedAt: null,
            noticeReviewedBy: null,
            inspectionVerifiedAt: null,
            inspectionNotes: null,
          },
        });
      }
      return null;
    });

    try {
      if (property.owner?.userId) {
        await prisma.notification.create({
          data: {
            userId: property.owner.userId,
            title: `Move-Out Notice Requested: Room ${currentBed.room.roomNumber} (${currentBed.bedNumber})`,
            message: `${tenantProfile.user.name} wants to leave (Notice starts ${parsedStartDate.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}, move-out ${checkoutDateTime.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}). Please accept & verify notice.`,
            link: "/owner/dashboard?tab=tenants",
          },
        });
      }

      const staffList = await prisma.staffProfile.findMany({
        where: {
          OR: [{ propertyId: property.id }, { ownerId: property.ownerId }],
          isActive: true,
        },
      });

      for (const sp of staffList) {
        await prisma.notification.create({
          data: {
            userId: sp.userId,
            title: `Notice Verification Needed: Room ${currentBed.room.roomNumber}`,
            message: `${tenantProfile.user.name} requested move-out notice starting ${parsedStartDate.toLocaleDateString("en-IN", { day: "numeric", month: "short" })} (${reason || "Relocating"}). Review & verify in Staff Dashboard.`,
            link: "/staff/dashboard?tab=tenants",
          },
        });
      }

      await prisma.notification.create({
        data: {
          userId: auth.user.userId,
          title: "Move-Out Notice Submitted (Pending Verification)",
          message: `Your ${noticeDays}-day notice request starting ${parsedStartDate.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })} (move-out ${checkoutDateTime.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}) has been sent to the owner & manager for acceptance.`,
          link: "/dashboard?tab=accommodation",
        },
      });
    } catch (notifErr) {
      console.warn("Notice notifications warning:", notifErr);
    }

    await prisma.auditLog.create({
      data: {
        userId: auth.user.userId,
        action: "TENANT_NOTICE_SERVED",
        entityType: "BED",
        entityId: currentBed.id,
        metadata: JSON.stringify({
          noticeStartDate: parsedStartDate,
          checkOutDate: checkoutDateTime,
          reason,
          refundUpiOrBank,
          notes,
        }),
      },
    });

    return NextResponse.json({
      message: "Move-out notice submitted and sent to owner/manager for verification",
      noticeStatus: "PENDING_ACCEPTANCE",
      noticeStartDate: parsedStartDate,
      checkOutDate: checkoutDateTime,
      bed: { ...currentBed, status: BedStatus.NOTICE },
      allocation: updatedAlloc,
      settlementTimeline: buildTimeline(updatedAlloc, BedStatus.NOTICE),
    });
  } catch (error: any) {
    console.error("Serve notice error:", error);
    return NextResponse.json({ error: "Failed to serve notice" }, { status: 500 });
  }
}

export async function PATCH() {
  try {
    const auth = await requireAuth([Role.CUSTOMER_TENANT]);
    if ("errorResponse" in auth) return auth.errorResponse;

    const tenantProfile = await prisma.tenantProfile.findUnique({
      where: { userId: auth.user.userId },
      include: { allocations: { where: { isActive: true }, take: 1 } },
    });

    const allocation = tenantProfile?.allocations?.[0];
    if (!tenantProfile || !allocation) {
      return NextResponse.json({ error: "No active notice request found" }, { status: 404 });
    }

    if (allocation.noticeStatus && allocation.noticeStatus !== "PENDING_ACCEPTANCE") {
      return NextResponse.json(
        { error: "Cannot withdraw notice after owner/staff acceptance. Please contact your PG manager." },
        { status: 400 }
      );
    }

    await prisma.$transaction(async (tx) => {
      await tx.bed.update({
        where: { id: allocation.bedId },
        data: { status: BedStatus.OCCUPIED },
      });

      await tx.tenantAllocation.update({
        where: { id: allocation.id },
        data: {
          noticeStatus: "CANCELLED",
          checkOutDate: null,
        },
      });
    });

    return NextResponse.json({ message: "Move-out notice request withdrawn." });
  } catch (error) {
    console.error("Withdraw notice error:", error);
    return NextResponse.json({ error: "Failed to withdraw notice" }, { status: 500 });
  }
}
