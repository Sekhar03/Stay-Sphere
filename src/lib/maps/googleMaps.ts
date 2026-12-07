import {
  solveOptimalRoute,
  type RouteResult,
  type TravelMode,
} from "@/lib/maps/routing";

export type DistanceCalculationResult = RouteResult;

/**
 * Calculates road route distance, travel duration, and street polyline between two coordinates
 * using Google Maps API -> OSRM Road Graph -> A* Road-Graph Shortest Path -> Haversine fallback.
 */
export async function calculateRouteDistance(
  originLat: number,
  originLng: number,
  destLat: number,
  destLng: number,
  mode: TravelMode = "driving"
): Promise<DistanceCalculationResult> {
  return solveOptimalRoute(originLat, originLng, destLat, destLng, mode);
}
