import { describe, it, expect, vi, beforeEach } from "vitest";
import type { PrismaClient } from "@prisma/client";

const { mockBookingFindMany } = vi.hoisted(() => ({
  mockBookingFindMany: vi.fn(async () => []),
}));

vi.mock("@/lib/db/prisma", () => ({
  default: {
    booking: {
      findMany: mockBookingFindMany,
    },
  },
  getSecondaryDatabaseUrl: () => undefined,
  markDbSynced: vi.fn(),
}));

import { releaseExpiredBedHolds } from "@/lib/bookings/bedHoldManager";
import { runConditionalDbSync } from "@/lib/db/sync";

describe("DB Cost-Reduction & Query Coalescing Suite", () => {
  beforeEach(() => {
    mockBookingFindMany.mockClear();
  });

  it("coalesces hot-path bed-hold sweeps via cooldown and runs immediately when forced", async () => {
    // Forced sweep executes 1 indexed query and returns 0
    const res1 = await releaseExpiredBedHolds({ force: true });
    expect(res1).toEqual({ releasedCount: 0, expiredBookings: [] });
    expect(mockBookingFindMany).toHaveBeenCalledTimes(1);

    // Subsequent hot-path read calls within 45s cooldown hit 0 DB queries
    const res2 = await releaseExpiredBedHolds();
    const res3 = await releaseExpiredBedHolds();
    expect(res2).toEqual({ releasedCount: 0, expiredBookings: [] });
    expect(res3).toEqual({ releasedCount: 0, expiredBookings: [] });
    expect(mockBookingFindMany).toHaveBeenCalledTimes(1);

    // Another forced sweep executes cleanly
    await releaseExpiredBedHolds({ force: true });
    expect(mockBookingFindMany).toHaveBeenCalledTimes(2);
  });

  it("chunks large ID batches in runConditionalDbSync to respect Postgres bind limits", async () => {
    const t = new Date("2026-12-01T10:00:00Z");
    const extraRows = Array.from({ length: 650 }, (_, i) => ({
      id: `extra-${i}`,
      updatedAt: t,
    }));

    const deleteManyMock = vi.fn(async (args: { where: { id: { in: string[] } } }) => ({
      count: args.where.id.in.length,
    }));

    const buildStub = (rows: Record<string, unknown>[], count: number) => {
      const stub: Record<string, unknown> = {};
      const keys = [
        "user", "ownerProfile", "pGProperty", "propertyAddress", "amenity",
        "propertyAmenity", "room", "bed", "media", "propertyMedia", "virtualTour",
        "tenantProfile", "booking", "bookingStatusHistory", "tenantAllocation",
        "rentSchedule", "invoice", "payment", "refund", "review",
        "maintenanceRequest", "propertyVisit", "announcement", "staffProfile",
        "staffInvitation", "notification", "emailLog", "outboxMessage",
        "platformSettings", "auditLog",
      ];
      for (const k of keys) {
        stub[k] = {
          count: vi.fn(async () => (k === "booking" ? count : 0)),
          findFirst: vi.fn(async () => (k === "booking" ? { updatedAt: t } : null)),
          findMany: vi.fn(async () => (k === "booking" ? rows : [])),
          upsert: vi.fn(async () => ({})),
          deleteMany: k === "booking" ? deleteManyMock : vi.fn(async () => ({ count: 0 })),
        };
      }
      return stub as unknown as PrismaClient;
    };

    const primary = buildStub([], 0);
    const secondary = buildStub(extraRows, 650);

    const res = await runConditionalDbSync({ primary, secondary });
    expect(res.ok).toBe(true);
    expect(res.totalDeleted).toBe(650);
    // 650 IDs split into 2 batches (500 + 150)
    expect(deleteManyMock).toHaveBeenCalledTimes(2);
  });
});
