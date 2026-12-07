import {
  findShortestRoadPath,
  geodesicFallbackRoute,
} from "@/lib/maps/graphRouter";
import { SpatialKDTree } from "@/lib/maps/spatial";

export interface LandmarkOption {
  id: string;
  label: string;
  city: string;
  lat: number;
  lng: number;
}

export const POPULAR_LANDMARKS: LandmarkOption[] = [
  { id: "manyata", label: "Manyata Tech Park, Bangalore", city: "Bangalore", lat: 13.0458, lng: 77.6203 },
  { id: "koramangala", label: "Koramangala 4th Block, Bangalore", city: "Bangalore", lat: 12.9352, lng: 77.6245 },
  { id: "ecity", label: "Electronic City Phase 1, Bangalore", city: "Bangalore", lat: 12.8452, lng: 77.6602 },
  { id: "whitefield", label: "ITPL / Whitefield, Bangalore", city: "Bangalore", lat: 12.985, lng: 77.736 },
  { id: "kiit", label: "KIIT University, Bhubaneswar", city: "Bhubaneswar", lat: 20.3547, lng: 85.8189 },
  { id: "patia", label: "Infocity / Patia, Bhubaneswar", city: "Bhubaneswar", lat: 20.3489, lng: 85.8065 },
  { id: "hitech", label: "HITEC City / Madhapur, Hyderabad", city: "Hyderabad", lat: 17.4435, lng: 78.3772 },
  { id: "hinjewadi", label: "Hinjewadi Phase 1, Pune", city: "Pune", lat: 18.5913, lng: 73.7389 },
];

const LANDMARK_KD_TREE = new SpatialKDTree<LandmarkOption>(
  POPULAR_LANDMARKS.map((l) => ({ lat: l.lat, lng: l.lng, data: l }))
);

/**
 * O(log N) KD-Tree nearest landmark lookup.
 */
export function findNearestLandmark(
  lat: number,
  lng: number
): { landmark: LandmarkOption; distanceKm: number } | null {
  const nearest = LANDMARK_KD_TREE.findNearest(lat, lng);
  return nearest ? { landmark: nearest.item, distanceKm: nearest.distanceKm } : null;
}

/**
 * Synchronous road-network commute estimator using A* (with admissible Haversine heuristic)
 * over the urban road graph, falling back to geodesic 1.28x estimate outside graph coverage.
 */
export function estimateCommute(
  originLat: number,
  originLng: number,
  destLat: number,
  destLng: number
): { distanceKm: number; durationMinutes: number; polyline?: [number, number][] } {
  const graphRoute = findShortestRoadPath(
    originLat,
    originLng,
    destLat,
    destLng,
    "driving",
    "astar"
  );
  if (graphRoute) {
    return {
      distanceKm: graphRoute.distanceKm,
      durationMinutes: graphRoute.durationMinutes,
      polyline: graphRoute.polyline,
    };
  }

  const fallback = geodesicFallbackRoute(originLat, originLng, destLat, destLng, "driving");
  return {
    distanceKm: fallback.distanceKm,
    durationMinutes: fallback.durationMinutes,
    polyline: fallback.polyline,
  };
}
