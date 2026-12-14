import { PrismaClient } from "@prisma/client";

type DbRole = "primary" | "secondary";

export interface DbFailoverStatus {
  activeRole: DbRole;
  hasSecondary: boolean;
  primaryHost: string | null;
  secondaryHost: string | null;
  failoverCount: number;
  failedOverAt: string | null;
  lastError: string | null;
  replicationLagMs: number | null;
  pendingSecondaryWrites: number;
  hasPendingDbUpdates: boolean;
  lastDbUpdateAt: string | null;
}

interface DbFailoverState {
  activeRole: DbRole;
  failedOverAt: number | null;
  lastError: string | null;
  failoverCount: number;
  lastProbeAt: number | null;
  replicationLagMs: number | null;
  pendingSecondaryWrites: number;
  hasPendingDbUpdates: boolean;
  lastDbUpdateAt: number | null;
}

// After failover, wait 30s before probing primary again
const PRIMARY_RECOVERY_COOLDOWN_MS = 30_000;

// Write methods that should be replicated to secondary
const WRITE_METHODS = new Set([
  "create", "createMany", "createManyAndReturn",
  "update", "updateMany", "upsert",
  "delete", "deleteMany",
]);

// Direct methods handled specially
const READ_DIRECT_METHODS = new Set(["$queryRaw", "$queryRawUnsafe"]);
const WRITE_DIRECT_METHODS = new Set([
  "$executeRaw", "$executeRawUnsafe",
  "$transaction",
]);
const DIRECT_METHODS = new Set([
  ...READ_DIRECT_METHODS,
  ...WRITE_DIRECT_METHODS,
]);

declare global {
  // eslint-disable-next-line no-var
  var prismaPrimaryGlobal: PrismaClient | undefined;
  // eslint-disable-next-line no-var
  var prismaSecondaryGlobal: PrismaClient | undefined;
  // eslint-disable-next-line no-var
  var prismaFailoverState: DbFailoverState | undefined;
}

// ── URL helpers ────────────────────────────────────────────────────────────

function getPrimaryUrl(): string | undefined {
  return process.env.DATABASE_URL;
}

export function getSecondaryDatabaseUrl(): string | undefined {
  const primary = getPrimaryUrl();
  for (const key of [
    "SECONDARY_DATABASE_URL",
    "FALLBACK_DATABASE_URL",
    "DATABASE_URL_POOLED",
    "POSTGRES_URL",
    "PRISMA_DATABASE_URL",
  ]) {
    const url = process.env[key];
    if (url && url.trim() && url.trim() !== primary) return url.trim();
  }
  return undefined;
}

function extractHost(url?: string): string | null {
  if (!url) return null;
  try { return new URL(url).hostname; } catch { return null; }
}

// ── Client factory ─────────────────────────────────────────────────────────

function createPrismaClient(datasourceUrl?: string): PrismaClient {
  const log: ("error" | "warn")[] = ["error"];
  if (process.env.NODE_ENV === "development") log.push("warn");
  if (datasourceUrl) {
    return new PrismaClient({ log, datasources: { db: { url: datasourceUrl } } });
  }
  return new PrismaClient({ log });
}

// ── Singleton clients ──────────────────────────────────────────────────────

const primaryClient: PrismaClient =
  globalThis.prismaPrimaryGlobal ?? createPrismaClient(getPrimaryUrl());

const secondaryUrl = getSecondaryDatabaseUrl();
const secondaryClient: PrismaClient | null = secondaryUrl
  ? (globalThis.prismaSecondaryGlobal ?? createPrismaClient(secondaryUrl))
  : null;

const failoverState: DbFailoverState =
  globalThis.prismaFailoverState ?? {
    activeRole: "primary",
    failedOverAt: null,
    lastError: null,
    failoverCount: 0,
    lastProbeAt: null,
    replicationLagMs: null,
    pendingSecondaryWrites: 0,
    hasPendingDbUpdates: false,
    lastDbUpdateAt: null,
  };

if (process.env.NODE_ENV !== "production") {
  globalThis.prismaPrimaryGlobal = primaryClient;
  if (secondaryClient) globalThis.prismaSecondaryGlobal = secondaryClient;
  globalThis.prismaFailoverState = failoverState;
}

// ── Error classification ───────────────────────────────────────────────────

const CONNECTIVITY_CODES = new Set([
  "P1000", "P1001", "P1002", "P1003", "P1008", "P1011", "P1017", "P2024",
]);

export function isDatabaseConnectivityError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: string; name?: string; message?: string };
  if (e.code && CONNECTIVITY_CODES.has(e.code)) return true;
  if (
    e.name === "PrismaClientInitializationError" ||
    e.name === "PrismaClientRustPanicError"
  ) return true;
  const msg = (e.message ?? "").toLowerCase();
  return (
    msg.includes("can't reach database server") ||
    msg.includes("connection refused") ||
    msg.includes("connection terminated") ||
    msg.includes("connection closed") ||
    msg.includes("server has closed the connection") ||
    msg.includes("error in postgresql connection") ||
    msg.includes("kind: closed") ||
    msg.includes("broken pipe") ||
    msg.includes("econnrefused") ||
    msg.includes("enotfound") ||
    msg.includes("etimedout") ||
    msg.includes("econnreset") ||
    msg.includes("socket hang up") ||
    msg.includes("timed out") ||
    msg.includes("control plane request failed") ||
    msg.includes("error querying the database")
  );
}

// ── Active client selection ────────────────────────────────────────────────

let primaryProbeInFlight = false;

function schedulePrimaryRecoveryProbe(): void {
  if (primaryProbeInFlight) return;
  primaryProbeInFlight = true;
  primaryClient
    .$queryRaw`SELECT 1`
    .then(() => {
      failoverState.activeRole = "primary";
      failoverState.failedOverAt = null;
      failoverState.lastError = null;
      console.info("[DB] Primary health probe succeeded — switching back to primary.");
    })
    .catch(() => {
      // Extend cooldown window rather than sending live traffic to a still-down primary
      failoverState.failedOverAt = Date.now();
    })
    .finally(() => {
      primaryProbeInFlight = false;
    });
}

function getActiveClient(): PrismaClient {
  if (failoverState.activeRole === "secondary" && secondaryClient) {
    // Half-open recovery probe: verify primary responds to SELECT 1 before flipping live traffic back
    if (
      failoverState.failedOverAt &&
      Date.now() - failoverState.failedOverAt >= PRIMARY_RECOVERY_COOLDOWN_MS
    ) {
      schedulePrimaryRecoveryProbe();
    }
    return secondaryClient;
  }
  return primaryClient;
}

// ── Write-through async replication ───────────────────────────────────────
// After every successful write to primary, fire the same operation on
// secondary without blocking the response. If secondary write fails we log
// a warning (the reconciliation cron will catch the gap).

function didActuallyMutate(methodKey: string, result: unknown): boolean {
  if (
    methodKey === "createMany" ||
    methodKey === "updateMany" ||
    methodKey === "deleteMany"
  ) {
    if (result && typeof result === "object" && "count" in result) {
      return Number((result as { count?: number }).count ?? 0) > 0;
    }
  }
  return true;
}

function buildSecondaryWriteArgs(
  methodKey: string,
  args: unknown[],
  primaryResult: unknown
): unknown[] {
  if (
    (methodKey === "create" || methodKey === "upsert") &&
    args.length > 0 &&
    args[0] &&
    typeof args[0] === "object" &&
    primaryResult &&
    typeof primaryResult === "object" &&
    "id" in primaryResult &&
    typeof (primaryResult as { id?: unknown }).id === "string"
  ) {
    const firstArg = args[0] as Record<string, unknown>;
    const dataKey = methodKey === "create" ? "data" : "create";
    const dataObj = firstArg[dataKey];
    if (dataObj && typeof dataObj === "object" && !("id" in dataObj)) {
      return [
        {
          ...firstArg,
          [dataKey]: {
            ...(dataObj as Record<string, unknown>),
            id: (primaryResult as { id: string }).id,
          },
        },
        ...args.slice(1),
      ];
    }
  }
  return args;
}

function recordDbMutation(): void {
  failoverState.hasPendingDbUpdates = true;
  failoverState.lastDbUpdateAt = Date.now();
}

export function markDbSynced(): void {
  failoverState.hasPendingDbUpdates = false;
}

function replicateAsync(
  modelKey: string,
  methodKey: string,
  args: unknown[],
  primaryResult?: unknown
): void {
  if (!secondaryClient) return;
  failoverState.pendingSecondaryWrites++;
  const start = Date.now();
  const delegate = (
    secondaryClient as unknown as Record<
      string,
      Record<string, (...a: unknown[]) => Promise<unknown>>
    >
  )[modelKey];
  if (!delegate || typeof delegate[methodKey] !== "function") {
    failoverState.pendingSecondaryWrites--;
    return;
  }

  const secondaryArgs = buildSecondaryWriteArgs(methodKey, args, primaryResult);

  // Fire-and-forget in the next event-loop tick so the primary result
  // is already on its way back to the caller
  Promise.resolve().then(async () => {
    try {
      await delegate[methodKey](...secondaryArgs);
      failoverState.replicationLagMs = Date.now() - start;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[DB Replication] Secondary write failed for ${modelKey}.${methodKey}: ${msg.slice(0, 120)}`);
    } finally {
      failoverState.pendingSecondaryWrites = Math.max(0, failoverState.pendingSecondaryWrites - 1);
    }
  });
}

function triggerFailover(err: unknown, isWrite: boolean): void {
  const message = err instanceof Error ? err.message : String(err);
  failoverState.activeRole = "secondary";
  failoverState.failedOverAt = Date.now();
  failoverState.lastError = message.slice(0, 240);
  failoverState.failoverCount++;

  console.warn(
    `[DB Failover] Primary unavailable: ${failoverState.lastError}. ` +
    `${isWrite ? "Rejecting write (safe)." : "Failing over reads to secondary."}`
  );
}

function writeRejectedError(): Error {
  return Object.assign(
    new Error("Database is temporarily unavailable for writes. Please try again in a moment."),
    { code: "DB_FAILOVER_WRITE_REJECTED", status: 503 }
  );
}

// ── Core query executor ────────────────────────────────────────────────────
// READ  → active client only (primary in normal mode, secondary in failover)
// WRITE → primary (blocking) + secondary (async replicate only if rows mutated)
//         If primary is DOWN during failover, writes return 503 (no split-brain)

async function executeQuery<T>(
  modelKey: string,
  methodKey: string,
  args: unknown[]
): Promise<T> {
  const isWrite = WRITE_METHODS.has(methodKey);
  const active = getActiveClient();
  const isOnPrimary = active === primaryClient;

  // During failover, reject writes to prevent split-brain
  if (isWrite && !isOnPrimary) {
    throw writeRejectedError();
  }

  const delegate = (
    active as unknown as Record<
      string,
      Record<string, (...a: unknown[]) => Promise<unknown>>
    >
  )[modelKey];

  try {
    const result = await delegate[methodKey](...args) as T;

    // Only replicate to secondary when an actual DB mutation happened on primary
    if (isWrite && isOnPrimary && didActuallyMutate(methodKey, result)) {
      recordDbMutation();
      replicateAsync(modelKey, methodKey, args, result);
    }

    return result;
  } catch (err) {
    if (!isDatabaseConnectivityError(err)) throw err;

    // Retry once after brief backoff in case a pooled Neon/PostgreSQL socket is waking from cold start
    try {
      await new Promise((resolve) => setTimeout(resolve, 350));
      const retryResult = await delegate[methodKey](...args) as T;
      if (isWrite && isOnPrimary && didActuallyMutate(methodKey, retryResult)) {
        recordDbMutation();
        replicateAsync(modelKey, methodKey, args, retryResult);
      }
      return retryResult;
    } catch (retryErr) {
      if (!isDatabaseConnectivityError(retryErr)) throw retryErr;

      // Primary connectivity failure → fail over to secondary for reads
      if (isOnPrimary && secondaryClient) {
        triggerFailover(retryErr, isWrite);

        if (isWrite) {
          throw writeRejectedError();
        }

        // Retry read on secondary
        const secDelegate = (
          secondaryClient as unknown as Record<
            string,
            Record<string, (...a: unknown[]) => Promise<unknown>>
          >
        )[modelKey];
        return await secDelegate[methodKey](...args) as T;
      }

      throw retryErr;
    }
  }
}

async function executeDirectMethod(prop: string, args: unknown[]): Promise<unknown> {
  const isWrite = WRITE_DIRECT_METHODS.has(prop);
  const active = getActiveClient();
  const isOnPrimary = active === primaryClient;

  if (isWrite && !isOnPrimary) {
    throw writeRejectedError();
  }

  const fn = (active as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[prop];
  try {
    const result = await fn.apply(active, args);
    if (isWrite && isOnPrimary) {
      recordDbMutation();
    }
    return result;
  } catch (err) {
    if (!isDatabaseConnectivityError(err)) throw err;

    if (isOnPrimary) {
      await new Promise((r) => setTimeout(r, 350));
      try {
        const retryResult = await fn.apply(active, args);
        if (isWrite) {
          recordDbMutation();
        }
        return retryResult;
      } catch (retryErr) {
        if (!isDatabaseConnectivityError(retryErr)) throw retryErr;
        if (secondaryClient) {
          triggerFailover(retryErr, isWrite);
          if (isWrite) throw writeRejectedError();

          const secFn = (secondaryClient as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[prop];
          return await secFn.apply(secondaryClient, args);
        }
        throw retryErr;
      }
    }

    throw err;
  }
}

// ── Prisma model proxy ─────────────────────────────────────────────────────

function createModelProxy(modelKey: string): object {
  return new Proxy({}, {
    get(_t, methodKey) {
      if (typeof methodKey !== "string") return undefined;
      return (...args: unknown[]) => executeQuery(modelKey, methodKey, args);
    },
  });
}

// ── Public Prisma proxy (single import for entire app) ─────────────────────

export const prisma: PrismaClient = new Proxy(primaryClient, {
  get(target, prop) {
    if (typeof prop !== "string") return Reflect.get(target, prop);

    // Raw/transaction methods: reads fail over to secondary; writes record mutation or reject in failover
    if (DIRECT_METHODS.has(prop)) {
      return (...args: unknown[]) => executeDirectMethod(prop, args);
    }

    // Lifecycle / introspection methods: delegate to target directly
    if (["$connect", "$disconnect", "$on", "$use", "$extends"].includes(prop)) {
      const val = Reflect.get(target, prop);
      return typeof val === "function" ? val.bind(target) : val;
    }

    // Model delegates (user, pGProperty, booking, …)
    if (!prop.startsWith("_") && prop in target) {
      return createModelProxy(prop);
    }

    return Reflect.get(target, prop);
  },
});

// ── Exported status + probe helpers ──────────────────────────────────────

export function getDbFailoverStatus(): DbFailoverStatus {
  return {
    activeRole: failoverState.activeRole,
    hasSecondary: Boolean(secondaryClient),
    primaryHost: extractHost(getPrimaryUrl()),
    secondaryHost: extractHost(secondaryUrl),
    failoverCount: failoverState.failoverCount,
    failedOverAt: failoverState.failedOverAt
      ? new Date(failoverState.failedOverAt).toISOString()
      : null,
    lastError: failoverState.lastError,
    replicationLagMs: failoverState.replicationLagMs,
    pendingSecondaryWrites: failoverState.pendingSecondaryWrites,
    hasPendingDbUpdates: failoverState.hasPendingDbUpdates,
    lastDbUpdateAt: failoverState.lastDbUpdateAt
      ? new Date(failoverState.lastDbUpdateAt).toISOString()
      : null,
  };
}

export async function probeDatabase(role: DbRole): Promise<{
  configured: boolean;
  healthy: boolean;
  latencyMs: number;
  host: string | null;
  error?: string;
}> {
  if (role === "secondary" && !secondaryClient) {
    return { configured: false, healthy: false, latencyMs: 0, host: null };
  }
  const client = role === "secondary" ? secondaryClient! : primaryClient;
  const host = role === "secondary" ? extractHost(secondaryUrl) : extractHost(getPrimaryUrl());
  const start = Date.now();
  try {
    await client.$queryRaw`SELECT 1`;
    return { configured: true, healthy: true, latencyMs: Date.now() - start, host };
  } catch (err) {
    return {
      configured: true,
      healthy: false,
      latencyMs: Date.now() - start,
      host,
      error: err instanceof Error ? err.message.slice(0, 120) : "Unreachable",
    };
  }
}

export default prisma;
