import prisma from "@/lib/db/prisma";
import { BedStatus, BookingStatus } from "@/lib/constants";

/**
 * Checks for and releases beds that were held/reserved for payment
 * but whose 15-minute checkout window has elapsed without confirmed payment.
 * Uses guarded Compare-And-Swap updates so concurrent webhook confirmations are never overwritten.
 */
export async function releaseExpiredBedHolds(): Promise<{
  releasedCount: number;
  expiredBookings: string[];
}> {
  const now = new Date();

  const expiredBookings = await prisma.booking.findMany({
    where: {
      status: BookingStatus.AWAITING_PAYMENT,
      lockExpiresAt: {
        lte: now,
      },
    },
    select: {
      id: true,
      bookingReference: true,
      bedId: true,
      status: true,
    },
  });

  if (expiredBookings.length === 0) {
    return { releasedCount: 0, expiredBookings: [] };
  }

  let releasedCount = 0;
  const expiredIds: string[] = [];

  for (const b of expiredBookings) {
    try {
      const result = await prisma.$transaction(async (tx) => {
        // Atomic CAS guard: only expire if still AWAITING_PAYMENT and expired
        const updated = await tx.booking.updateMany({
          where: {
            id: b.id,
            status: BookingStatus.AWAITING_PAYMENT,
            lockExpiresAt: { lte: now },
          },
          data: { status: "EXPIRED" },
        });

        if (updated.count === 0) {
          return { expired: false, bedReleased: false };
        }

        let bedReleased = false;
        if (b.bedId) {
          const bedRes = await tx.bed.updateMany({
            where: {
              id: b.bedId,
              status: BedStatus.RESERVED,
            },
            data: { status: BedStatus.AVAILABLE },
          });
          bedReleased = bedRes.count > 0;
        }

        await tx.bookingStatusHistory.create({
          data: {
            bookingId: b.id,
            fromStatus: b.status,
            toStatus: "EXPIRED",
            changedBy: "SYSTEM_HOLD_EXPIRY_WORKER",
            remarks: "Reservation hold expired after 15 minutes with no confirmed payment",
          },
        });

        return { expired: true, bedReleased };
      });

      if (result.expired) {
        if (result.bedReleased) releasedCount++;
        expiredIds.push(b.bookingReference);
      }
    } catch (err) {
      console.error(`Failed to release hold for booking ${b.id}:`, err);
    }
  }

  return { releasedCount, expiredBookings: expiredIds };
}
