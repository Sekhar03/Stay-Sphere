import { describe, it, expect, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { runConditionalDbSync } from "@/lib/db/sync";

const DELEGATE_KEYS = [
  "user", "ownerProfile", "pGProperty", "propertyAddress", "amenity",
  "propertyAmenity", "room", "bed", "media", "propertyMedia", "virtualTour",
  "tenantProfile", "booking", "bookingStatusHistory", "tenantAllocation",
  "rentSchedule", "invoice", "payment", "refund", "review",
  "maintenanceRequest", "propertyVisit", "announcement", "staffProfile",
  "staffInvitation", "notification", "emailLog", "outboxMessage",
  "platformSettings", "auditLog",
];

function createMockClient(
  overrides: Record<string, Partial<{
    count: number;
    latest: Date | null;
    rows: Record<string, unknown>[];
  }>> = {}
) {
  const client: Record<string, unknown> = {};
  for (const key of DELEGATE_KEYS) {
    const cfg = overrides[key] ?? {};
    const rows = cfg.rows ?? [];
    const latestDate = cfg.latest ?? null;

    client[key] = {
      count: vi.fn(async () => cfg.count ?? rows.length),
      findFirst: vi.fn(async (args?: { select?: Record<string, boolean> }) => {
        if (!latestDate) return null;
        const field = Object.keys(args?.select ?? {})[0] ?? "updatedAt";
        return { [field]: latestDate };
      }),
      findMany: vi.fn(async (args?: { select?: Record<string, boolean>; where?: { id?: { in?: string[] } } }) => {
        if (args?.where?.id?.in) {
          const idSet = new Set(args.where.id.in);
          return rows.filter((r) => idSet.has(String(r.id)));
        }
        if (args?.select?.id) {
          return rows.map((r) => ({ id: r.id }));
        }
        return rows;
      }),
      upsert: vi.fn(async () => ({})),
      deleteMany: vi.fn(async (args?: { where?: { id?: { in?: string[] } } }) => ({
        count: args?.where?.id?.in?.length ?? 0,
      })),
    };
  }
  return client as unknown as PrismaClient;
}

describe("Conditional DB-to-DB Sync (copy only when updates exist)", () => {
  it("does nothing when primary and secondary have matching counts and timestamps", async () => {
    const t = new Date("2026-12-01T10:00:00Z");
    const primary = createMockClient({
      pGProperty: { count: 5, latest: t },
      booking: { count: 2, latest: t },
    });
    const secondary = createMockClient({
      pGProperty: { count: 5, latest: t },
      booking: { count: 2, latest: t },
    });

    const res = await runConditionalDbSync({ primary, secondary });

    expect(res.ok).toBe(true);
    expect(res.changed).toBe(false);
    expect(res.copyJobRan).toBe(false);
    expect(res.skipped).toBe(true);
    expect(res.totalCopied).toBe(0);
    expect(res.totalDeleted).toBe(0);
    expect((primary.pGProperty.findMany as ReturnType<typeof vi.fn>)).not.toHaveBeenCalled();
    expect((secondary.pGProperty.upsert as ReturnType<typeof vi.fn>)).not.toHaveBeenCalled();
  });

  it("copies updated rows when primary updatedAt is newer even if row counts match", async () => {
    const tOld = new Date("2026-12-01T10:00:00Z");
    const tNew = new Date("2026-12-01T10:05:00Z");
    const updatedRow = { id: "prop-1", name: "Updated PG", updatedAt: tNew };

    const primary = createMockClient({
      pGProperty: { count: 5, latest: tNew, rows: [updatedRow] },
    });
    const secondary = createMockClient({
      pGProperty: { count: 5, latest: tOld },
    });

    const res = await runConditionalDbSync({ primary, secondary });

    expect(res.ok).toBe(true);
    expect(res.changed).toBe(true);
    expect(res.copyJobRan).toBe(true);
    expect(res.totalCopied).toBe(1);
    expect(res.tables.PGProperty.status).toBe("SYNCED");
    expect((secondary.pGProperty.upsert as ReturnType<typeof vi.fn>)).toHaveBeenCalledWith({
      where: { id: "prop-1" },
      update: { name: "Updated PG", updatedAt: tNew },
      create: updatedRow,
    });
  });

  it("propagates deletions when primary has fewer rows than secondary", async () => {
    const t = new Date("2026-12-01T10:00:00Z");
    const primary = createMockClient({
      booking: { count: 1, latest: t, rows: [{ id: "b-1", updatedAt: t }] },
    });
    const secondary = createMockClient({
      booking: {
        count: 2,
        latest: t,
        rows: [
          { id: "b-1", updatedAt: t },
          { id: "b-deleted", updatedAt: t },
        ],
      },
    });

    const res = await runConditionalDbSync({ primary, secondary });

    expect(res.ok).toBe(true);
    expect(res.changed).toBe(true);
    expect(res.totalDeleted).toBe(1);
    expect((secondary.booking.deleteMany as ReturnType<typeof vi.fn>)).toHaveBeenCalledWith({
      where: { id: { in: ["b-deleted"] } },
    });
  });
});
