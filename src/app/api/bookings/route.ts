export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db/prisma";
import { requireAuth } from "@/lib/auth/rbac";
import { canManageProperty, resolveScopedPropertyAccess } from "@/lib/auth/ownership";
import { createBookingSchema } from "@/lib/validators";
import { BedStatus, BookingStatus, Role } from "@/lib/constants";
import { releaseExpiredBedHolds } from "@/lib/bookings/bedHoldManager";
import { enforceRateLimit } from "@/lib/rateLimit";
import { generateSecureReference } from "@/lib/billing/split";
import { invalidateCachePrefix } from "@/lib/cache/redisCache";

const ALLOWED_BOOKING_STATUSES = new Set<string>([
  ...Object.values(BookingStatus),
  "CHECKED_IN",
  "NO_SHOW",
]);

export async function POST(req: NextRequest) {
  try {
    const rateLimited = await enforceRateLimit(req, "bookings:create", 15, 60);
    if (rateLimited) return rateLimited;

    const auth = await requireAuth();
    if ("errorResponse" in auth) return auth.errorResponse;

    // Fulfill Step 13/15: Real-time cleanup of expired 15-minute bed locks
    await releaseExpiredBedHolds({ force: true });

    const body = await req.json();
    const data = createBookingSchema.parse(body);

    // Verify Resident KYC clearance before allowing booking / stay allocation
    if (auth.user.role === Role.CUSTOMER_TENANT) {
      let tenantProfile = await prisma.tenantProfile.findUnique({
        where: { userId: auth.user.userId },
      });

      if (!tenantProfile) {
        tenantProfile = await prisma.tenantProfile.create({
          data: { userId: auth.user.userId },
        });
      }

      if (!tenantProfile.isKycVerified && (!tenantProfile.idProofNumber || tenantProfile.idProofNumber.trim().length < 6)) {
        return NextResponse.json(
          {
            error:
              "Resident KYC Clearance Required: In accordance with living regulations, your government identity proof must be submitted in your Dashboard before reserving accommodation.",
            kycPending: true,
          },
          { status: 403 }
        );
      }
    }

    const room = await prisma.room.findUnique({
      where: { id: data.roomId },
      include: {
        property: true,
        beds: true,
      },
    });

    if (!room || !room.isActive) {
      return NextResponse.json({ error: "Selected room is not available" }, { status: 404 });
    }

    if (
      auth.user.role !== Role.SUPER_ADMIN &&
      (!room.property.isPublished || room.property.verificationStatus !== "APPROVED")
    ) {
      return NextResponse.json({ error: "Selected property is not open for bookings" }, { status: 403 });
    }

    // Atomic transaction with Compare-And-Swap (CAS) bed locking to prevent TOCTOU double bookings
    const result = await prisma.$transaction(async (tx) => {
      let targetBedId = data.bedId;

      if (targetBedId) {
        const cas = await tx.bed.updateMany({
          where: {
            id: targetBedId,
            roomId: room.id,
            status: BedStatus.AVAILABLE,
          },
          data: { status: BedStatus.RESERVED },
        });
        if (cas.count === 0) {
          throw new Error("The selected bed is no longer available. Please select another bed.");
        }
      } else {
        const candidates = await tx.bed.findMany({
          where: {
            roomId: room.id,
            status: BedStatus.AVAILABLE,
          },
          select: { id: true },
          take: 5,
        });

        let claimedId: string | undefined;
        for (const candidate of candidates) {
          const cas = await tx.bed.updateMany({
            where: { id: candidate.id, status: BedStatus.AVAILABLE },
            data: { status: BedStatus.RESERVED },
          });
          if (cas.count === 1) {
            claimedId = candidate.id;
            break;
          }
        }

        if (!claimedId) {
          throw new Error("No available beds in this room. Please select a different room type.");
        }
        targetBedId = claimedId;
      }

      // Lock bed for 15 minutes while tenant completes UPI Gateway checkout
      const lockExpiresAt = new Date(Date.now() + 15 * 60 * 1000);
      const bookingReference = generateSecureReference(`STAY-${new Date().getFullYear()}`, 4);

      // Initial booking reserve requires ₹2,000 token advance; remaining rent + deposit settled at/before move-in
      const bookingAdvance = Math.min(2000, Number(room.monthlyRent));
      const deposit = Number(room.securityDeposit);
      const totalPayableNow = Number(room.monthlyRent) + deposit;

      const booking = await tx.booking.create({
        data: {
          bookingReference,
          propertyId: room.propertyId,
          roomId: room.id,
          bedId: targetBedId,
          tenantUserId: auth.user.userId,
          checkInDate: new Date(data.checkInDate),
          lockExpiresAt,
          monthlyRent: room.monthlyRent,
          bookingAmount: bookingAdvance,
          securityDeposit: deposit,
          totalPayableNow,
          status: BookingStatus.AWAITING_PAYMENT,
          statusHistory: {
            create: {
              fromStatus: BookingStatus.PENDING,
              toStatus: BookingStatus.AWAITING_PAYMENT,
              changedBy: auth.user.userId,
              remarks: "Booking initiated; awaiting online payment",
            },
          },
        },
        include: {
          property: true,
          room: true,
          bed: true,
        },
      });

      return booking;
    });

    await Promise.allSettled([
      invalidateCachePrefix(`property:detail:${result.propertyId}`),
      invalidateCachePrefix(`property:detail:${result.property?.slug}`),
      invalidateCachePrefix("properties:list:"),
      invalidateCachePrefix("owner:overview:"),
      invalidateCachePrefix("admin:stats:"),
    ]);

    return NextResponse.json({ booking: result }, { status: 201 });
  } catch (error: any) {
    if (error?.errors) {
      return NextResponse.json({ error: error.errors[0]?.message || "Validation error" }, { status: 400 });
    }
    console.error("Booking error:", error);
    return NextResponse.json({ error: error.message || "Failed to create booking" }, { status: 400 });
  }
}

export async function GET() {
  try {
    const auth = await requireAuth();
    if ("errorResponse" in auth) return auth.errorResponse;

    // Fulfill Step 13/15: Real-time cleanup of expired 15-minute bed locks
    await releaseExpiredBedHolds();

    let bookings;
    if (auth.user.role === Role.CUSTOMER_TENANT) {
      bookings = await prisma.booking.findMany({
        where: { tenantUserId: auth.user.userId },
        include: {
          property: { include: { address: true } },
          room: true,
          bed: true,
          payments: true,
        },
        orderBy: { createdAt: "desc" },
      });
    } else if (auth.user.role === Role.PG_OWNER || auth.user.role === Role.PG_STAFF) {
      const scope = await resolveScopedPropertyAccess(auth.user);
      if ("errorResponse" in scope) {
        return NextResponse.json({ bookings: [] });
      }
      bookings = await prisma.booking.findMany({
        where: { property: scope.access.propertyWhere as any },
        include: {
          tenantUser: { select: { name: true, email: true, phone: true } },
          property: true,
          room: true,
          bed: true,
          payments: true,
        },
        orderBy: { createdAt: "desc" },
      });
    } else if (auth.user.role === Role.SUPER_ADMIN) {
      bookings = await prisma.booking.findMany({
        include: {
          tenantUser: { select: { name: true, email: true, phone: true } },
          property: true,
          room: true,
          bed: true,
          payments: true,
        },
        orderBy: { createdAt: "desc" },
      });
    } else {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    return NextResponse.json({ bookings });
  } catch (error) {
    console.error("Fetch bookings error:", error);
    return NextResponse.json({ error: "Failed to retrieve bookings" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireAuth();
    if ("errorResponse" in auth) return auth.errorResponse;

    const body = await req.json();
    const { bookingId, status, remarks } = body;

    if (!bookingId || !status) {
      return NextResponse.json({ error: "Booking ID and status required" }, { status: 400 });
    }

    if (!ALLOWED_BOOKING_STATUSES.has(status)) {
      return NextResponse.json({ error: "Invalid booking status" }, { status: 400 });
    }

    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: { property: true, bed: true },
    });

    if (!booking) {
      return NextResponse.json({ error: "Booking not found" }, { status: 404 });
    }

    // Role-based permission enforcement:
    // Tenants can only cancel their own uncompleted bookings; owners/staff only their own property bookings
    if (auth.user.role === Role.CUSTOMER_TENANT) {
      if (booking.tenantUserId !== auth.user.userId) {
        return NextResponse.json({ error: "Forbidden: Not your booking" }, { status: 403 });
      }
      if (status !== "CANCELLED") {
        return NextResponse.json({ error: "Tenants may only request booking cancellation" }, { status: 403 });
      }
      if (["COMPLETED", "CHECKED_IN", "CANCELLED", "REJECTED", "EXPIRED"].includes(booking.status)) {
        return NextResponse.json(
          { error: `Cannot cancel a booking that is already ${booking.status}` },
          { status: 400 }
        );
      }
    } else if (!(await canManageProperty(auth.user, booking.propertyId))) {
      return NextResponse.json(
        { error: "Forbidden: You do not have permission to update this booking" },
        { status: 403 }
      );
    }

    const updated = await prisma.$transaction(async (tx) => {
      const b = await tx.booking.update({
        where: { id: bookingId },
        data: { status },
      });

      // Update bed status & allocation if confirmed or cancelled
      if (booking.bedId) {
        if (status === "CONFIRMED" || status === "CHECKED_IN") {
          await tx.bed.update({
            where: { id: booking.bedId },
            data: { status: BedStatus.OCCUPIED },
          });

          let tp = await tx.tenantProfile.findUnique({ where: { userId: booking.tenantUserId } });
          if (!tp) {
            tp = await tx.tenantProfile.create({
              data: {
                userId: booking.tenantUserId,
                currentBedId: booking.bedId,
                isKycVerified: true,
              },
            });
          } else {
            await tx.tenantProfile.update({
              where: { id: tp.id },
              data: { currentBedId: booking.bedId },
            });
          }

          const existingAlloc = await tx.tenantAllocation.findFirst({
            where: { bookingId: booking.id },
          });
          if (!existingAlloc) {
            await tx.tenantAllocation.create({
              data: {
                tenantProfileId: tp.id,
                bedId: booking.bedId,
                bookingId: booking.id,
                checkInDate: booking.checkInDate,
                monthlyRent: booking.monthlyRent,
                isActive: true,
              },
            });
          }

          // Step 17: Automatically generate upcoming rent schedule using normalized UTC dates
          const checkIn = new Date(booking.checkInDate);
          const billingMonth = new Date(Date.UTC(checkIn.getUTCFullYear(), checkIn.getUTCMonth(), 1));
          const dueDate = new Date(Date.UTC(checkIn.getUTCFullYear(), checkIn.getUTCMonth(), 5));

          const existingSchedule = await tx.rentSchedule.findFirst({
            where: {
              tenantProfileId: tp.id,
              billingMonth,
            },
          });

          if (!existingSchedule) {
            await tx.rentSchedule.create({
              data: {
                tenantProfileId: tp.id,
                billingMonth,
                dueDate,
                amount: Number(booking.monthlyRent),
                lateFee: 0,
                totalPayable: Number(booking.monthlyRent),
                status: "UPCOMING",
              },
            });
          }
        } else if (status === "CANCELLED" || status === "REJECTED" || status === "COMPLETED" || status === "NO_SHOW") {
          await tx.tenantAllocation.updateMany({
            where: { bookingId: booking.id },
            data: { isActive: false, checkOutDate: new Date() },
          });

          // Clear currentBedId so future allocations to this bed never hit unique constraint P2002
          await tx.tenantProfile.updateMany({
            where: {
              userId: booking.tenantUserId,
              currentBedId: booking.bedId,
            },
            data: { currentBedId: null },
          });

          const otherActiveAllocation = await tx.tenantAllocation.findFirst({
            where: {
              bedId: booking.bedId,
              isActive: true,
              bookingId: { not: booking.id },
            },
            select: { id: true },
          });

          if (!otherActiveAllocation) {
            await tx.bed.update({
              where: { id: booking.bedId },
              data: { status: BedStatus.AVAILABLE },
            });
          }
        }
      }

      await tx.bookingStatusHistory.create({
        data: {
          bookingId,
          fromStatus: booking.status,
          toStatus: status,
          changedBy: auth.user.name,
          remarks: remarks || `Status updated to ${status}`,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: auth.user.userId,
          action: "BOOKING_STATUS_CHANGED",
          entityType: "BOOKING",
          entityId: bookingId,
          metadata: JSON.stringify({ from: booking.status, to: status, remarks }),
        },
      });

      return b;
    });

    await Promise.allSettled([
      invalidateCachePrefix(`property:detail:${booking.propertyId}`),
      invalidateCachePrefix("properties:list:"),
      invalidateCachePrefix("owner:overview:"),
      invalidateCachePrefix("admin:stats:"),
    ]);

    return NextResponse.json({ booking: updated });
  } catch (error) {
    console.error("Update booking error:", error);
    return NextResponse.json({ error: "Failed to update booking" }, { status: 500 });
  }
}
