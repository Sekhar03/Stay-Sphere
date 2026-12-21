export const dynamic = "force-dynamic";
import { NextResponse } from "next/server";
import net from "node:net";
import prisma, { getDbFailoverStatus, probeDatabase } from "@/lib/db/prisma";
import { isEc2RemoteConfigured } from "@/lib/media/storage";
import { requireAuth } from "@/lib/auth/rbac";
import { Role } from "@/lib/constants";
import { getRedis } from "@/lib/cache/redisCache";
import { rentReminderQueue } from "@/lib/queue/rentQueue";
import {
  mailerCircuitBreaker,
  mapsCircuitBreaker,
  paymentCircuitBreaker,
  type CircuitState,
} from "@/lib/circuitBreaker";

export type NodeHealthStatus = "HEALTHY" | "DEGRADED" | "DOWN" | "NOT_CONFIGURED";

export interface ServiceNodeHealth {
  id: string;
  label: string;
  layer: "EDGE" | "CORE" | "DATA" | "EXTERNAL";
  status: NodeHealthStatus;
  latencyMs?: number;
  detail: string;
  rcaHint?: string;
  recoveryAction?: string;
  metrics?: Record<string, string | number>;
  configured: boolean;
}

// Known placeholder / dummy credential patterns
const PLACEHOLDER_PATTERNS = [
  "replacewithyours",
  "example",
  "dummy",
  "xxx",
  "test_staysphere",
  "staysphere_dummy",
  "staysphere_secret_access_key",
  "AKIA_STAYSPHERE",
  "staysphere_example",
  "re_staysphere_dummy",
];

function isPlaceholder(val?: string): boolean {
  if (!val || val.trim() === "") return true;
  const lower = val.toLowerCase();
  return PLACEHOLDER_PATTERNS.some((p) => lower.includes(p));
}

function isLocalhostUrl(val?: string): boolean {
  if (!val) return false;
  return val.includes("localhost") || val.includes("127.0.0.1");
}

function tcpProbe(host: string, port: number, timeoutMs = 2000): Promise<number> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const socket = net.createConnection({ host, port });
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error(`TCP timeout to ${host}:${port} after ${timeoutMs}ms`));
    }, timeoutMs);

    socket.on("connect", () => {
      clearTimeout(timer);
      socket.end();
      resolve(Date.now() - start);
    });
    socket.on("error", (err) => {
      clearTimeout(timer);
      socket.destroy();
      reject(err);
    });
  });
}

function circuitToHealth(
  state: CircuitState,
  failureCount: number,
  configured: boolean
): NodeHealthStatus {
  if (!configured) return "NOT_CONFIGURED";
  if (state === "OPEN") return "DOWN";
  if (state === "HALF_OPEN" || failureCount > 0) return "DEGRADED";
  return "HEALTHY";
}

export async function GET() {
  const auth = await requireAuth([Role.SUPER_ADMIN]);
  if ("errorResponse" in auth) return auth.errorResponse;

  const checkedAt = new Date().toISOString();
  const memory = process.memoryUsage();
  const rssMb = Math.round(memory.rss / (1024 * 1024));
  const heapUsedMb = Math.round(memory.heapUsed / (1024 * 1024));
  const uptimeSec = Math.floor(process.uptime());

  // ─── 1. Dual-PostgreSQL (Primary Neon + Secondary Failover) probes ────────
  const [primaryProbe, secondaryProbe] = await Promise.all([
    probeDatabase("primary"),
    probeDatabase("secondary"),
  ]);
  const dbFailover = getDbFailoverStatus();

  let dbStatus: NodeHealthStatus = "HEALTHY";
  let dbLatencyMs = primaryProbe.latencyMs;
  let dbDetail = "";
  let dbRca: string | undefined;
  let dbRecovery: string | undefined;

  let secondaryDbStatus: NodeHealthStatus = secondaryProbe.configured
    ? secondaryProbe.healthy
      ? secondaryProbe.latencyMs > 600
        ? "DEGRADED"
        : "HEALTHY"
      : "DOWN"
    : "NOT_CONFIGURED";
  const secondaryDbLatencyMs = secondaryProbe.latencyMs;
  let secondaryDbDetail = !secondaryProbe.configured
    ? "No SECONDARY_DATABASE_URL configured"
    : secondaryProbe.healthy
      ? `${dbFailover.activeRole === "secondary" ? "ACTIVE FAILOVER" : "Hot Standby"} · ${secondaryProbe.latencyMs}ms`
      : secondaryProbe.error || "Standby unreachable";
  const secondaryDbRca =
    secondaryProbe.configured && !secondaryProbe.healthy
      ? "Secondary failover PostgreSQL is unreachable. Automatic failover is currently unavailable."
      : undefined;
  const secondaryDbRecovery =
    secondaryProbe.configured && !secondaryProbe.healthy
      ? "Verify SECONDARY_DATABASE_URL / POSTGRES_URL credentials and network connectivity."
      : undefined;

  let pendingOutbox = 0;
  let failedOutbox = 0;
  let failedEmails24h = 0;
  let failedPayments24h = 0;
  let activeSessions = 0;

  if (primaryProbe.healthy || secondaryProbe.healthy) {
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [pendingCount, failedOutboxCount, emailFail, payFail, sessionCount] =
      await Promise.all([
        prisma.outboxMessage.count({ where: { status: "PENDING" } }).catch(() => 0),
        prisma.outboxMessage.count({ where: { status: "FAILED" } }).catch(() => 0),
        prisma.emailLog.count({ where: { status: "FAILED", sentAt: { gte: since24h } } }).catch(() => 0),
        prisma.payment.count({ where: { status: "FAILED", createdAt: { gte: since24h } } }).catch(() => 0),
        prisma.userSession.count({ where: { expiresAt: { gt: new Date() } } }).catch(() => 0),
      ]);

    pendingOutbox = pendingCount;
    failedOutbox = failedOutboxCount;
    failedEmails24h = emailFail;
    failedPayments24h = payFail;
    activeSessions = sessionCount;
  }

  if (!primaryProbe.healthy) {
    dbStatus = "DOWN";
    dbDetail = primaryProbe.error || "Primary DB unreachable";
    dbRca = secondaryProbe.healthy
      ? "Primary PostgreSQL is unreachable — traffic automatically failed over to Secondary DB."
      : "Primary PostgreSQL is unreachable. DATABASE_URL may be invalid or Neon compute is off.";
    dbRecovery = "Verify DATABASE_URL and Neon project status at console.neon.tech.";
  } else if (dbLatencyMs > 500) {
    dbStatus = "DEGRADED";
    dbDetail = `Slow query (${dbLatencyMs}ms) · ${activeSessions} sessions`;
    dbRca = "Database latency exceeded 500ms — Neon compute may be cold-starting.";
    dbRecovery = "Consider upgrading Neon plan or pinning a compute instance.";
  } else {
    dbDetail = `${dbFailover.activeRole === "primary" ? "Active Primary" : "Recovered"} · ${dbLatencyMs}ms · ${activeSessions} sessions`;
  }

  // ─── 2. Redis (Upstash) — Real PING probe ──────────────────────────────────
  // ioredis is lazy-connected; we must call connect() ourselves before ping().
  const redis = getRedis();
  const redisUrl = process.env.REDIS_URL ?? "";
  const redisConfigured = Boolean(redisUrl) && !isPlaceholder(redisUrl);
  let redisStatus: NodeHealthStatus = "NOT_CONFIGURED";
  let redisLatencyMs: number | undefined;
  let redisDetail = "REDIS_URL not configured";
  let redisRca: string | undefined;
  let redisRecovery: string | undefined;

  if (redisConfigured && redis) {
    try {
      // Connect if not already connected (lazyConnect mode)
      if (redis.status === "wait" || redis.status === "close" || redis.status === "end") {
        await Promise.race([
          redis.connect().catch(() => {}),
          new Promise<void>((resolve) => setTimeout(resolve, 1500)),
        ]);
      }

      const rStart = Date.now();
      const pong = await Promise.race([
        redis.ping(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("Redis PING timed out after 3000ms")), 3000)
        ),
      ]);
      redisLatencyMs = Date.now() - rStart;
      if (pong !== "PONG") throw new Error(`Unexpected PING response: ${pong}`);

      if (redisLatencyMs > 300) {
        redisStatus = "DEGRADED";
        redisDetail = `Upstash Redis · ${redisLatencyMs}ms (slow) · status: ${redis.status}`;
        redisRca = "Redis latency > 300ms. Upstash cold-start or connection pooling issue.";
        redisRecovery = "Check Upstash console. Consider using Upstash Global for lower latency.";
      } else {
        redisStatus = "HEALTHY";
        redisDetail = `Upstash Redis · PONG ${redisLatencyMs}ms · status: ${redis.status}`;
      }
    } catch (err) {
      redisStatus = "DOWN";
      redisDetail = err instanceof Error ? err.message : `Disconnected (status: ${redis.status})`;
      redisRca = "Redis PING failed — cache, rate-limiting, and BullMQ queues are offline.";
      redisRecovery = "Verify REDIS_URL in .env and Upstash account status.";
    }
  } else if (!redisConfigured) {
    redisStatus = "NOT_CONFIGURED";
    redisDetail = "REDIS_URL not set or is placeholder";
    redisRca = "No Redis connection — running fully in-memory.";
    redisRecovery = "Set a valid REDIS_URL (e.g. Upstash) to enable shared caching and queues.";
  }

  // ─── 3. BullMQ / Outbox ────────────────────────────────────────────────────
  const queueConfigured = redisStatus === "HEALTHY" || redisStatus === "DEGRADED";
  let queueStatus: NodeHealthStatus;
  let queueDetail: string;
  let queueRca: string | undefined;
  let queueRecovery: string | undefined;
  let bullmqWaiting = 0;
  let bullmqActive = 0;
  let bullmqFailed = 0;

  if (!queueConfigured) {
    queueStatus = "DEGRADED";
    queueDetail = "In-memory fallback · Redis not available";
    queueRca = "BullMQ cannot persist jobs without Redis.";
    queueRecovery = "Connect a valid REDIS_URL for durable job execution.";
  } else {
    // Try to get real job counts from BullMQ queue
    try {
      if (rentReminderQueue) {
        const counts = await rentReminderQueue.getJobCounts("waiting", "active", "failed", "delayed");
        bullmqWaiting = counts.waiting ?? 0;
        bullmqActive = counts.active ?? 0;
        bullmqFailed = counts.failed ?? 0;
      }
    } catch {
      // Queue may not be reachable; fall back to DB outbox counts
    }

    const totalFailed = bullmqFailed + failedOutbox;
    if (totalFailed > 0) {
      queueStatus = "DEGRADED";
      queueDetail = `BullMQ: ${bullmqWaiting} waiting · ${bullmqActive} active · ${bullmqFailed} failed · DB outbox: ${failedOutbox} failed`;
      queueRca = `${totalFailed} job(s) failed — ${bullmqFailed} in BullMQ, ${failedOutbox} in DB outbox.`;
      queueRecovery = "Run 'Flush outbox queue' or inspect BullMQ/OutboxMessage failures.";
    } else {
      queueStatus = "HEALTHY";
      queueDetail = `BullMQ: ${bullmqWaiting} waiting · ${bullmqActive} active · DB outbox: ${pendingOutbox} pending`;
    }
  }

  // ─── 4. Razorpay / UPI Gateway — Real credential + reachability check ──────
  const razorpayKey = process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID ?? "";
  const razorpaySecret = process.env.RAZORPAY_KEY_SECRET ?? "";
  const razorpayReallyConfigured =
    Boolean(razorpayKey) && !isPlaceholder(razorpayKey) &&
    Boolean(razorpaySecret) && !isPlaceholder(razorpaySecret);

  const upiUrl = process.env.UPI_GATEWAY_URL ?? "";
  const upiKey = process.env.UPI_GATEWAY_API_KEY ?? "";
  const upiReallyConfigured =
    Boolean(upiUrl) && !isPlaceholder(upiUrl) && !isLocalhostUrl(upiUrl) &&
    Boolean(upiKey) && !isPlaceholder(upiKey);

  const paymentConfigured = razorpayReallyConfigured || upiReallyConfigured;
  const paymentStatus = circuitToHealth(
    paymentCircuitBreaker.state,
    paymentCircuitBreaker.failureCount,
    paymentConfigured
  );
  const paymentDetail = !paymentConfigured
    ? `Not configured · UPI gateway is localhost · ${failedPayments24h} failed (24h)`
    : `Circuit: ${paymentCircuitBreaker.state} · ${failedPayments24h} failed (24h)`;
  const paymentRca = !paymentConfigured
    ? "Razorpay keys are not set and UPI gateway is pointing to localhost:8000. No live payment gateway is active."
    : paymentCircuitBreaker.state === "OPEN"
      ? "Payment circuit breaker tripped OPEN after repeated gateway errors."
      : undefined;
  const paymentRecovery = !paymentConfigured
    ? "Add live Razorpay credentials to .env (NEXT_PUBLIC_RAZORPAY_KEY_ID + RAZORPAY_KEY_SECRET) or deploy UPI Gateway to a public URL."
    : paymentCircuitBreaker.state === "OPEN"
      ? "Verify Razorpay/UPI Gateway health; circuit auto-probes after 30s."
      : undefined;

  // ─── 5. Google Maps API — Real key check ───────────────────────────────────
  const mapsKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? "";
  const mapsConfigured = Boolean(mapsKey) && !isPlaceholder(mapsKey);
  const mapsStatus = circuitToHealth(
    mapsCircuitBreaker.state,
    mapsCircuitBreaker.failureCount,
    mapsConfigured
  );
  const mapsDetail = !mapsConfigured
    ? "API key is placeholder — not activated"
    : `Circuit: ${mapsCircuitBreaker.state} · Key active`;
  const mapsRca = !mapsConfigured
    ? "NEXT_PUBLIC_GOOGLE_MAPS_API_KEY is a placeholder value. Distance matrix and map features will not work."
    : mapsCircuitBreaker.state === "OPEN"
      ? "Google Maps circuit breaker is OPEN. Falling back to Haversine estimates."
      : undefined;
  const mapsRecovery = !mapsConfigured
    ? "Get a real API key from Google Cloud Console and set NEXT_PUBLIC_GOOGLE_MAPS_API_KEY in .env."
    : mapsCircuitBreaker.state === "OPEN"
      ? "Check Google Cloud billing/quota and API key restrictions."
      : undefined;

  // ─── 6. SMTP / Resend — Real credential + TCP probe ────────────────────────
  const smtpHost = process.env.SMTP_HOST ?? "";
  const smtpPort = Number(process.env.SMTP_PORT ?? 465);
  const smtpPass = process.env.SMTP_PASS ?? "";
  const smtpConfigured = Boolean(smtpHost) && !isPlaceholder(smtpPass) && !isPlaceholder(smtpHost);
  let mailerStatus: NodeHealthStatus;
  let mailerLatencyMs: number | undefined;
  let mailerDetail: string;
  let mailerRca: string | undefined;
  let mailerRecovery: string | undefined;

  if (mailerCircuitBreaker.state === "OPEN") {
    mailerStatus = "DOWN";
    mailerDetail = `Circuit OPEN · ${mailerCircuitBreaker.failureCount} failures`;
    mailerRca = "Email circuit breaker tripped OPEN.";
    mailerRecovery = "Check SMTP/Resend credentials and quota.";
  } else if (!smtpConfigured) {
    mailerStatus = "NOT_CONFIGURED";
    mailerDetail = "SMTP_PASS is placeholder — not configured";
    mailerRca = "SMTP_PASS in .env is a placeholder dummy key. Emails will not be delivered.";
    mailerRecovery = "Set a valid Resend API key (re_live_...) or real SMTP credentials.";
  } else {
    try {
      mailerLatencyMs = await tcpProbe(smtpHost, smtpPort, 2000);
      mailerStatus = failedEmails24h > 5 ? "DEGRADED" : "HEALTHY";
      mailerDetail = `${smtpHost} reachable · ${mailerLatencyMs}ms · ${failedEmails24h} failed (24h)`;
    } catch (err) {
      mailerStatus = "DOWN";
      mailerDetail = err instanceof Error ? err.message : "SMTP unreachable";
      mailerRca = `Cannot reach ${smtpHost}:${smtpPort} over TCP.`;
      mailerRecovery = "Check outbound port 465/587 firewall rules.";
    }
  }

  // ─── Assemble nodes ─────────────────────────────────────────────────────────
  // ─── 7. Amazon EC2 Media & Document Storage Probe ────────────────────────
  const ec2Configured = isEc2RemoteConfigured();
  let ec2Status: NodeHealthStatus = ec2Configured ? "HEALTHY" : "NOT_CONFIGURED";
  let ec2LatencyMs: number | undefined;
  let ec2Detail = "EC2_STORAGE_URL / EC2_STORAGE_TOKEN not configured (using local/DB fallback).";
  let ec2Rca: string | undefined;
  let ec2Recovery: string | undefined;
  let readyMediaCount = 0;

  try {
    readyMediaCount = await prisma.media.count({ where: { status: "READY", deletedAt: null } });
  } catch {
    readyMediaCount = 0;
  }

  if (ec2Configured) {
    const ec2Start = Date.now();
    try {
      const baseUrl = process.env.EC2_STORAGE_URL!.trim().replace(/\/$/, "");
      const res = await fetch(`${baseUrl}/health`, {
        signal: AbortSignal.timeout(3000),
        cache: "no-store",
      });
      ec2LatencyMs = Date.now() - ec2Start;
      if (!res.ok) {
        ec2Status = "DOWN";
        ec2Detail = `EC2 Media Server returned HTTP ${res.status}`;
        ec2Rca = "staysphere-media.service may be stopped or returning an error.";
        ec2Recovery = "SSH to EC2 and run `sudo systemctl restart staysphere-media`.";
      } else {
        ec2Status = ec2LatencyMs > 1200 ? "DEGRADED" : "HEALTHY";
        ec2Detail = `EC2 EBS storage active (${readyMediaCount} READY assets, ${ec2LatencyMs}ms)`;
      }
    } catch (err: any) {
      ec2LatencyMs = Date.now() - ec2Start;
      ec2Status = "DOWN";
      ec2Detail = `EC2 Media Server unreachable: ${err?.message || "timeout"}`;
      ec2Rca = "EC2 instance stopped, port 4000 blocked, or staysphere-media.service down.";
      ec2Recovery = "Check EC2 instance status and `sudo journalctl -u staysphere-media -n 30`.";
    }
  }

  const nodes: ServiceNodeHealth[] = [
    {
      id: "edge-ui",
      label: "Client & Edge UI",
      layer: "EDGE",
      status: "HEALTHY",
      configured: true,
      detail: `${activeSessions} active sessions · Guards ON`,
      metrics: { activeSessions, uptimeSec },
    },
    {
      id: "nextjs-api",
      label: "Next.js API & RBAC",
      layer: "CORE",
      status: heapUsedMb > 900 ? "DEGRADED" : "HEALTHY",
      configured: true,
      detail: `Heap ${heapUsedMb} MB · RSS ${rssMb} MB`,
      rcaHint: heapUsedMb > 900 ? "Node.js heap exceeded 900 MB." : undefined,
      recoveryAction: heapUsedMb > 900 ? "Inspect memory leaks or restart worker." : undefined,
      metrics: { heapUsedMb, rssMb, uptimeSec },
    },
    {
      id: "postgres",
      label: "Primary DB (Neon)",
      layer: "DATA",
      status: dbStatus,
      configured: true,
      latencyMs: dbLatencyMs,
      detail: dbDetail,
      rcaHint: dbRca,
      recoveryAction: dbRecovery,
      metrics: {
        role: dbFailover.activeRole === "primary" ? "ACTIVE" : "STANDBY",
        latencyMs: dbLatencyMs,
        activeSessions,
        failoverCount: dbFailover.failoverCount,
      },
    },
    {
      id: "postgres-secondary",
      label: "Failover DB (Prisma)",
      layer: "DATA",
      status: secondaryDbStatus,
      configured: secondaryProbe.configured,
      latencyMs: secondaryDbLatencyMs,
      detail: secondaryDbDetail,
      rcaHint: secondaryDbRca,
      recoveryAction: secondaryDbRecovery,
      metrics: {
        role: dbFailover.activeRole === "secondary" ? "ACTIVE" : "HOT_STANDBY",
        latencyMs: secondaryDbLatencyMs,
        failoverCount: dbFailover.failoverCount,
      },
    },
    {
      id: "redis",
      label: "Redis (Upstash)",
      layer: "DATA",
      status: redisStatus,
      configured: redisConfigured,
      latencyMs: redisLatencyMs,
      detail: redisDetail,
      rcaHint: redisRca,
      recoveryAction: redisRecovery,
      metrics: {
        state: redis?.status ?? "none",
        ...(typeof redisLatencyMs === "number" ? { latencyMs: redisLatencyMs } : {}),
      },
    },
    {
      id: "bullmq",
      label: "BullMQ / Outbox",
      layer: "DATA",
      status: queueStatus,
      configured: queueConfigured,
      detail: queueDetail,
      rcaHint: queueRca,
      recoveryAction: queueRecovery,
      metrics: {
        bullmqWaiting,
        bullmqActive,
        bullmqFailed,
        dbOutboxPending: pendingOutbox,
        dbOutboxFailed: failedOutbox,
      },
    },
    {
      id: "payments",
      label: "Razorpay / UPI",
      layer: "EXTERNAL",
      status: paymentStatus,
      configured: paymentConfigured,
      detail: paymentDetail,
      rcaHint: paymentRca,
      recoveryAction: paymentRecovery,
      metrics: {
        circuit: paymentCircuitBreaker.state,
        trips: paymentCircuitBreaker.failureCount,
        failed24h: failedPayments24h,
        razorpay: razorpayReallyConfigured ? "configured" : "not set",
        upiGateway: upiReallyConfigured ? "configured" : isLocalhostUrl(upiUrl) ? "localhost-only" : "not set",
      },
    },
    {
      id: "maps",
      label: "Google Maps API",
      layer: "EXTERNAL",
      status: mapsStatus,
      configured: mapsConfigured,
      detail: mapsDetail,
      rcaHint: mapsRca,
      recoveryAction: mapsRecovery,
      metrics: {
        circuit: mapsCircuitBreaker.state,
        failures: mapsCircuitBreaker.failureCount,
        keyConfigured: String(mapsConfigured),
      },
    },
    {
      id: "mailer",
      label: "SMTP / Resend",
      layer: "EXTERNAL",
      status: mailerStatus,
      configured: smtpConfigured,
      latencyMs: mailerLatencyMs,
      detail: mailerDetail,
      rcaHint: mailerRca,
      recoveryAction: mailerRecovery,
      metrics: {
        circuit: mailerCircuitBreaker.state,
        failed24h: failedEmails24h,
        ...(typeof mailerLatencyMs === "number" ? { latencyMs: mailerLatencyMs } : {}),
      },
    },
    {
      id: "ec2_media",
      label: "EC2 Media Storage",
      layer: "DATA",
      status: ec2Status,
      configured: ec2Configured,
      latencyMs: ec2LatencyMs,
      detail: ec2Detail,
      rcaHint: ec2Rca,
      recoveryAction: ec2Recovery,
      metrics: {
        readyMediaAssets: readyMediaCount,
        ...(typeof ec2LatencyMs === "number" ? { latencyMs: ec2LatencyMs } : {}),
      },
    },
  ];

  const hasDown = nodes.some((n) => n.status === "DOWN");
  const hasDegraded = nodes.some(
    (n) => n.status === "DEGRADED" || n.status === "NOT_CONFIGURED"
  );
  const overallStatus: NodeHealthStatus = hasDown
    ? "DOWN"
    : hasDegraded
      ? "DEGRADED"
      : "HEALTHY";

  return NextResponse.json({
    overallStatus,
    checkedAt,
    summary: {
      uptimeSec,
      heapUsedMb,
      rssMb,
      dbStatus,
      dbLatencyMs,
      secondaryDbStatus,
      secondaryDbLatencyMs,
      activeDbRole: dbFailover.activeRole,
      failoverCount: dbFailover.failoverCount,
      pendingOutbox,
      failedOutbox,
      bullmqWaiting,
      bullmqActive,
      bullmqFailed,
      paymentCircuit: paymentCircuitBreaker.state,
      paymentTrips: paymentCircuitBreaker.failureCount,
      activeSessions,
      failedPayments24h,
      failedEmails24h,
      redisConfigured,
      paymentConfigured,
      mapsConfigured,
      smtpConfigured,
    },
    nodes,
    incidents: nodes.filter((n) => n.status !== "HEALTHY"),
  });
}
