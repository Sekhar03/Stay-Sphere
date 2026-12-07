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

async function fetchOsrmRoute(
  originLat: number,
  originLng: number,
  destLat: number,
  destLng: number,
  mode: TravelMode
): Promise<RouteResult | null> {
  const profile =
    mode === "walking" ? "foot" : mode === "bicycling" ? "bike" : "driving";
  const url = `https://router.project-osrm.org/route/v1/${profile}/${originLng},${originLat};${destLng},${destLat}?overview=full&geometries=geojson`;

  const res = await fetch(url, {
    signal: AbortSignal.timeout(2500),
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

async function fetchGoogleRoute(
  originLat: number,
  originLng: number,
  destLat: number,
  destLng: number,
  mode: TravelMode,
  apiKey: string
): Promise<RouteResult | null> {
  const url = `https://maps.googleapis.com/maps/api/distancematrix/json?origins=${originLat},${originLng}&destinations=${destLat},${destLng}&mode=${mode}&key=${apiKey}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(3500) });
  if (!res.ok) return null;

  const data = await res.json();
  const element = data?.rows?.[0]?.elements?.[0];
  if (data?.status !== "OK" || element?.status !== "OK") return null;

  const meters = element.distance.value;
  const seconds = element.duration.value;
  const localGraph = findShortestRoadPath(originLat, originLng, destLat, destLng, mode, "astar");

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
  await setCached(cacheKey, finalResult, 600);
  return finalResult;
}
