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

/**
 * Estimate urban road distance (1.28x tortuosity factor) & travel time
 * matching src/lib/maps/googleMaps.ts fallback logic.
 */
export function estimateCommute(
  originLat: number,
  originLng: number,
  destLat: number,
  destLng: number
): { distanceKm: number; durationMinutes: number } {
  const dLat = (destLat - originLat) * (Math.PI / 180);
  const dLng = (destLng - originLng) * (Math.PI / 180);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(originLat * (Math.PI / 180)) *
      Math.cos(destLat * (Math.PI / 180)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const straightKm = 6371 * c;
  const distanceKm = parseFloat((straightKm * 1.28).toFixed(1));
  const durationMinutes = Math.max(2, Math.ceil((distanceKm / 26) * 60));
  return { distanceKm, durationMinutes };
}
