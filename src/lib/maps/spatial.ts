/**
 * Spatial indexing utilities:
 * - Geohash cell quantization for O(1) route/proximity cache keys
 * - 2D KD-Tree for O(log N) nearest-neighbor / K-nearest spatial queries
 */

export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLng = (lng2 - lng1) * toRad;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * toRad) *
      Math.cos(lat2 * toRad) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return 6371 * c;
}

const GEOHASH_BASE32 = "0123456789bcdefghjkmnpqrstuvwxyz";

/**
 * Quantizes (lat, lng) into a Base32 Geohash cell (~150m x 150m at precision 7).
 */
export function encodeGeohash(lat: number, lng: number, precision = 7): string {
  let latMin = -90;
  let latMax = 90;
  let lngMin = -180;
  let lngMax = 180;
  let isLng = true;
  let bit = 0;
  let ch = 0;
  let hash = "";

  while (hash.length < precision) {
    if (isLng) {
      const mid = (lngMin + lngMax) / 2;
      if (lng >= mid) {
        ch |= 1 << (4 - bit);
        lngMin = mid;
      } else {
        lngMax = mid;
      }
    } else {
      const mid = (latMin + latMax) / 2;
      if (lat >= mid) {
        ch |= 1 << (4 - bit);
        latMin = mid;
      } else {
        latMax = mid;
      }
    }
    isLng = !isLng;
    if (bit < 4) {
      bit++;
    } else {
      hash += GEOHASH_BASE32[ch];
      bit = 0;
      ch = 0;
    }
  }
  return hash;
}

export interface SpatialPoint<T> {
  lat: number;
  lng: number;
  data: T;
}

interface KDNode<T> {
  point: SpatialPoint<T>;
  axis: 0 | 1; // 0 = lat, 1 = lng
  left: KDNode<T> | null;
  right: KDNode<T> | null;
}

/**
 * Balanced 2D KD-Tree built in O(N log N) for O(log N) expected nearest-neighbor search.
 */
export class SpatialKDTree<T> {
  private readonly root: KDNode<T> | null;

  constructor(points: SpatialPoint<T>[]) {
    this.root = this.build([...points], 0);
  }

  private build(pts: SpatialPoint<T>[], depth: number): KDNode<T> | null {
    if (pts.length === 0) return null;
    const axis: 0 | 1 = depth % 2 === 0 ? 0 : 1;
    pts.sort((a, b) => (axis === 0 ? a.lat - b.lat : a.lng - b.lng));
    const mid = Math.floor(pts.length / 2);
    return {
      point: pts[mid],
      axis,
      left: this.build(pts.slice(0, mid), depth + 1),
      right: this.build(pts.slice(mid + 1), depth + 1),
    };
  }

  public findNearest(lat: number, lng: number): { item: T; distanceKm: number } | null {
    const res = this.findKNearest(lat, lng, 1);
    return res[0] ?? null;
  }

  public findKNearest(
    lat: number,
    lng: number,
    k: number
  ): { item: T; distanceKm: number }[] {
    if (!this.root || k <= 0) return [];
    const best: { point: SpatialPoint<T>; distanceKm: number }[] = [];

    const insertCandidate = (point: SpatialPoint<T>, distanceKm: number) => {
      best.push({ point, distanceKm });
      best.sort((a, b) => a.distanceKm - b.distanceKm);
      if (best.length > k) best.pop();
    };

    const search = (node: KDNode<T> | null) => {
      if (!node) return;
      const dist = haversineKm(lat, lng, node.point.lat, node.point.lng);
      insertCandidate(node.point, dist);

      const diffCoord = node.axis === 0 ? lat - node.point.lat : lng - node.point.lng;
      const primary = diffCoord < 0 ? node.left : node.right;
      const secondary = diffCoord < 0 ? node.right : node.left;

      search(primary);

      // Exact geodesic lower bound along the split axis (at equator/latitude)
      const splitPlaneDistKm =
        node.axis === 0
          ? Math.abs(diffCoord) * 111.32
          : Math.abs(diffCoord) * 111.32 * Math.cos((lat * Math.PI) / 180);

      const worstBest = best.length < k ? Infinity : best[best.length - 1].distanceKm;
      if (splitPlaneDistKm <= worstBest) {
        search(secondary);
      }
    };

    search(this.root);
    return best.map((b) => ({ item: b.point.data, distanceKm: b.distanceKm }));
  }
}
