import { mapsCircuitBreaker } from "@/lib/circuitBreaker";
import { getCached, setCached } from "@/lib/cache/redisCache";
import { encodeGeohash } from "@/lib/maps/spatial";
import {
  BinaryMinHeap,
  findShortestRoadPath,
  geodesicFallbackRoute,
  type RouteResult,
  type RouteSource,
  type RoutingAlgorithm,
  type TravelMode,
} from "@/lib/maps/graphRouter";

export {
  BinaryMinHeap,
  findShortestRoadPath,
  geodesicFallbackRoute,
  type RouteResult,
  type RouteSource,
  type RoutingAlgorithm,
  type TravelMode,
};

async function fetchOsrmFromBase(
  baseUrl: string,
  originLat: number,
  originLng: number,
  destLat: number,
  destLng: number,
  mode: TravelMode
): Promise<RouteResult | null> {
  const url = `${baseUrl}/${originLng},${originLat};${destLng},${destLat}?overview=full&geometries=geojson`;

  const res = await fetch(url, {
    signal: AbortSignal.timeout(5000),
    headers: { Accept: "application/json" },
  });
  if (!res.ok) return null;

  const data = await res.json();
  const route = data?.routes?.[0];
  if (data?.code !== "Ok" || !route) return null;

  const meters = Number(route.distance ?? 0);
  const seconds = Number(route.duration ?? 0);
  const coords: [number, number][] = Array.isArray(route.geometry?.coordinates)
    ? route.geometry.coordinates.map(([lng, lat]: [number, number]) => [lat, lng])
    : [
        [originLat, originLng],
        [destLat, destLng],
      ];

  const distanceKm = parseFloat((meters / 1000).toFixed(1));
  const durationMinutes =
    mode === "walking"
      ? Math.max(1, Math.ceil((distanceKm / 4.5) * 60))
      : Math.max(1, Math.ceil(seconds / 60));

  return {
    distanceKm,
    durationMinutes,
    distanceText: `${distanceKm} km`,
    durationText: `${durationMinutes} mins`,
    source: "OSRM_ROAD_GRAPH",
    algorithm: "OSRM Contraction Hierarchies / MLD",
    polyline: coords,
  };
}

async function fetchOsrmRoute(
  originLat: number,
  originLng: number,
  destLat: number,
  destLng: number,
  mode: TravelMode
): Promise<RouteResult | null> {
  const profile =
    mode === "walking" ? "foot" : mode === "bicycling" ? "bike" : "driving";
  const osmDeProfile =
    mode === "walking" ? "foot" : mode === "bicycling" ? "bike" : "car";

  const endpoints = [
    `https://router.project-osrm.org/route/v1/${profile}`,
    `https://routing.openstreetmap.de/routed-${osmDeProfile}/route/v1/driving`,
  ];

  for (const base of endpoints) {
    try {
      const route = await fetchOsrmFromBase(
        base,
        originLat,
        originLng,
        destLat,
        destLng,
        mode
      );
      if (route && route.polyline.length >= 2) return route;
    } catch {
      // try next OSRM endpoint
    }
  }
  return null;
}

async function fetchGoogleRoute(
  originLat: number,
  originLng: number,
  destLat: number,
  destLng: number,
  mode: TravelMode,
  apiKey: string
): Promise<RouteResult | null> {
  const url = `https://maps.googleapis.com/maps/api/distancematrix/json?origins=${originLat},${originLng}&destinations=${destLat},${destLng}&mode=${mode}&key=${apiKey}`;
  const [res, osrmRoadGeometry] = await Promise.all([
    fetch(url, { signal: AbortSignal.timeout(3500) }),
    fetchOsrmRoute(originLat, originLng, destLat, destLng, mode).catch(() => null),
  ]);
  if (!res.ok) return null;

  const data = await res.json();
  const element = data?.rows?.[0]?.elements?.[0];
  if (data?.status !== "OK" || element?.status !== "OK") return null;

  const meters = element.distance.value;
  const seconds = element.duration.value;
  const localGraph =
    osrmRoadGeometry ??
    findShortestRoadPath(originLat, originLng, destLat, destLng, mode, "astar");

  return {
    distanceKm: parseFloat((meters / 1000).toFixed(1)),
    durationMinutes: Math.max(1, Math.ceil(seconds / 60)),
    distanceText: element.distance.text,
    durationText: element.duration.text,
    source: "GOOGLE_MAPS_API",
    algorithm: "Google Maps Distance Matrix",
    polyline: localGraph?.polyline ?? [
      [originLat, originLng],
      [destLat, destLng],
    ],
  };
}

/**
 * Tiered optimal map route solver (server-side):
 * 1. Geohash-quantized cache (~150m grid, 10 min TTL)
 * 2. Google Maps API (when key configured, protected by circuit breaker)
 * 3. OSRM real OpenStreetMap road network (Contraction Hierarchies / MLD, protected by circuit breaker)
 * 4. Built-in A* road-graph shortest path (with admissible Haversine heuristic)
 * 5. Geodesic Haversine fallback
 */
export async function solveOptimalRoute(
  originLat: number,
  originLng: number,
  destLat: number,
  destLng: number,
  mode: TravelMode = "driving",
  options?: { skipExternalNetwork?: boolean }
): Promise<RouteResult> {
  const cacheKey = `route:${mode}:${encodeGeohash(originLat, originLng, 7)}:${encodeGeohash(
    destLat,
    destLng,
    7
  )}`;

  const cached = await getCached<RouteResult>(cacheKey);
  if (cached) return cached;

  const apiKey =
    process.env.GOOGLE_MAPS_API_KEY || process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
  const hasRealGoogleKey = Boolean(apiKey && !apiKey.includes("ReplaceWithYours"));

  const localFallback = () =>
    findShortestRoadPath(originLat, originLng, destLat, destLng, mode, "astar") ??
    geodesicFallbackRoute(originLat, originLng, destLat, destLng, mode);

  if (options?.skipExternalNetwork || process.env.NODE_ENV === "test") {
    const res = localFallback();
    await setCached(cacheKey, res, 600);
    return res;
  }

  let result: RouteResult | null = null;

  if (hasRealGoogleKey && apiKey) {
    result = await mapsCircuitBreaker.execute(
      async () => {
        const googleRes = await fetchGoogleRoute(
          originLat,
          originLng,
          destLat,
          destLng,
          mode,
          apiKey
        );
        if (!googleRes) throw new Error("Google Maps Distance Matrix returned non-OK status");
        return googleRes;
      },
      async () => null
    );
  }

  if (!result) {
    result = await mapsCircuitBreaker.execute(
      async () => {
        const osrmRes = await fetchOsrmRoute(originLat, originLng, destLat, destLng, mode);
        if (!osrmRes) throw new Error("OSRM returned no route");
        return osrmRes;
      },
      async () => null
    );
  }

  const finalResult = result ?? localFallback();
  // Only cache real street-level routes for 10 min; short TTL for fallbacks so transient OSRM errors self-heal
  const ttlSeconds = result ? 600 : 15;
  await setCached(cacheKey, finalResult, ttlSeconds);
  return finalResult;
}
