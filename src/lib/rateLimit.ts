import { NextRequest, NextResponse } from "next/server";
import { getRedis } from "@/lib/cache/redisCache";

interface SlidingWindowBucket {
  windowStartMs: number;
  prevCount: number;
  currCount: number;
  lastAccessMs: number;
}

const MAX_MEMORY_BUCKETS = 5000;
const memoryBuckets = new Map<string, SlidingWindowBucket>();

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetInSeconds: number;
}

/**
 * Atomic Redis Lua script implementing Sliding Window Counter:
 * Eliminates fixed-window boundary bursts and avoids non-atomic INCR+EXPIRE races.
 * Returns [allowed (1/0), remaining, resetInSeconds].
 */
const SLIDING_WINDOW_LUA = `
local prevKey = KEYS[1]
local currKey = KEYS[2]
local maxReqs = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local elapsedMs = tonumber(ARGV[3])

local prevCount = tonumber(redis.call("GET", prevKey) or "0")
local currCount = tonumber(redis.call("GET", currKey) or "0")
local weight = (windowMs - elapsedMs) / windowMs
if weight < 0 then weight = 0 end

local estimated = prevCount * weight + currCount
if estimated + 1 > maxReqs then
  local resetSec = math.max(1, math.ceil((windowMs - elapsedMs) / 1000))
  return { 0, 0, resetSec }
end

currCount = redis.call("INCR", currKey)
if currCount == 1 then
  redis.call("PEXPIRE", currKey, windowMs * 2 + 1000)
end

local remaining = math.max(0, math.floor(maxReqs - (prevCount * weight + currCount)))
local resetSec = math.max(1, math.ceil((windowMs - elapsedMs) / 1000))
return { 1, remaining, resetSec }
`;

function pruneMemoryBuckets(nowMs: number, maxWindowMs: number): void {
  if (memoryBuckets.size < MAX_MEMORY_BUCKETS) return;
  for (const [k, v] of memoryBuckets.entries()) {
    if (nowMs - v.lastAccessMs > maxWindowMs * 2) {
      memoryBuckets.delete(k);
    }
    if (memoryBuckets.size < MAX_MEMORY_BUCKETS * 0.8) return;
  }
  while (memoryBuckets.size >= MAX_MEMORY_BUCKETS) {
    const lruKey = memoryBuckets.keys().next().value;
    if (!lruKey) break;
    memoryBuckets.delete(lruKey);
  }
}

/**
 * Sliding-window counter rate limiter using atomic Redis Lua when connected,
 * or an O(1) LRU-bounded in-memory sliding-window counter fallback.
 */
export async function checkRateLimit(
  key: string,
  maxRequests: number,
  windowSeconds: number
): Promise<RateLimitResult> {
  const nowMs = Date.now();
  const windowMs = Math.max(1000, windowSeconds * 1000);
  const currentWindowStart = Math.floor(nowMs / windowMs) * windowMs;
  const elapsedMs = nowMs - currentWindowStart;

  const redis = getRedis();
  if (redis && redis.status === "ready") {
    try {
      const prevWinId = Math.floor(currentWindowStart / windowMs) - 1;
      const currWinId = prevWinId + 1;
      const res = (await redis.eval(
        SLIDING_WINDOW_LUA,
        2,
        `rl:sw:${key}:${prevWinId}`,
        `rl:sw:${key}:${currWinId}`,
        String(maxRequests),
        String(windowMs),
        String(elapsedMs)
      )) as [number, number, number];

      return {
        allowed: Number(res[0]) === 1,
        remaining: Number(res[1]),
        resetInSeconds: Number(res[2]),
      };
    } catch {
      // Fallback to in-memory sliding window
    }
  }

  let bucket = memoryBuckets.get(key);
  if (!bucket) {
    pruneMemoryBuckets(nowMs, windowMs);
    bucket = {
      windowStartMs: currentWindowStart,
      prevCount: 0,
      currCount: 0,
      lastAccessMs: nowMs,
    };
  } else {
    // Advance window counters cleanly without losing immediate prior window count
    if (currentWindowStart === bucket.windowStartMs + windowMs) {
      bucket.prevCount = bucket.currCount;
      bucket.currCount = 0;
      bucket.windowStartMs = currentWindowStart;
    } else if (currentWindowStart > bucket.windowStartMs + windowMs) {
      bucket.prevCount = 0;
      bucket.currCount = 0;
      bucket.windowStartMs = currentWindowStart;
    }
    // Promote in LRU Map
    memoryBuckets.delete(key);
  }

  bucket.lastAccessMs = nowMs;
  const prevWeight = Math.max(0, (windowMs - elapsedMs) / windowMs);
  const estimated = bucket.prevCount * prevWeight + bucket.currCount;
  const resetInSeconds = Math.max(1, Math.ceil((windowMs - elapsedMs) / 1000));

  if (estimated + 1 > maxRequests) {
    memoryBuckets.set(key, bucket);
    return {
      allowed: false,
      remaining: 0,
      resetInSeconds,
    };
  }

  bucket.currCount += 1;
  memoryBuckets.set(key, bucket);

  const remaining = Math.max(0, Math.floor(maxRequests - (bucket.prevCount * prevWeight + bucket.currCount)));
  return {
    allowed: true,
    remaining,
    resetInSeconds,
  };
}

/**
 * Extract client IP from trusted proxy headers and apply rate limiting.
 * Returns null if allowed, or a 429 NextResponse if limit exceeded.
 */
export async function enforceRateLimit(
  req: NextRequest,
  scope: string,
  maxRequests = 20,
  windowSeconds = 60
): Promise<NextResponse | null> {
  const vercelIp = req.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
  const realIp = req.headers.get("x-real-ip")?.trim();
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = vercelIp || realIp || forwarded || "unknown";
  const result = await checkRateLimit(`${scope}:${ip}`, maxRequests, windowSeconds);

  if (!result.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please wait a moment and try again." },
      {
        status: 429,
        headers: {
          "Retry-After": String(result.resetInSeconds),
          "X-RateLimit-Remaining": "0",
        },
      }
    );
  }

  return null;
}
