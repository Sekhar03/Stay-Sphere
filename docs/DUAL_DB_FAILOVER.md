# StaySphere — Dual-Database Failover Architecture

## Overview

StaySphere uses **two independent PostgreSQL databases** with **automatic in-process failover** — no external load balancer required. All Prisma calls go through a transparent proxy that retries on the secondary if the primary is unavailable.

```
┌─────────────────────────────────────────────────────────────────┐
│                        NEXT.JS API LAYER                         │
│                                                                   │
│   import prisma from "@/lib/db/prisma"   ◄── single import      │
│               │                                                   │
│       ┌───────▼────────┐                                         │
│       │  Failover Proxy │  (Proxy wraps all Prisma model calls)  │
│       └───────┬────────┘                                         │
│       Try primary first                                           │
│               │                                                   │
│    ┌──────────┼──────────────────────────────┐                   │
│    │          │                              │                   │
│    ▼          ▼  on connectivity error       ▼                   │
│ Primary DB  ─────────────────────────►  Secondary DB             │
│  (Neon)                                  (Prisma PG)            │
│  ep-weathered-wind…                      pooled.db.prisma.io    │
└─────────────────────────────────────────────────────────────────┘
```

## Database Configuration

| Role | Provider | Host | Environment Variable |
|------|----------|------|---------------------|
| **Primary** | Neon PostgreSQL | `ep-weathered-wind-bdfoqi9x-pooler.c-8.us-east-2.aws.neon.tech` | `DATABASE_URL` |
| **Failover** | Prisma Postgres | `pooled.db.prisma.io` | `SECONDARY_DATABASE_URL` |

> **Data parity:** Both databases are seeded with identical data (5 properties, amenities, platform settings, admin/owner accounts). The primary is the source of truth for writes; the failover is **hot standby** (read + write capable if primary is down).

## Failover Logic (`src/lib/db/prisma.ts`)

### How it works

1. Every Prisma model call is intercepted by a `Proxy` wrapping the primary `PrismaClient`.
2. The proxy calls `executeWithFailover(runner)`:
   - **Normal:** Runs `runner(primaryClient)` → returns result.
   - **Connectivity error detected** (Prisma error codes `P1000`/`P1001`/`P1002`/`P1008`/`P1017`/`P2024`, or `ECONNREFUSED` / `ETIMEDOUT` / similar) → logs a warning, switches `activeRole` to `secondary`, retries `runner(secondaryClient)`.
   - **Logic errors** (validation, not-found, constraint violations) are **not** retried — they propagate immediately.
3. After failover, all subsequent requests go directly to secondary (no double-attempt overhead) until the **30-second recovery cooldown** expires.
4. After 30 seconds the proxy tries primary again automatically — if it succeeds, it logs a recovery notice and resets `activeRole` back to `primary`.

### Failover state

```ts
{
  activeRole: "primary" | "secondary",
  failedOverAt: number | null,       // epoch ms of last failover
  lastError: string | null,          // first 240 chars of error
  failoverCount: number,             // total lifetime failovers
  lastProbeAt: number | null,
}
```

State survives hot reloads in development via `globalThis` globals; fresh on each production cold-start.

### Error classification

```
Connectivity errors (trigger failover):   Logic errors (do NOT trigger failover):
  P1000  Auth failed                        P2002  Unique constraint
  P1001  Can't reach server                 P2003  Foreign key
  P1002  Timed out                          P2025  Record not found
  P1008  Operation timed out                P2016  Query interpretation
  P1017  Server closed connection           Any application-level error
  P2024  Connection pool timeout
  ECONNREFUSED / ENOTFOUND / ETIMEDOUT
  "can't reach database server"
  "control plane request failed"
```

## Health Monitoring

### `/api/health` (public, used by load balancers)

Returns dual-probe results:

```json
{
  "status": "HEALTHY | DEGRADED_FAILOVER | DEGRADED",
  "activeDb": "primary | secondary",
  "databases": {
    "primary":   { "healthy": true,  "latencyMs": 42,  "host": "ep-weathered-wind…" },
    "secondary": { "healthy": true,  "latencyMs": 110, "host": "pooled.db.prisma.io" }
  },
  "failover": {
    "activeRole": "primary",
    "failoverCount": 0,
    "failedOverAt": null
  }
}
```

### `/api/admin/system-health` (admin only)

The Live System Diagram now shows two DB nodes:

| Node | Label | Shows |
|------|-------|-------|
| `postgres` | **Primary DB (Neon)** | Active / Standby, latency, failover count |
| `postgres-secondary` | **Failover DB (Prisma)** | Hot Standby / ACTIVE FAILOVER, latency |

## Vercel Environment Variables Required

Set these in your Vercel project → Settings → Environment Variables:

```
DATABASE_URL          = postgres://...@ep-weathered-wind...neon.tech/neondb?sslmode=require
DIRECT_URL            = postgres://...@ep-weathered-wind...neon.tech/neondb?sslmode=require (non-pooled)
SECONDARY_DATABASE_URL = postgres://832d...@pooled.db.prisma.io:5432/postgres?sslmode=require
```

> **Never commit credentials to git.** `.env` is in `.gitignore`. Add variables directly in the Vercel dashboard.

## Recovery Runbook

| Scenario | Automatic? | Manual step |
|----------|-----------|-------------|
| Primary cold-start (Neon free tier) | ✅ Failover in <1s, recovers in 30s | None |
| Primary maintenance window | ✅ Auto-failover | None |
| Primary corrupted / data loss | ❌ | Restore Neon point-in-time backup, update `DATABASE_URL` |
| Secondary unreachable | ✅ Stays on primary | Verify `SECONDARY_DATABASE_URL` in Vercel dashboard |
| Both DBs down | ❌ | 503 returned; restore one DB, cold-restart Vercel deployment |
