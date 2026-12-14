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
  uniqueKeys?: string[][];
}

// Ordered by foreign-key dependencies (parents before children)
const SYNC_TABLES: SyncTableSpec[] = [
  { name: "User", delegateKey: "user", timestampField: "updatedAt", uniqueKeys: [["email"], ["phone"]] },
  { name: "OwnerProfile", delegateKey: "ownerProfile", timestampField: "updatedAt", uniqueKeys: [["userId"]] },
  { name: "PGProperty", delegateKey: "pGProperty", timestampField: "updatedAt", uniqueKeys: [["slug"]] },
  { name: "PropertyAddress", delegateKey: "propertyAddress", parentTable: "PGProperty", uniqueKeys: [["propertyId"]] },
  { name: "Amenity", delegateKey: "amenity", uniqueKeys: [["name"], ["code"]] },
  { name: "PropertyAmenity", delegateKey: "propertyAmenity", parentTable: "PGProperty", uniqueKeys: [["propertyId", "amenityId"]] },
  { name: "Room", delegateKey: "room", timestampField: "updatedAt", uniqueKeys: [["propertyId", "roomNumber"]] },
  { name: "Bed", delegateKey: "bed", timestampField: "updatedAt", uniqueKeys: [["roomId", "bedNumber"]] },
  { name: "Media", delegateKey: "media", timestampField: "updatedAt" },
  { name: "PropertyMedia", delegateKey: "propertyMedia", timestampField: "createdAt" },
  { name: "VirtualTour", delegateKey: "virtualTour", timestampField: "updatedAt" },
  { name: "TenantProfile", delegateKey: "tenantProfile", timestampField: "updatedAt", uniqueKeys: [["userId"], ["currentBedId"]] },
  { name: "Booking", delegateKey: "booking", timestampField: "updatedAt", uniqueKeys: [["bookingReference"]] },
  { name: "BookingStatusHistory", delegateKey: "bookingStatusHistory", timestampField: "createdAt" },
  { name: "TenantAllocation", delegateKey: "tenantAllocation", timestampField: "updatedAt" },
  { name: "RentSchedule", delegateKey: "rentSchedule", timestampField: "updatedAt", uniqueKeys: [["tenantProfileId", "billingMonth"]] },
  { name: "Invoice", delegateKey: "invoice", timestampField: "updatedAt", uniqueKeys: [["invoiceNumber"]] },
  { name: "Payment", delegateKey: "payment", timestampField: "updatedAt", uniqueKeys: [["receiptNumber"], ["razorpayOrderId"], ["razorpayPaymentId"]] },
  { name: "Refund", delegateKey: "refund", timestampField: "createdAt", uniqueKeys: [["razorpayRefundId"]] },
  { name: "Review", delegateKey: "review", timestampField: "updatedAt" },
  { name: "MaintenanceRequest", delegateKey: "maintenanceRequest", timestampField: "updatedAt", uniqueKeys: [["ticketId"]] },
  { name: "PropertyVisit", delegateKey: "propertyVisit", timestampField: "updatedAt" },
  { name: "Announcement", delegateKey: "announcement", timestampField: "updatedAt" },
  { name: "StaffProfile", delegateKey: "staffProfile", timestampField: "updatedAt", uniqueKeys: [["userId"]] },
  { name: "StaffInvitation", delegateKey: "staffInvitation", timestampField: "updatedAt", uniqueKeys: [["token"]] },
  { name: "Notification", delegateKey: "notification", timestampField: "createdAt" },
  { name: "EmailLog", delegateKey: "emailLog", timestampField: "sentAt" },
  { name: "OutboxMessage", delegateKey: "outboxMessage", timestampField: "updatedAt", uniqueKeys: [["eventId"]] },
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

async function deleteUniqueConflicts(
  spec: SyncTableSpec,
  row: Record<string, unknown>,
  sDel: DynamicDelegate
): Promise<boolean> {
  if (!spec.uniqueKeys || spec.uniqueKeys.length === 0) return false;
  const id = String(row.id);
  const orClauses: Record<string, unknown>[] = [];

  for (const keyTuple of spec.uniqueKeys) {
    const valid = keyTuple.every((field) => row[field] !== null && row[field] !== undefined);
    if (!valid) continue;
    if (keyTuple.length === 1) {
      orClauses.push({ [keyTuple[0]]: row[keyTuple[0]] });
    } else {
      orClauses.push({ AND: keyTuple.map((field) => ({ [field]: row[field] })) });
    }
  }

  if (orClauses.length === 0) return false;

  const conflicts = await sDel.findMany({
    where: {
      AND: [{ id: { not: id } }, { OR: orClauses }],
    },
    select: { id: true },
  });

  const conflictIds = conflicts.map((c) => String(c.id)).filter(Boolean);
  if (conflictIds.length === 0) return false;

  await sDel.deleteMany({
    where: { id: { in: conflictIds } },
  });
  return true;
}

async function pruneStaleExtraIdsReversed(
  primary: PrismaClient,
  secondary: PrismaClient
): Promise<number> {
  let totalPruned = 0;
  for (const spec of [...SYNC_TABLES].reverse()) {
    try {
      const pDel = getDelegate(primary, spec.delegateKey);
      const sDel = getDelegate(secondary, spec.delegateKey);
      const secondaryCount = await sDel.count();
      if (secondaryCount === 0) continue;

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
          const res = await sDel.deleteMany({ where: { id: { in: batch } } });
          totalPruned += res.count;
        }
      }
    } catch {
      // Continue best-effort up the dependency chain
    }
  }
  return totalPruned;
}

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
    let cascadeDeleteOccurred = false;
    for (const meta of metas) {
      const { spec, primaryCount, secondaryLatest } = meta;
      let secondaryCount = meta.secondaryCount;
      let drift = meta.drift;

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

      const pDel = getDelegate(primary, spec.delegateKey);
      const sDel = getDelegate(secondary, spec.delegateKey);

      if (cascadeDeleteOccurred) {
        try {
          const liveSecondaryCount = await sDel.count();
          if (liveSecondaryCount !== secondaryCount) {
            secondaryCount = liveSecondaryCount;
            drift = primaryCount - secondaryCount;
          }
        } catch {
          // Keep snapshotted count on transient read error
        }
      }

      const hasParentChange = Boolean(spec.parentTable && changedTables.has(spec.parentTable));
      let hasChanged = meta.hasOwnChange || hasParentChange || primaryCount !== secondaryCount;
      let idParityMismatch = false;

      // Timestamp-less lookup/join tables (Amenity, PropertyAddress, PropertyAmenity)
      // can drift in IDs while having identical counts.
      if (!hasChanged && !spec.timestampField && primaryCount > 0 && primaryCount === secondaryCount) {
        try {
          const [pIds, sIds] = await Promise.all([
            pDel.findMany({ select: { id: true } }),
            sDel.findMany({ select: { id: true } }),
          ]);
          if (pIds.length === primaryCount && sIds.length === secondaryCount) {
            const pIdSet = new Set(pIds.map((r) => String(r.id)));
            if (sIds.some((r) => !pIdSet.has(String(r.id)))) {
              hasChanged = true;
              idParityMismatch = true;
            }
          }
        } catch {
          // Non-fatal
        }
      }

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
        let copied = 0;
        let deleted = 0;

        let rowsToUpsert: Record<string, unknown>[] = [];
        if (spec.timestampField) {
          const effectiveSecondaryLatest = secondaryCount === 0 ? null : secondaryLatest;
          const hasTimestampUpdate =
            (meta.primaryLatest?.getTime() ?? 0) > (effectiveSecondaryLatest?.getTime() ?? 0);

          if (hasTimestampUpdate || (primaryCount > 0 && secondaryCount === 0)) {
            rowsToUpsert = await pDel.findMany({
              where: effectiveSecondaryLatest
                ? { [spec.timestampField]: { gt: effectiveSecondaryLatest } }
                : undefined,
              orderBy: { [spec.timestampField]: "asc" },
            });
          }

          if (
            (primaryCount > secondaryCount && rowsToUpsert.length < drift) ||
            secondaryCount < meta.secondaryCount
          ) {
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

        let prunedStalePass = false;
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
            let resolved = false;
            try {
              const removedConflict = await deleteUniqueConflicts(spec, row, sDel);
              if (removedConflict) {
                cascadeDeleteOccurred = true;
                await sDel.upsert({
                  where: { id },
                  update: updateData,
                  create: row,
                });
                copied++;
                resolved = true;
              }
            } catch {
              // Conflicting secondary row may have non-cascading child FKs; prune leaves-first once and retry
              if (!prunedStalePass) {
                prunedStalePass = true;
                cascadeDeleteOccurred = true;
                deleted += await pruneStaleExtraIdsReversed(primary, secondary);
                try {
                  await deleteUniqueConflicts(spec, row, sDel);
                  await sDel.upsert({
                    where: { id },
                    update: updateData,
                    create: row,
                  });
                  copied++;
                  resolved = true;
                } catch {
                  // Leave skippedConstraints to increment below
                }
              }
            }
            if (!resolved) {
              skippedConstraints++;
            }
          }
        }
        if (skippedConstraints > 0) {
          console.warn(`[DB Sync] ${spec.name}: skipped ${skippedConstraints} row(s) due to constraint mismatch`);
        }

        if (
          secondaryCount > 0 &&
          (primaryCount !== secondaryCount || hasParentChange || idParityMismatch)
        ) {
          const [pIds, sIds] = await Promise.all([
            pDel.findMany({ select: { id: true } }),
            sDel.findMany({ select: { id: true } }),
          ]);
          const primaryIdSet = new Set(pIds.map((r) => String(r.id)));
          const extraIds = sIds
            .map((r) => String(r.id))
            .filter((id) => !primaryIdSet.has(id));

          if (extraIds.length > 0) {
            cascadeDeleteOccurred = true;
            const BATCH_SIZE = 500;
            try {
              for (let idx = 0; idx < extraIds.length; idx += BATCH_SIZE) {
                const batch = extraIds.slice(idx, idx + BATCH_SIZE);
                const delRes = await sDel.deleteMany({
                  where: { id: { in: batch } },
                });
                deleted += delRes.count;
              }
            } catch {
              if (!prunedStalePass) {
                prunedStalePass = true;
                deleted += await pruneStaleExtraIdsReversed(primary, secondary);
              }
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
