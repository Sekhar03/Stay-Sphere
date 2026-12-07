import { haversineKm } from "@/lib/maps/spatial";

export type TravelMode = "driving" | "walking" | "transit" | "bicycling";
export type RoutingAlgorithm = "astar" | "dijkstra";
export type RouteSource =
  | "GOOGLE_MAPS_API"
  | "OSRM_ROAD_GRAPH"
  | "ASTAR_ROAD_GRAPH"
  | "ROUTING_FALLBACK";

export interface RouteResult {
  distanceKm: number;
  durationMinutes: number;
  distanceText: string;
  durationText: string;
  source: RouteSource;
  algorithm: string;
  polyline: [number, number][];
  visitedNodes?: number;
}

/**
 * Binary Min-Heap priority queue for O((V + E) log V) A* and Dijkstra shortest-path search.
 */
export class BinaryMinHeap<T> {
  private heap: { item: T; priority: number }[] = [];

  public get size(): number {
    return this.heap.length;
  }

  public push(item: T, priority: number): void {
    this.heap.push({ item, priority });
    this.bubbleUp(this.heap.length - 1);
  }

  public pop(): T | undefined {
    if (this.heap.length === 0) return undefined;
    const top = this.heap[0].item;
    const last = this.heap.pop()!;
    if (this.heap.length > 0) {
      this.heap[0] = last;
      this.sinkDown(0);
    }
    return top;
  }

  private bubbleUp(idx: number): void {
    const entry = this.heap[idx];
    while (idx > 0) {
      const parentIdx = (idx - 1) >> 1;
      const parent = this.heap[parentIdx];
      if (entry.priority >= parent.priority) break;
      this.heap[idx] = parent;
      idx = parentIdx;
    }
    this.heap[idx] = entry;
  }

  private sinkDown(idx: number): void {
    const length = this.heap.length;
    const entry = this.heap[idx];
    while (true) {
      const leftIdx = (idx << 1) + 1;
      const rightIdx = leftIdx + 1;
      let smallestIdx = idx;

      if (leftIdx < length && this.heap[leftIdx].priority < this.heap[smallestIdx].priority) {
        smallestIdx = leftIdx;
      }
      if (rightIdx < length && this.heap[rightIdx].priority < this.heap[smallestIdx].priority) {
        smallestIdx = rightIdx;
      }
      if (smallestIdx === idx) break;
      this.heap[idx] = this.heap[smallestIdx];
      idx = smallestIdx;
    }
    this.heap[idx] = entry;
  }
}

interface RoadNode {
  id: string;
  lat: number;
  lng: number;
}

interface RoadEdgeSpec {
  from: string;
  to: string;
  speedKmh: number;
  curveFactor?: number;
}

const ROAD_NODES: RoadNode[] = [
  // Bhubaneswar Arterial Road Network
  { id: "infocity", lat: 20.3489, lng: 85.8065 },
  { id: "kiit_sq", lat: 20.3547, lng: 85.8189 },
  { id: "patia_sq", lat: 20.3536, lng: 85.8256 },
  { id: "raghunathpur", lat: 20.3652, lng: 85.829 },
  { id: "patia_stn", lat: 20.351, lng: 85.833 },
  { id: "sailashree", lat: 20.335, lng: 85.814 },
  { id: "damana_sq", lat: 20.3338, lng: 85.8214 },
  { id: "cspur_sq", lat: 20.3242, lng: 85.8164 },
  { id: "kalinga_hosp", lat: 20.3204, lng: 85.8126 },
  { id: "nalco_sq", lat: 20.3135, lng: 85.8219 },
  { id: "jayadev_vihar", lat: 20.2981, lng: 85.8239 },
  { id: "acharya_vihar", lat: 20.2965, lng: 85.8342 },
  { id: "vani_vihar", lat: 20.2943, lng: 85.8442 },
  { id: "saheed_nagar", lat: 20.2882, lng: 85.8458 },
  { id: "rasulgarh", lat: 20.2905, lng: 85.8626 },
  { id: "crpf_sq", lat: 20.288, lng: 85.811 },
  { id: "fire_station", lat: 20.281, lng: 85.8015 },
  { id: "baramunda", lat: 20.2764, lng: 85.7975 },
  { id: "khandagiri", lat: 20.2588, lng: 85.7877 },
  { id: "iter_soa", lat: 20.2504, lng: 85.7999 },
  { id: "master_canteen", lat: 20.2683, lng: 85.8434 },
  { id: "kalpana_sq", lat: 20.2564, lng: 85.8414 },

  // Bangalore Arterial Road Network
  { id: "hebbal", lat: 13.0358, lng: 77.597 },
  { id: "manyata", lat: 13.0458, lng: 77.6203 },
  { id: "kr_puram", lat: 13.0012, lng: 77.685 },
  { id: "whitefield", lat: 12.985, lng: 77.736 },
  { id: "marathahalli", lat: 12.9591, lng: 77.6974 },
  { id: "mg_road", lat: 12.9756, lng: 77.6066 },
  { id: "indiranagar", lat: 12.9719, lng: 77.6412 },
  { id: "domlur", lat: 12.9609, lng: 77.6387 },
  { id: "sony_world", lat: 12.9355, lng: 77.6267 },
  { id: "koramangala", lat: 12.9352, lng: 77.6245 },
  { id: "silk_board", lat: 12.9177, lng: 77.6238 },
  { id: "hsr_layout", lat: 12.9121, lng: 77.6446 },
  { id: "bommanahalli", lat: 12.901, lng: 77.6258 },
  { id: "ecity", lat: 12.8452, lng: 77.6602 },
];

const ROAD_EDGES: RoadEdgeSpec[] = [
  // Bhubaneswar edges
  { from: "infocity", to: "kiit_sq", speedKmh: 34 },
  { from: "infocity", to: "sailashree", speedKmh: 30 },
  { from: "kiit_sq", to: "patia_sq", speedKmh: 32 },
  { from: "patia_sq", to: "raghunathpur", speedKmh: 38 },
  { from: "patia_sq", to: "patia_stn", speedKmh: 30 },
  { from: "patia_sq", to: "damana_sq", speedKmh: 36 },
  { from: "kiit_sq", to: "sailashree", speedKmh: 28 },
  { from: "sailashree", to: "damana_sq", speedKmh: 30 },
  { from: "sailashree", to: "cspur_sq", speedKmh: 30 },
  { from: "damana_sq", to: "cspur_sq", speedKmh: 32 },
  { from: "damana_sq", to: "nalco_sq", speedKmh: 36 },
  { from: "cspur_sq", to: "kalinga_hosp", speedKmh: 28 },
  { from: "cspur_sq", to: "nalco_sq", speedKmh: 32 },
  { from: "kalinga_hosp", to: "jayadev_vihar", speedKmh: 34 },
  { from: "nalco_sq", to: "jayadev_vihar", speedKmh: 36 },
  { from: "nalco_sq", to: "acharya_vihar", speedKmh: 34 },
  { from: "jayadev_vihar", to: "acharya_vihar", speedKmh: 42 },
  { from: "acharya_vihar", to: "vani_vihar", speedKmh: 42 },
  { from: "vani_vihar", to: "saheed_nagar", speedKmh: 32 },
  { from: "vani_vihar", to: "rasulgarh", speedKmh: 44 },
  { from: "saheed_nagar", to: "master_canteen", speedKmh: 32 },
  { from: "saheed_nagar", to: "rasulgarh", speedKmh: 34 },
  { from: "acharya_vihar", to: "master_canteen", speedKmh: 32 },
  { from: "jayadev_vihar", to: "crpf_sq", speedKmh: 38 },
  { from: "crpf_sq", to: "fire_station", speedKmh: 40 },
  { from: "fire_station", to: "baramunda", speedKmh: 44 },
  { from: "baramunda", to: "khandagiri", speedKmh: 44 },
  { from: "khandagiri", to: "iter_soa", speedKmh: 28 },
  { from: "baramunda", to: "kalpana_sq", speedKmh: 34 },
  { from: "master_canteen", to: "kalpana_sq", speedKmh: 34 },

  // Bangalore edges
  { from: "hebbal", to: "manyata", speedKmh: 36 },
  { from: "manyata", to: "kr_puram", speedKmh: 34 },
  { from: "kr_puram", to: "whitefield", speedKmh: 28 },
  { from: "kr_puram", to: "marathahalli", speedKmh: 30 },
  { from: "marathahalli", to: "whitefield", speedKmh: 26 },
  { from: "marathahalli", to: "hsr_layout", speedKmh: 30 },
  { from: "marathahalli", to: "domlur", speedKmh: 28 },
  { from: "hebbal", to: "mg_road", speedKmh: 28 },
  { from: "mg_road", to: "indiranagar", speedKmh: 26 },
  { from: "indiranagar", to: "domlur", speedKmh: 26 },
  { from: "domlur", to: "sony_world", speedKmh: 26 },
  { from: "sony_world", to: "koramangala", speedKmh: 24 },
  { from: "koramangala", to: "silk_board", speedKmh: 22 },
  { from: "silk_board", to: "hsr_layout", speedKmh: 26 },
  { from: "silk_board", to: "bommanahalli", speedKmh: 32 },
  { from: "bommanahalli", to: "ecity", speedKmh: 42 },
];

interface AdjacencyEdge {
  to: string;
  distanceKm: number;
  speedKmh: number;
}

const BASE_NODES = new Map<string, RoadNode>(ROAD_NODES.map((n) => [n.id, n]));
const BASE_ADJ = new Map<string, AdjacencyEdge[]>();

for (const n of ROAD_NODES) BASE_ADJ.set(n.id, []);
for (const e of ROAD_EDGES) {
  const a = BASE_NODES.get(e.from);
  const b = BASE_NODES.get(e.to);
  if (!a || !b) continue;
  const distKm = haversineKm(a.lat, a.lng, b.lat, b.lng) * (e.curveFactor ?? 1.08);
  BASE_ADJ.get(e.from)!.push({ to: e.to, distanceKm: distKm, speedKmh: e.speedKmh });
  BASE_ADJ.get(e.to)!.push({ to: e.from, distanceKm: distKm, speedKmh: e.speedKmh });
}

interface SnapProjection {
  lat: number;
  lng: number;
  nodeA: string;
  nodeB: string;
  distFromA: number;
  distFromB: number;
  snapDistKm: number;
  speedKmh: number;
}

/**
 * Projects an arbitrary (lat, lng) orthogonally onto the nearest road segment
 * in the graph (splitting the edge virtually) rather than snapping to a distant vertex.
 */
function snapToRoadSegment(lat: number, lng: number, maxSnapKm = 6): SnapProjection | null {
  let best: SnapProjection | null = null;
  const cosLat = Math.cos((lat * Math.PI) / 180);

  for (const edge of ROAD_EDGES) {
    const a = BASE_NODES.get(edge.from);
    const b = BASE_NODES.get(edge.to);
    if (!a || !b) continue;

    const ax = (a.lng - lng) * cosLat;
    const ay = a.lat - lat;
    const bx = (b.lng - lng) * cosLat;
    const by = b.lat - lat;
    const abx = bx - ax;
    const aby = by - ay;
    const abLenSq = abx * abx + aby * aby;
    const t =
      abLenSq > 1e-12
        ? Math.max(0, Math.min(1, -(ax * abx + ay * aby) / abLenSq))
        : 0;

    const projLat = a.lat + t * (b.lat - a.lat);
    const projLng = a.lng + t * (b.lng - a.lng);
    const snapDistKm = haversineKm(lat, lng, projLat, projLng);

    if (snapDistKm <= maxSnapKm && (!best || snapDistKm < best.snapDistKm)) {
      const segLen = haversineKm(a.lat, a.lng, b.lat, b.lng) * (edge.curveFactor ?? 1.08);
      best = {
        lat: projLat,
        lng: projLng,
        nodeA: edge.from,
        nodeB: edge.to,
        distFromA: segLen * t,
        distFromB: segLen * (1 - t),
        snapDistKm,
        speedKmh: edge.speedKmh,
      };
    }
  }

  return best;
}

function getEffectiveSpeed(edgeSpeedKmh: number, mode: TravelMode): number {
  if (mode === "walking") return 4.5;
  if (mode === "bicycling") return 14;
  if (mode === "transit") return Math.min(edgeSpeedKmh, 26);
  return edgeSpeedKmh;
}

/**
 * Computes shortest road path between two coordinates using A* (admissible Haversine heuristic)
 * or Dijkstra (`algorithm = "dijkstra"`). Pure browser-safe synchronous algorithm.
 */
export function findShortestRoadPath(
  originLat: number,
  originLng: number,
  destLat: number,
  destLng: number,
  mode: TravelMode = "driving",
  algorithm: RoutingAlgorithm = "astar"
): RouteResult | null {
  const startSnap = snapToRoadSegment(originLat, originLng);
  const endSnap = snapToRoadSegment(destLat, destLng);
  if (!startSnap || !endSnap) return null;

  const sameSegment =
    (startSnap.nodeA === endSnap.nodeA && startSnap.nodeB === endSnap.nodeB) ||
    (startSnap.nodeA === endSnap.nodeB && startSnap.nodeB === endSnap.nodeA);

  if (sameSegment) {
    const roadDist =
      startSnap.snapDistKm +
      haversineKm(startSnap.lat, startSnap.lng, endSnap.lat, endSnap.lng) +
      endSnap.snapDistKm;
    const distanceKm = parseFloat(Math.max(0.1, roadDist).toFixed(1));
    const speed = getEffectiveSpeed(startSnap.speedKmh, mode);
    const durationMinutes = Math.max(1, Math.ceil((distanceKm / speed) * 60));
    return {
      distanceKm,
      durationMinutes,
      distanceText: `${distanceKm} km`,
      durationText: `${durationMinutes} mins`,
      source: "ASTAR_ROAD_GRAPH",
      algorithm: algorithm === "astar" ? "A* Road Graph (Haversine Heuristic)" : "Dijkstra Road Graph",
      polyline: [
        [originLat, originLng],
        [startSnap.lat, startSnap.lng],
        [endSnap.lat, endSnap.lng],
        [destLat, destLng],
      ],
      visitedNodes: 2,
    };
  }

  const START_ID = "__origin__";
  const END_ID = "__dest__";

  const coords = new Map<string, { lat: number; lng: number }>();
  for (const n of ROAD_NODES) coords.set(n.id, { lat: n.lat, lng: n.lng });
  coords.set(START_ID, { lat: startSnap.lat, lng: startSnap.lng });
  coords.set(END_ID, { lat: endSnap.lat, lng: endSnap.lng });

  const extraEdges = new Map<string, AdjacencyEdge[]>();
  const addExtra = (u: string, v: string, distanceKm: number, speedKmh: number) => {
    if (!extraEdges.has(u)) extraEdges.set(u, []);
    extraEdges.get(u)!.push({ to: v, distanceKm, speedKmh });
  };

  addExtra(START_ID, startSnap.nodeA, startSnap.distFromA, startSnap.speedKmh);
  addExtra(START_ID, startSnap.nodeB, startSnap.distFromB, startSnap.speedKmh);
  addExtra(endSnap.nodeA, END_ID, endSnap.distFromA, endSnap.speedKmh);
  addExtra(endSnap.nodeB, END_ID, endSnap.distFromB, endSnap.speedKmh);

  const gScore = new Map<string, number>([[START_ID, 0]]);
  const gTimeHours = new Map<string, number>([[START_ID, 0]]);
  const cameFrom = new Map<string, string>();
  const closed = new Set<string>();
  const open = new BinaryMinHeap<string>();

  const heuristicKm = (nodeId: string): number => {
    if (algorithm === "dijkstra") return 0;
    const p = coords.get(nodeId)!;
    return haversineKm(p.lat, p.lng, endSnap.lat, endSnap.lng);
  };

  open.push(START_ID, heuristicKm(START_ID));
  let visitedNodes = 0;

  while (open.size > 0) {
    const current = open.pop()!;
    if (closed.has(current)) continue;
    closed.add(current);
    visitedNodes++;

    if (current === END_ID) {
      const pathCoords: [number, number][] = [];
      let cursor: string | undefined = END_ID;
      while (cursor) {
        const pt = coords.get(cursor)!;
        pathCoords.push([pt.lat, pt.lng]);
        cursor = cameFrom.get(cursor);
      }
      pathCoords.reverse();

      const fullPolyline: [number, number][] = [
        [originLat, originLng],
        ...pathCoords,
        [destLat, destLng],
      ];

      const totalDistKm =
        startSnap.snapDistKm + (gScore.get(END_ID) ?? 0) + endSnap.snapDistKm;
      const totalHours =
        (startSnap.snapDistKm + endSnap.snapDistKm) / getEffectiveSpeed(26, mode) +
        (gTimeHours.get(END_ID) ?? 0);

      const distanceKm = parseFloat(Math.max(0.1, totalDistKm).toFixed(1));
      const durationMinutes = Math.max(1, Math.ceil(totalHours * 60));

      return {
        distanceKm,
        durationMinutes,
        distanceText: `${distanceKm} km`,
        durationText: `${durationMinutes} mins`,
        source: "ASTAR_ROAD_GRAPH",
        algorithm:
          algorithm === "astar"
            ? "A* Road Graph (Haversine Heuristic)"
            : "Dijkstra Road Graph",
        polyline: fullPolyline,
        visitedNodes,
      };
    }

    const neighbors = [
      ...(BASE_ADJ.get(current) ?? []),
      ...(extraEdges.get(current) ?? []),
    ];

    const currentG = gScore.get(current) ?? Infinity;
    const currentTime = gTimeHours.get(current) ?? 0;

    for (const edge of neighbors) {
      if (closed.has(edge.to)) continue;
      const tentativeG = currentG + edge.distanceKm;
      if (tentativeG < (gScore.get(edge.to) ?? Infinity)) {
        cameFrom.set(edge.to, current);
        gScore.set(edge.to, tentativeG);
        gTimeHours.set(
          edge.to,
          currentTime + edge.distanceKm / getEffectiveSpeed(edge.speedKmh, mode)
        );
        open.push(edge.to, tentativeG + heuristicKm(edge.to));
      }
    }
  }

  return null;
}

export function geodesicFallbackRoute(
  originLat: number,
  originLng: number,
  destLat: number,
  destLng: number,
  mode: TravelMode = "driving"
): RouteResult {
  const straightLineDistance = haversineKm(originLat, originLng, destLat, destLng);
  const roadDistanceKm = parseFloat((straightLineDistance * 1.28).toFixed(1));
  const avgSpeedKmh =
    mode === "walking" ? 4.5 : mode === "bicycling" ? 14 : mode === "transit" ? 24 : 28;
  const durationMinutes = Math.max(1, Math.ceil((roadDistanceKm / avgSpeedKmh) * 60));

  return {
    distanceKm: roadDistanceKm,
    durationMinutes,
    distanceText: `${roadDistanceKm} km`,
    durationText: `${durationMinutes} mins`,
    source: "ROUTING_FALLBACK",
    algorithm: "Haversine Urban Estimate",
    polyline: [
      [originLat, originLng],
      [destLat, destLng],
    ],
  };
}
