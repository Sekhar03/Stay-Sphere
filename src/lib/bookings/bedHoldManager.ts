import prisma from "@/lib/db/prisma";
import { BedStatus, BookingStatus } from "@/lib/constants";
import { invalidateCachePrefix } from "@/lib/cache/redisCache";

const SWEEP_COOLDOWN_MS = 45_000;
let lastSweepAt = 0;
let inflightSweep: Promise<{ releasedCount: number; expiredBookings: string[] }> | null = null;

/**
 * Checks for and releases beds that were held/reserved for payment
 * but whose 15-minute checkout window has elapsed without confirmed payment.
 * Cost optimization:
 * - Cooldown + singleflight coalescing prevents N concurrent page loads from hitting DB.
 * - Uses guarded bulk updates inside a transaction to avoid per-booking round-trips.
 */
export async function releaseExpiredBedHolds(options?: {
  force?: boolean;
}): Promise<{
  releasedCount: number;
  expiredBookings: string[];
}> {
  const nowMs = Date.now();
  if (!options?.force && nowMs - lastSweepAt < SWEEP_COOLDOWN_MS) {
    return { releasedCount: 0, expiredBookings: [] };
  }

  if (inflightSweep) {
    return inflightSweep;
  }

  inflightSweep = (async () => {
    const now = new Date();
    lastSweepAt = Date.now();

    const expiredBookings = await prisma.booking.findMany({
      where: {
        status: BookingStatus.AWAITING_PAYMENT,
        lockExpiresAt: { lte: now },
      },
      select: {
        id: true,
        bookingReference: true,
        bedId: true,
        status: true,
      },
      take: 100,
    });

    if (expiredBookings.length === 0) {
      return { releasedCount: 0, expiredBookings: [] };
    }

    const bookingIds = expiredBookings.map((b) => b.id);
    const bedIds = expiredBookings
      .map((b) => b.bedId)
      .filter((id): id is string => Boolean(id));

    try {
      const outcome = await prisma.$transaction(async (tx) => {
        // Atomic CAS update across all expired holds
        const updatedBookings = await tx.booking.updateMany({
          where: {
            id: { in: bookingIds },
            status: BookingStatus.AWAITING_PAYMENT,
            lockExpiresAt: { lte: now },
          },
          data: { status: "EXPIRED" },
        });

        if (updatedBookings.count === 0) {
          return { releasedCount: 0, expiredBookings: [] as string[] };
        }

        let releasedCount = 0;
        if (bedIds.length > 0) {
          const releasedBeds = await tx.bed.updateMany({
            where: {
              id: { in: bedIds },
              status: BedStatus.RESERVED,
            },
            data: { status: BedStatus.AVAILABLE },
          });
          releasedCount = releasedBeds.count;
        }

        await tx.bookingStatusHistory.createMany({
          data: expiredBookings.map((b) => ({
            bookingId: b.id,
            fromStatus: b.status,
            toStatus: "EXPIRED",
            changedBy: "SYSTEM_HOLD_EXPIRY_WORKER",
            remarks: "Reservation hold expired after 15 minutes with no confirmed payment",
          })),
        });

        return {
          releasedCount,
          expiredBookings: expiredBookings.map((b) => b.bookingReference),
        };
      });

      if (outcome.releasedCount > 0 || outcome.expiredBookings.length > 0) {
        await Promise.allSettled([
          invalidateCachePrefix("property:detail:"),
          invalidateCachePrefix("properties:list:"),
          invalidateCachePrefix("owner:overview:"),
          invalidateCachePrefix("admin:stats:"),
        ]);
      }

      return outcome;
    } catch (err) {
      console.error("Failed to release expired bed holds:", err);
      return { releasedCount: 0, expiredBookings: [] };
    }
  })().finally(() => {
    inflightSweep = null;
  });

  return inflightSweep;
}
