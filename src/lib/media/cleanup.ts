import prisma from "@/lib/db/prisma";
import { deleteStorageKey } from "@/lib/media/storage";

export async function executeMediaCleanup() {
  const now = new Date();
  const twentyFourHoursAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  // 1. Find and purge PENDING rows older than 24 hours (abandoned uploads)
  const abandonedMedia = await prisma.media.findMany({
    where: {
      status: "PENDING",
      createdAt: { lt: twentyFourHoursAgo },
    },
  });

  for (const item of abandonedMedia) {
    if (item.storageKey && item.storageKey !== "pending") {
      await deleteStorageKey(item.storageKey);
    }
  }

  const purgedPending = await prisma.media.deleteMany({
    where: {
      status: "PENDING",
      createdAt: { lt: twentyFourHoursAgo },
    },
  });

  // 2. Permanently purge soft-deleted media older than 30 days
  const softDeleted = await prisma.media.findMany({
    where: {
      deletedAt: { lt: thirtyDaysAgo },
    },
  });

  for (const item of softDeleted) {
    if (item.storageKey) {
      await deleteStorageKey(item.storageKey);
    }
  }

  const purgedDeleted = await prisma.media.deleteMany({
    where: {
      deletedAt: { lt: thirtyDaysAgo },
    },
  });

  // 3. Storage statistics summary
  const totalMedia = await prisma.media.count({ where: { status: "READY" } });
  const storageStats = await prisma.media.groupBy({
    by: ["purpose"],
    _sum: { bytes: true },
    _count: { id: true },
    where: { status: "READY" },
  });

  return {
    success: true,
    cleanedPendingCount: purgedPending.count,
    purgedSoftDeletedCount: purgedDeleted.count,
    totalActiveMedia: totalMedia,
    storageStats,
    timestamp: now.toISOString(),
  };
}
