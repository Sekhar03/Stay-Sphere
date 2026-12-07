import Redis from "ioredis";

interface MemoryEntry {
  value: string;
  expiresAt: number;
}

const MAX_MEMORY_ENTRIES = 300;
// JavaScript Map preserves insertion order, enabling O(1) LRU promotion via delete + set.
const memoryStore = new Map<string, MemoryEntry>();
// In-flight singleflight coalescing map to prevent cache stampedes on concurrent misses.
const inflightComputations = new Map<string, Promise<unknown>>();

let redisClient: Redis | null = null;
let redisAttempted = false;

function getRedis(): Redis | null {
  if (redisAttempted) return redisClient;
  redisAttempted = true;
  const url = process.env.REDIS_URL;
  if (!url) return null;

  try {
    redisClient = new Redis(url, {
      maxRetriesPerRequest: 1,
      enableReadyCheck: false,
      enableOfflineQueue: false,
      lazyConnect: true,
      retryStrategy: (times) => (times > 1 ? null : 250),
    });
    redisClient.on("error", () => {
      // Fall back silently to memory store
    });
  } catch {
    redisClient = null;
  }
  return redisClient;
}

function lruGet(key: string): string | null {
  const entry = memoryStore.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    memoryStore.delete(key);
    return null;
  }
  // Promote to most-recently-used position in O(1)
  memoryStore.delete(key);
  memoryStore.set(key, entry);
  return entry.value;
}

function lruSet(key: string, serialized: string, ttlSeconds: number): void {
  const now = Date.now();
  if (memoryStore.has(key)) {
    memoryStore.delete(key);
  }
  memoryStore.set(key, {
    value: serialized,
    expiresAt: now + ttlSeconds * 1000,
  });

  if (memoryStore.size > MAX_MEMORY_ENTRIES) {
    // Purge expired entries first, then evict the least-recently-used head
    for (const [k, v] of memoryStore.entries()) {
      if (now > v.expiresAt) memoryStore.delete(k);
      if (memoryStore.size <= MAX_MEMORY_ENTRIES) return;
    }
    while (memoryStore.size > MAX_MEMORY_ENTRIES) {
      const lruKey = memoryStore.keys().next().value;
      if (!lruKey) break;
      memoryStore.delete(lruKey);
    }
  }
}

/**
 * Retrieve a JSON-serialized value from Redis (if available) or the local O(1) LRU cache.
 */
export async function getCached<T>(key: string): Promise<T | null> {
  const redis = getRedis();
  if (redis && redis.status === "ready") {
    try {
      const raw = await redis.get(key);
      if (raw) {
        lruSet(key, raw, 30);
        return JSON.parse(raw) as T;
      }
    } catch {
      // Fall through to memory store
    }
  }

  const raw = lruGet(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/**
 * Store a JSON-serializable value in Redis (with TTL) and the local O(1) LRU cache.
 */
export async function setCached(key: string, value: unknown, ttlSeconds = 60): Promise<void> {
  const serialized = JSON.stringify(value);
  lruSet(key, serialized, ttlSeconds);

  const redis = getRedis();
  if (redis && redis.status === "ready") {
    try {
      await redis.set(key, serialized, "EX", ttlSeconds);
    } catch {
      // Ignore Redis write error
    }
  }
}

/**
 * Singleflight cache-aside helper: coalesces concurrent misses for the same key
 * so only one origin computation runs while all waiting callers share the promise.
 */
export async function getOrComputeCached<T>(
  key: string,
  ttlSeconds: number,
  compute: () => Promise<T>
): Promise<{ value: T; cacheHit: boolean }> {
  const cached = await getCached<T>(key);
  if (cached !== null) {
    return { value: cached, cacheHit: true };
  }

  const existing = inflightComputations.get(key) as Promise<T> | undefined;
  if (existing) {
    return { value: await existing, cacheHit: false };
  }

  const promise = (async () => {
    try {
      const computed = await compute();
      await setCached(key, computed, ttlSeconds);
      return computed;
    } finally {
      inflightComputations.delete(key);
    }
  })();

  inflightComputations.set(key, promise);
  return { value: await promise, cacheHit: false };
}

/**
 * Invalidate all cached keys matching a prefix using non-blocking Redis SCAN + UNLINK.
 */
export async function invalidateCachePrefix(prefix: string): Promise<void> {
  for (const key of Array.from(memoryStore.keys())) {
    if (key.startsWith(prefix)) {
      memoryStore.delete(key);
    }
  }

  const redis = getRedis();
  if (redis && redis.status === "ready") {
    try {
      let cursor = "0";
      do {
        const [nextCursor, keys] = await redis.scan(cursor, "MATCH", `${prefix}*`, "COUNT", 100);
        cursor = nextCursor;
        if (keys.length > 0) {
          if (typeof redis.unlink === "function") {
            await redis.unlink(...keys);
          } else {
            await redis.del(...keys);
          }
        }
      } while (cursor !== "0");
    } catch {
      // Ignore Redis scan/delete error
    }
  }
}

export { getRedis };
