import { PrismaClient } from "@prisma/client";
import { getSecondaryDatabaseUrl, markDbSynced } from "@/lib/db/prisma";

export interface TableSyncReport {
  primaryCount: number;
  secondaryCount: number;
  drift: number;
  updatedDetected: boolean;
  copied: number;
  deleted: number;
  status: "UNCHANGED_SKIPPED" | "SYNCED" | "ERROR";
  error?: string;
}

export interface DbSyncResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  changed: boolean;
  copyJobRan: boolean;
  syncedAt: string;
  totalDrift: number;
  totalCopied: number;
  totalDeleted: number;
  tables: Record<string, TableSyncReport>;
}

interface SyncTableSpec {
  name: string;
  delegateKey: keyof PrismaClient;
  timestampField?: "updatedAt" | "createdAt" | "sentAt";
  parentTable?: string;
}

// Ordered by foreign-key dependencies (parents before children)
const SYNC_TABLES: SyncTableSpec[] = [
  { name: "User", delegateKey: "user", timestampField: "updatedAt" },
  { name: "OwnerProfile", delegateKey: "ownerProfile", timestampField: "updatedAt" },
  { name: "PGProperty", delegateKey: "pGProperty", timestampField: "updatedAt" },
  { name: "PropertyAddress", delegateKey: "propertyAddress", parentTable: "PGProperty" },
  { name: "Amenity", delegateKey: "amenity" },
  { name: "PropertyAmenity", delegateKey: "propertyAmenity", parentTable: "PGProperty" },
  { name: "Room", delegateKey: "room", timestampField: "updatedAt" },
  { name: "Bed", delegateKey: "bed", timestampField: "updatedAt" },
  { name: "Media", delegateKey: "media", timestampField: "updatedAt" },
  { name: "PropertyMedia", delegateKey: "propertyMedia", timestampField: "createdAt" },
  { name: "VirtualTour", delegateKey: "virtualTour", timestampField: "updatedAt" },
  { name: "TenantProfile", delegateKey: "tenantProfile", timestampField: "updatedAt" },
  { name: "Booking", delegateKey: "booking", timestampField: "updatedAt" },
  { name: "BookingStatusHistory", delegateKey: "bookingStatusHistory", timestampField: "createdAt" },
  { name: "TenantAllocation", delegateKey: "tenantAllocation", timestampField: "updatedAt" },
  { name: "RentSchedule", delegateKey: "rentSchedule", timestampField: "updatedAt" },
  { name: "Invoice", delegateKey: "invoice", timestampField: "updatedAt" },
  { name: "Payment", delegateKey: "payment", timestampField: "updatedAt" },
  { name: "Refund", delegateKey: "refund", timestampField: "createdAt" },
  { name: "Review", delegateKey: "review", timestampField: "updatedAt" },
  { name: "MaintenanceRequest", delegateKey: "maintenanceRequest", timestampField: "updatedAt" },
  { name: "PropertyVisit", delegateKey: "propertyVisit", timestampField: "updatedAt" },
  { name: "Announcement", delegateKey: "announcement", timestampField: "updatedAt" },
  { name: "StaffProfile", delegateKey: "staffProfile", timestampField: "updatedAt" },
  { name: "StaffInvitation", delegateKey: "staffInvitation", timestampField: "updatedAt" },
  { name: "Notification", delegateKey: "notification", timestampField: "createdAt" },
  { name: "EmailLog", delegateKey: "emailLog", timestampField: "sentAt" },
  { name: "OutboxMessage", delegateKey: "outboxMessage", timestampField: "updatedAt" },
  { name: "PlatformSettings", delegateKey: "platformSettings", timestampField: "updatedAt" },
  { name: "AuditLog", delegateKey: "auditLog", timestampField: "createdAt" },
];

type DynamicDelegate = {
  count: () => Promise<number>;
  findFirst: (args: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
  findMany: (args?: Record<string, unknown>) => Promise<Record<string, unknown>[]>;
  upsert: (args: Record<string, unknown>) => Promise<unknown>;
  deleteMany: (args: Record<string, unknown>) => Promise<{ count: number }>;
};

interface TableMeta {
  spec: SyncTableSpec;
  primaryCount: number;
  secondaryCount: number;
  drift: number;
  primaryLatest: Date | null;
  secondaryLatest: Date | null;
  hasOwnChange: boolean;
  error?: string;
}

function getDelegate(client: PrismaClient, key: keyof PrismaClient): DynamicDelegate {
  return (client as unknown as Record<string, DynamicDelegate>)[key as string];
}

async function getLatestTimestamp(
  delegate: DynamicDelegate,
  field: string
): Promise<Date | null> {
  const row = await delegate.findFirst({
    orderBy: { [field]: "desc" },
    select: { [field]: true },
  });
  const val = row?.[field];
  if (val instanceof Date) return val;
  if (typeof val === "string" || typeof val === "number") {
    const parsed = new Date(val);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

async function inspectTableMeta(
  spec: SyncTableSpec,
  primary: PrismaClient,
  secondary: PrismaClient
): Promise<TableMeta> {
  try {
    const pDel = getDelegate(primary, spec.delegateKey);
    const sDel = getDelegate(secondary, spec.delegateKey);

    const [primaryCount, secondaryCount] = await Promise.all([
      pDel.count(),
      sDel.count(),
    ]);
    const drift = primaryCount - secondaryCount;

    let primaryLatest: Date | null = null;
    let secondaryLatest: Date | null = null;
    if (spec.timestampField) {
      [primaryLatest, secondaryLatest] = await Promise.all([
        getLatestTimestamp(pDel, spec.timestampField),
        getLatestTimestamp(sDel, spec.timestampField),
      ]);
    }

    const primaryMs = primaryLatest?.getTime() ?? 0;
    const secondaryMs = secondaryLatest?.getTime() ?? 0;
    const hasCountChange = drift !== 0;
    const hasTimestampUpdate = Boolean(spec.timestampField && primaryMs > secondaryMs);

    return {
      spec,
      primaryCount,
      secondaryCount,
      drift,
      primaryLatest,
      secondaryLatest,
      hasOwnChange: hasCountChange || hasTimestampUpdate,
    };
  } catch (err) {
    return {
      spec,
      primaryCount: -1,
      secondaryCount: -1,
      drift: 0,
      primaryLatest: null,
      secondaryLatest: null,
      hasOwnChange: false,
      error: err instanceof Error ? err.message.slice(0, 120) : "Unknown error",
    };
  }
}

interface RawSnapshotRow {
  tbl: string;
  cnt: number | bigint;
  latest: Date | string | null;
}

/**
 * Single-round-trip metadata snapshot across all 30 tables via UNION ALL.
 * Cuts DB sync change-detection from ~108 queries down to 2 queries (98% less round-trip & Neon compute cost).
 */
async function fetchSingleRoundTripSnapshot(
  client: PrismaClient
): Promise<Map<string, { count: number; latest: Date | null }> | null> {
  const fn = (client as unknown as { $queryRawUnsafe?: (q: string) => Promise<RawSnapshotRow[]> })
    .$queryRawUnsafe;
  if (typeof fn !== "function") return null;

  const unionParts = SYNC_TABLES.map((spec) => {
    const tsExpr = spec.timestampField
      ? `MAX("${spec.timestampField}")`
      : `NULL::timestamptz`;
    return `SELECT '${spec.name}' AS tbl, COUNT(*)::int AS cnt, ${tsExpr} AS latest FROM "${spec.name}"`;
  });

  const rows = await fn.call(client, unionParts.join(" UNION ALL "));
  const map = new Map<string, { count: number; latest: Date | null }>();
  for (const r of rows) {
    let latest: Date | null = null;
    if (r.latest instanceof Date) latest = r.latest;
    else if (typeof r.latest === "string" || typeof r.latest === "number") {
      const parsed = new Date(r.latest);
      if (!Number.isNaN(parsed.getTime())) latest = parsed;
    }
    map.set(r.tbl, { count: Number(r.cnt ?? 0), latest });
  }
  return map;
}

async function inspectAllTablesFast(
  primary: PrismaClient,
  secondary: PrismaClient
): Promise<TableMeta[] | null> {
  try {
    const [pSnap, sSnap] = await Promise.all([
      fetchSingleRoundTripSnapshot(primary),
      fetchSingleRoundTripSnapshot(secondary),
    ]);
    if (!pSnap || !sSnap) return null;

    return SYNC_TABLES.map((spec) => {
      const p = pSnap.get(spec.name);
      const s = sSnap.get(spec.name);
      const primaryCount = p?.count ?? 0;
      const secondaryCount = s?.count ?? 0;
      const drift = primaryCount - secondaryCount;
      const primaryLatest = p?.latest ?? null;
      const secondaryLatest = s?.latest ?? null;
      const primaryMs = primaryLatest?.getTime() ?? 0;
      const secondaryMs = secondaryLatest?.getTime() ?? 0;
      const hasCountChange = drift !== 0;
      const hasTimestampUpdate = Boolean(spec.timestampField && primaryMs > secondaryMs);

      return {
        spec,
        primaryCount,
        secondaryCount,
        drift,
        primaryLatest,
        secondaryLatest,
        hasOwnChange: hasCountChange || hasTimestampUpdate,
      };
    });
  } catch {
    return null;
  }
}

export async function runConditionalDbSync(
  injectedClients?: { primary: PrismaClient; secondary: PrismaClient }
): Promise<DbSyncResult> {
  const syncedAt = new Date().toISOString();
  let primary: PrismaClient;
  let secondary: PrismaClient;
  let shouldDisconnect = false;

  if (injectedClients) {
    primary = injectedClients.primary;
    secondary = injectedClients.secondary;
  } else {
    const secondaryUrl = getSecondaryDatabaseUrl();
    if (!secondaryUrl) {
      return {
        ok: true,
        skipped: true,
        reason: "No secondary database configured (SECONDARY_DATABASE_URL not set)",
        changed: false,
        copyJobRan: false,
        syncedAt,
        totalDrift: 0,
        totalCopied: 0,
        totalDeleted: 0,
        tables: {},
      };
    }
    primary = new PrismaClient({ log: ["error"] });
    secondary = new PrismaClient({
      log: ["error"],
      datasources: { db: { url: secondaryUrl } },
    });
    shouldDisconnect = true;
  }

  const report: Record<string, TableSyncReport> = {};
  const changedTables = new Set<string>();
  let totalCopied = 0;
  let totalDeleted = 0;

  try {
    // Phase 1: Single-round-trip UNION ALL snapshot for real Postgres clients (2 queries instead of ~108);
    // falls back to chunked inspectTableMeta for injected mock clients in unit tests.
    let metas: TableMeta[] = [];
    const fastMetas = !injectedClients
      ? await inspectAllTablesFast(primary, secondary)
      : null;

    if (fastMetas) {
      metas = fastMetas;
    } else {
      const CHUNK_SIZE = 6;
      for (let i = 0; i < SYNC_TABLES.length; i += CHUNK_SIZE) {
        const chunk = SYNC_TABLES.slice(i, i + CHUNK_SIZE);
        const chunkMetas = await Promise.all(
          chunk.map((spec) => inspectTableMeta(spec, primary, secondary))
        );
        metas.push(...chunkMetas);
      }
    }

    // Condition check: if NO table had any update, insert, or delete → do nothing
    const anyDirectChange = metas.some((m) => m.hasOwnChange);
    if (!anyDirectChange) {
      for (const m of metas) {
        report[m.spec.name] = m.error
          ? {
              primaryCount: -1,
              secondaryCount: -1,
              drift: 0,
              updatedDetected: false,
              copied: 0,
              deleted: 0,
              status: "ERROR",
              error: m.error,
            }
          : {
              primaryCount: m.primaryCount,
              secondaryCount: m.secondaryCount,
              drift: 0,
              updatedDetected: false,
              copied: 0,
              deleted: 0,
              status: "UNCHANGED_SKIPPED",
            };
      }
      const hasErrors = metas.some((m) => Boolean(m.error));
      return {
        ok: !hasErrors,
        skipped: !hasErrors,
        reason: hasErrors ? undefined : "No database updates detected — copy job skipped",
        changed: false,
        copyJobRan: false,
        syncedAt,
        totalDrift: 0,
        totalCopied: 0,
        totalDeleted: 0,
        tables: report,
      };
    }

    // Phase 2: Copy ONLY changed tables (in FK dependency order)
    for (const meta of metas) {
      const { spec, primaryCount, secondaryCount, drift, secondaryLatest } = meta;

      if (meta.error) {
        report[spec.name] = {
          primaryCount: -1,
          secondaryCount: -1,
          drift: 0,
          updatedDetected: false,
          copied: 0,
          deleted: 0,
          status: "ERROR",
          error: meta.error,
        };
        continue;
      }

      const hasParentChange = Boolean(spec.parentTable && changedTables.has(spec.parentTable));
      const hasChanged = meta.hasOwnChange || hasParentChange;

      if (!hasChanged) {
        report[spec.name] = {
          primaryCount,
          secondaryCount,
          drift: 0,
          updatedDetected: false,
          copied: 0,
          deleted: 0,
          status: "UNCHANGED_SKIPPED",
        };
        continue;
      }

      changedTables.add(spec.name);

      try {
        const pDel = getDelegate(primary, spec.delegateKey);
        const sDel = getDelegate(secondary, spec.delegateKey);
        let copied = 0;
        let deleted = 0;

        let rowsToUpsert: Record<string, unknown>[] = [];
        if (spec.timestampField) {
          const hasTimestampUpdate =
            (meta.primaryLatest?.getTime() ?? 0) > (secondaryLatest?.getTime() ?? 0);

          if (hasTimestampUpdate || (primaryCount > 0 && secondaryCount === 0)) {
            rowsToUpsert = await pDel.findMany({
              where: secondaryLatest
                ? { [spec.timestampField]: { gt: secondaryLatest } }
                : undefined,
              orderBy: { [spec.timestampField]: "asc" },
            });
          }

          if (primaryCount > secondaryCount && rowsToUpsert.length < drift) {
            const [pIds, sIds] = await Promise.all([
              pDel.findMany({ select: { id: true } }),
              sDel.findMany({ select: { id: true } }),
            ]);
            const existingSecIds = new Set(sIds.map((r) => String(r.id)));
            const alreadyQueuedIds = new Set(rowsToUpsert.map((r) => String(r.id)));
            const missingIds = pIds
              .map((r) => String(r.id))
              .filter((id) => !existingSecIds.has(id) && !alreadyQueuedIds.has(id));

            if (missingIds.length > 0) {
              const BATCH_SIZE = 500;
              for (let idx = 0; idx < missingIds.length; idx += BATCH_SIZE) {
                const batch = missingIds.slice(idx, idx + BATCH_SIZE);
                const missingRows = await pDel.findMany({
                  where: { id: { in: batch } },
                });
                rowsToUpsert = [...rowsToUpsert, ...missingRows];
              }
            }
          }
        } else {
          rowsToUpsert = await pDel.findMany();
        }

        let skippedConstraints = 0;
        for (const row of rowsToUpsert) {
          const id = row.id;
          if (typeof id !== "string") continue;
          const { id: _ignoredId, ...updateData } = row;
          try {
            await sDel.upsert({
              where: { id },
              update: updateData,
              create: row,
            });
            copied++;
          } catch {
            skippedConstraints++;
          }
        }
        if (skippedConstraints > 0) {
          console.warn(`[DB Sync] ${spec.name}: skipped ${skippedConstraints} row(s) due to constraint mismatch`);
        }

        if (primaryCount < secondaryCount || hasParentChange) {
          const [pIds, sIds] = await Promise.all([
            pDel.findMany({ select: { id: true } }),
            sDel.findMany({ select: { id: true } }),
          ]);
          const primaryIdSet = new Set(pIds.map((r) => String(r.id)));
          const extraIds = sIds
            .map((r) => String(r.id))
            .filter((id) => !primaryIdSet.has(id));

          if (extraIds.length > 0) {
            const BATCH_SIZE = 500;
            for (let idx = 0; idx < extraIds.length; idx += BATCH_SIZE) {
              const batch = extraIds.slice(idx, idx + BATCH_SIZE);
              const delRes = await sDel.deleteMany({
                where: { id: { in: batch } },
              });
              deleted += delRes.count;
            }
          }
        }

        totalCopied += copied;
        totalDeleted += deleted;

        report[spec.name] = {
          primaryCount,
          secondaryCount,
          drift,
          updatedDetected: true,
          copied,
          deleted,
          status: "SYNCED",
        };
      } catch (err) {
        report[spec.name] = {
          primaryCount,
          secondaryCount,
          drift,
          updatedDetected: true,
          copied: 0,
          deleted: 0,
          status: "ERROR",
          error: err instanceof Error ? err.message.slice(0, 120) : "Unknown error",
        };
      }
    }
  } finally {
    if (shouldDisconnect) {
      await Promise.allSettled([primary.$disconnect(), secondary.$disconnect()]);
    }
  }

  const totalDrift = Object.values(report).reduce((sum, t) => sum + Math.abs(t.drift), 0);
  const hasErrors = Object.values(report).some((t) => t.status === "ERROR");
  const changed = changedTables.size > 0;
  const copyJobRan = totalCopied > 0 || totalDeleted > 0;

  if (changed && !hasErrors) {
    markDbSynced();
  }

  return {
    ok: !hasErrors,
    skipped: !changed,
    reason: !changed ? "No database updates detected — copy job skipped" : undefined,
    changed,
    copyJobRan,
    syncedAt,
    totalDrift,
    totalCopied,
    totalDeleted,
    tables: report,
  };
}
