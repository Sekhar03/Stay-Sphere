export const dynamic = 'force-dynamic';
import { NextResponse } from "next/server";
import { getDbFailoverStatus, probeDatabase } from "@/lib/db/prisma";
import { isEc2RemoteConfigured } from "@/lib/media/storage";
import { getRedis } from "@/lib/cache/redisCache";
import { rentReminderQueue } from "@/lib/queue/rentQueue";

async function probeEc2Storage(): Promise<{
  configured: boolean;
  healthy: boolean;
  latencyMs: number | null;
}> {
  if (!isEc2RemoteConfigured()) {
    return { configured: false, healthy: true, latencyMs: null };
  }
  const baseUrl = process.env.EC2_STORAGE_URL!.trim().replace(/\/$/, "");
  const start = Date.now();
  try {
    const res = await fetch(`${baseUrl}/health`, {
      signal: AbortSignal.timeout(3000),
      cache: "no-store",
    });
    return {
      configured: true,
      healthy: res.ok,
      latencyMs: Date.now() - start,
    };
  } catch {
    return {
      configured: true,
      healthy: false,
      latencyMs: Date.now() - start,
    };
  }
}

export async function GET() {
  const isProd = process.env.NODE_ENV === "production";
  try {
    const [primaryProbe, secondaryProbe, ec2Probe] = await Promise.all([
      probeDatabase("primary"),
      probeDatabase("secondary"),
      probeEc2Storage(),
    ]);
    const failover = getDbFailoverStatus();
    const anyDbHealthy = primaryProbe.healthy || secondaryProbe.healthy;
    const activeLatencyMs =
      failover.activeRole === "secondary" && secondaryProbe.healthy
        ? secondaryProbe.latencyMs
        : primaryProbe.healthy
        ? primaryProbe.latencyMs
        : secondaryProbe.latencyMs;

    const sanitizeProbe = (p: typeof primaryProbe) => ({
      configured: p.configured,
      healthy: p.healthy,
      latencyMs: p.latencyMs,
      ...(isProd ? {} : { host: p.host, error: p.error }),
    });

    if (!anyDbHealthy) {
      return NextResponse.json(
        {
          status: "DEGRADED",
          service: "StaySphere Platform",
          timestamp: new Date().toISOString(),
          database: "DISCONNECTED",
          databases: {
            primary: sanitizeProbe(primaryProbe),
            secondary: sanitizeProbe(secondaryProbe),
          },
          failover: {
            activeRole: failover.activeRole,
            failoverCount: failover.failoverCount,
          },
          ...(isProd
            ? {}
            : { error: primaryProbe.error || secondaryProbe.error || "All database nodes unreachable" }),
        },
        { status: 503 }
      );
    }

    const redis = getRedis();
    const redisStatus = !process.env.REDIS_URL
      ? "DISABLED"
      : redis?.status === "ready"
      ? "CONNECTED"
      : "STANDBY";

    const memoryUsage = process.memoryUsage();

    return NextResponse.json({
      status: primaryProbe.healthy ? "HEALTHY" : "DEGRADED_FAILOVER",
      service: "StaySphere Platform",
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      authConfigured: Boolean(
        process.env.JWT_SECRET || process.env.COOKIE_SECRET || process.env.NEXTAUTH_SECRET
      ),
      database: "CONNECTED",
      activeDb: failover.activeRole,
      dbLatencyMs: activeLatencyMs,
      databases: {
        primary: sanitizeProbe(primaryProbe),
        secondary: sanitizeProbe(secondaryProbe),
      },
      failover: {
        activeRole: failover.activeRole,
        failoverCount: failover.failoverCount,
        failedOverAt: failover.failedOverAt,
      },
      redis: redisStatus,
      ec2Storage: ec2Probe,
      rentQueue: rentReminderQueue ? "ENABLED" : "IN_MEMORY_FALLBACK",
      ...(isProd
        ? {}
        : {
            memory: {
              rssMb: Math.round(memoryUsage.rss / (1024 * 1024)),
              heapUsedMb: Math.round(memoryUsage.heapUsed / (1024 * 1024)),
            },
          }),
      version: "1.0.0",
    });
  } catch (error) {
    return NextResponse.json(
      {
        status: "DEGRADED",
        service: "StaySphere Platform",
        timestamp: new Date().toISOString(),
        database: "DISCONNECTED",
        ...(isProd ? {} : { error: error instanceof Error ? error.message : "Database probe failed" }),
      },
      { status: 503 }
    );
  }
}
