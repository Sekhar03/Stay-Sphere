import { PrismaClient } from "@prisma/client";

type DbRole = "primary" | "secondary";

interface DbFailoverState {
  activeRole: DbRole;
  failedOverAt: number | null;
  lastError: string | null;
  failoverCount: number;
  lastProbeAt: number | null;
}

export interface DbFailoverStatus {
  activeRole: DbRole;
  hasSecondary: boolean;
  primaryHost: string | null;
  secondaryHost: string | null;
  failoverCount: number;
  failedOverAt: string | null;
  lastError: string | null;
}

const PRIMARY_RECOVERY_COOLDOWN_MS = 30_000;

declare global {
  // eslint-disable-next-line no-var
  var prismaPrimaryGlobal: PrismaClient | undefined;
  // eslint-disable-next-line no-var
  var prismaSecondaryGlobal: PrismaClient | undefined;
  // eslint-disable-next-line no-var
  var prismaFailoverState: DbFailoverState | undefined;
}

function getPrimaryUrl(): string | undefined {
  return process.env.DATABASE_URL;
}

function getSecondaryUrl(): string | undefined {
  const primary = getPrimaryUrl();
  const candidates = [
    process.env.SECONDARY_DATABASE_URL,
    process.env.FALLBACK_DATABASE_URL,
    process.env.DATABASE_URL_POOLED,
    process.env.POSTGRES_URL,
    process.env.PRISMA_DATABASE_URL,
  ];
  for (const url of candidates) {
    if (url && url.trim() && url !== primary) {
      return url.trim();
    }
  }
  return undefined;
}

function extractHost(url?: string): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

function createPrismaClient(datasourceUrl?: string): PrismaClient {
  const log: ("query" | "error" | "warn")[] =
    process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"];
  if (datasourceUrl) {
    return new PrismaClient({
      log,
      datasources: { db: { url: datasourceUrl } },
    });
  }
  return new PrismaClient({ log });
}

const primaryClient: PrismaClient =
  globalThis.prismaPrimaryGlobal ?? createPrismaClient(getPrimaryUrl());

const secondaryUrl = getSecondaryUrl();
const secondaryClient: PrismaClient | null = secondaryUrl
  ? globalThis.prismaSecondaryGlobal ?? createPrismaClient(secondaryUrl)
  : null;

const failoverState: DbFailoverState =
  globalThis.prismaFailoverState ?? {
    activeRole: "primary",
    failedOverAt: null,
    lastError: null,
    failoverCount: 0,
    lastProbeAt: null,
  };

if (process.env.NODE_ENV !== "production") {
  globalThis.prismaPrimaryGlobal = primaryClient;
  if (secondaryClient) {
    globalThis.prismaSecondaryGlobal = secondaryClient;
  }
  globalThis.prismaFailoverState = failoverState;
}

const CONNECTION_ERROR_CODES = new Set([
  "P1000",
  "P1001",
  "P1002",
  "P1003",
  "P1008",
  "P1011",
  "P1017",
  "P2024",
]);

export function isDatabaseConnectivityError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: string; name?: string; message?: string };
  if (e.code && CONNECTION_ERROR_CODES.has(e.code)) return true;
  if (
    e.name === "PrismaClientInitializationError" ||
    e.name === "PrismaClientRustPanicError"
  ) {
    return true;
  }
  const msg = (e.message || "").toLowerCase();
  return (
    msg.includes("can't reach database server") ||
    msg.includes("connection refused") ||
    msg.includes("connection terminated") ||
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

function getClientByRole(role: DbRole): PrismaClient {
  if (role === "secondary" && secondaryClient) {
    return secondaryClient;
  }
  return primaryClient;
}

function selectInitialRole(): DbRole {
  if (failoverState.activeRole === "secondary" && secondaryClient) {
    const elapsed = failoverState.failedOverAt
      ? Date.now() - failoverState.failedOverAt
      : 0;
    if (elapsed >= PRIMARY_RECOVERY_COOLDOWN_MS) {
      return "primary";
    }
    return "secondary";
  }
  return "primary";
}

async function executeWithFailover<T>(
  runner: (client: PrismaClient) => Promise<T>
): Promise<T> {
  const initialRole = selectInitialRole();
  const initialClient = getClientByRole(initialRole);

  try {
    const result = await runner(initialClient);
    if (initialRole === "primary" && failoverState.activeRole === "secondary") {
      failoverState.activeRole = "primary";
      failoverState.failedOverAt = null;
      failoverState.lastError = null;
      console.info("[DB Failover] Primary database recovered — switched back to primary.");
    }
    return result;
  } catch (err) {
    const fallbackRole: DbRole = initialRole === "primary" ? "secondary" : "primary";
    const canFailover =
      (fallbackRole === "secondary" && Boolean(secondaryClient)) ||
      (fallbackRole === "primary" && initialRole === "secondary");

    if (!canFailover || !isDatabaseConnectivityError(err)) {
      throw err;
    }

    const message = err instanceof Error ? err.message : String(err);
    failoverState.activeRole = fallbackRole;
    failoverState.failedOverAt = Date.now();
    failoverState.lastError = message.slice(0, 240);
    failoverState.failoverCount += 1;

    console.warn(
      `[DB Failover] ${initialRole} database unavailable (${failoverState.lastError}). Failing over to ${fallbackRole} database.`
    );

    const fallbackClient = getClientByRole(fallbackRole);
    return await runner(fallbackClient);
  }
}

function createModelProxy(modelKey: string | symbol) {
  return new Proxy(
    {},
    {
      get(_target, methodKey) {
        if (typeof methodKey !== "string") return undefined;
        return (...args: unknown[]) =>
          executeWithFailover((client) => {
            const delegate = (
              client as unknown as Record<
                string,
                Record<string, (...a: unknown[]) => Promise<unknown>>
              >
            )[modelKey as string];
            return delegate[methodKey](...args);
          });
      },
    }
  );
}

const DIRECT_METHODS = new Set([
  "$queryRaw",
  "$queryRawUnsafe",
  "$executeRaw",
  "$executeRawUnsafe",
  "$transaction",
]);

export const prisma: PrismaClient = new Proxy(primaryClient, {
  get(target, prop) {
    if (typeof prop !== "string") {
      return Reflect.get(target, prop);
    }

    if (DIRECT_METHODS.has(prop)) {
      return (...args: unknown[]) =>
        executeWithFailover((client) => {
          const fn = (
            client as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>
          )[prop];
          return fn.apply(client, args);
        });
    }

    if (
      prop === "$connect" ||
      prop === "$disconnect" ||
      prop === "$on" ||
      prop === "$use" ||
      prop === "$extends"
    ) {
      const val = Reflect.get(target, prop);
      return typeof val === "function" ? val.bind(target) : val;
    }

    if (!prop.startsWith("_") && prop in target) {
      return createModelProxy(prop);
    }

    return Reflect.get(target, prop);
  },
});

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
    return {
      configured: false,
      healthy: false,
      latencyMs: 0,
      host: null,
    };
  }
  const client = role === "secondary" ? secondaryClient! : primaryClient;
  const host =
    role === "secondary"
      ? extractHost(secondaryUrl)
      : extractHost(getPrimaryUrl());
  const start = Date.now();
  try {
    await client.$queryRaw`SELECT 1`;
    return {
      configured: true,
      healthy: true,
      latencyMs: Date.now() - start,
      host,
    };
  } catch (err) {
    return {
      configured: true,
      healthy: false,
      latencyMs: Date.now() - start,
      host,
      error: err instanceof Error ? err.message : "Database unreachable",
    };
  }
}

export default prisma;
