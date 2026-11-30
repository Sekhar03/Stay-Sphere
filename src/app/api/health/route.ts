export const dynamic = 'force-dynamic';
import { NextResponse } from "next/server";
import prisma from "@/lib/db/prisma";
import { getRedis } from "@/lib/cache/redisCache";
import { rentReminderQueue } from "@/lib/queue/rentQueue";

export async function GET() {
  try {
    // Database liveness + latency check (Section 2.10: Excludes 3rd parties so LB does not evict healthy instances)
    const dbStart = Date.now();
    await prisma.$queryRaw`SELECT 1`;
    const dbLatencyMs = Date.now() - dbStart;

    const redis = getRedis();
    const redisStatus = !process.env.REDIS_URL
      ? "DISABLED"
      : redis?.status === "ready"
      ? "CONNECTED"
      : "STANDBY";

    const memoryUsage = process.memoryUsage();

    return NextResponse.json({
      status: "HEALTHY",
      service: "StaySphere Platform",
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      database: "CONNECTED",
      dbLatencyMs,
      redis: redisStatus,
      rentQueue: rentReminderQueue ? "ENABLED" : "IN_MEMORY_FALLBACK",
      memory: {
        rssMb: Math.round(memoryUsage.rss / (1024 * 1024)),
        heapUsedMb: Math.round(memoryUsage.heapUsed / (1024 * 1024)),
      },
      version: "1.0.0",
    });
  } catch (error) {
    return NextResponse.json(
      {
        status: "DEGRADED",
        service: "StaySphere Platform",
        timestamp: new Date().toISOString(),
        database: "DISCONNECTED",
        error: error instanceof Error ? error.message : "Database probe failed",
      },
      { status: 503 }
    );
  }
}
