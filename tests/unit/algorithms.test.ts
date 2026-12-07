import { describe, it, expect } from "vitest";
import { findShortestRoadPath, BinaryMinHeap } from "@/lib/maps/routing";
import { SpatialKDTree, encodeGeohash, haversineKm } from "@/lib/maps/spatial";
import { POPULAR_LANDMARKS, findNearestLandmark } from "@/lib/maps/landmarks";
import {
  damerauLevenshtein,
  scoreSearchRelevance,
  computeBayesianRating,
  computePropertyRankScore,
} from "@/lib/search/ranking";
import { allocateExactBillSplit, generateSecureReference } from "@/lib/billing/split";
import { checkRateLimit } from "@/lib/rateLimit";
import { CircuitBreaker, CircuitBreakerOpenError } from "@/lib/circuitBreaker";
import { getCached, setCached, getOrComputeCached } from "@/lib/cache/redisCache";

describe("Optimal Algorithms Suite", () => {
  describe("A* vs Dijkstra Road-Graph Shortest Path & BinaryMinHeap", () => {
    it("pops elements in strictly non-decreasing priority order from BinaryMinHeap", () => {
      const heap = new BinaryMinHeap<string>();
      for (const [item, p] of [["d", 40], ["a", 5], ["c", 22], ["b", 12]] as const) {
        heap.push(item, p);
      }
      const out: string[] = [];
      while (heap.size > 0) out.push(heap.pop()!);
      expect(out).toEqual(["a", "b", "c", "d"]);
    });

    it("finds the exact same optimal distance as Dijkstra while visiting <= nodes across Bhubaneswar & Bangalore", () => {
      const pairs = [
        // Infocity Patia -> Khandagiri ITER
        [20.3489, 85.8065, 20.2588, 85.7877],
        // Patia -> Saheed Nagar
        [20.3533, 85.8195, 20.2882, 85.8458],
        // Koramangala -> Electronic City
        [12.9352, 77.6245, 12.8452, 77.6602],
      ];

      for (const [oLat, oLng, dLat, dLng] of pairs) {
        const astar = findShortestRoadPath(oLat, oLng, dLat, dLng, "driving", "astar");
        const dijkstra = findShortestRoadPath(oLat, oLng, dLat, dLng, "driving", "dijkstra");

        expect(astar).not.toBeNull();
        expect(dijkstra).not.toBeNull();
        expect(astar!.distanceKm).toBe(dijkstra!.distanceKm);
        expect(astar!.visitedNodes!).toBeLessThanOrEqual(dijkstra!.visitedNodes!);
        expect(astar!.polyline.length).toBeGreaterThanOrEqual(3);
      }
    });
  });

  describe("Spatial KD-Tree & Geohash Quantization", () => {
    it("matches brute-force nearest neighbor across all landmarks in O(log N)", () => {
      const tree = new SpatialKDTree(
        POPULAR_LANDMARKS.map((l) => ({ lat: l.lat, lng: l.lng, data: l }))
      );

      const probe = { lat: 20.3523, lng: 85.8198 }; // Patia Royal Palms
      const kdNearest = tree.findNearest(probe.lat, probe.lng);
      const viaHelper = findNearestLandmark(probe.lat, probe.lng);

      const brute = [...POPULAR_LANDMARKS].sort(
        (a, b) =>
          haversineKm(probe.lat, probe.lng, a.lat, a.lng) -
          haversineKm(probe.lat, probe.lng, b.lat, b.lng)
      )[0];

      expect(kdNearest?.item.id).toBe(brute.id);
      expect(viaHelper?.landmark.id).toBe(brute.id);
    });

    it("quantizes nearby coordinates to identical Geohash-7 cells", () => {
      const g1 = encodeGeohash(20.3533, 85.8195, 7);
      const g2 = encodeGeohash(20.3534, 85.8196, 7);
      const gFar = encodeGeohash(20.2588, 85.7877, 7);
      expect(g1).toBe(g2);
      expect(g1).not.toBe(gFar);
    });
  });

  describe("BM25 Fuzzy Search & Bayesian Multi-Factor Ranking", () => {
    it("handles typos and adjacent transpositions via Damerau-Levenshtein", () => {
      expect(damerauLevenshtein("patiya", "patia")).toBe(1);
      expect(damerauLevenshtein("paitia", "patia")).toBe(1);
      expect(damerauLevenshtein("khandgiri", "khandagiri")).toBe(1);

      const typoScore = scoreSearchRelevance("patiya", {
        name: "StaySphere Royal Palms",
        locality: "Patia",
        city: "Bhubaneswar",
      });
      const unrelatedScore = scoreSearchRelevance("patiya", {
        name: "Whitefield Hostel",
        locality: "Whitefield",
        city: "Bangalore",
      });
      expect(typoScore).toBeGreaterThan(unrelatedScore);
    });

    it("prevents 1-review 5.0★ from outranking 40-review 4.8★ via Bayesian Smoothing", () => {
      const oneReviewFive = computeBayesianRating(5.0, 1);
      const fortyReviewsHigh = computeBayesianRating(4.8, 40);
      expect(fortyReviewsHigh).toBeGreaterThan(oneReviewFive);

      const s1 = computePropertyRankScore({
        avgRating: 5.0,
        reviewCount: 1,
        availableBedsCount: 1,
        totalBedsCount: 10,
      });
      const s2 = computePropertyRankScore({
        avgRating: 4.8,
        reviewCount: 40,
        availableBedsCount: 6,
        totalBedsCount: 10,
        hasVirtualTour: true,
      });
      expect(s2).toBeGreaterThan(s1);
    });
  });

  describe("Hamilton Largest Remainder Electricity Split & Secure References", () => {
    it("conserves exact integer total with zero rounding drift", () => {
      const split3 = allocateExactBillSplit(1000, [
        { id: "t1" },
        { id: "t2" },
        { id: "t3" },
      ]);
      expect(split3.map((s) => s.share)).toEqual([334, 333, 333]);
      expect(split3.reduce((acc, s) => acc + s.share, 0)).toBe(1000);

      const weighted = allocateExactBillSplit(1001, [
        { id: "t1", weight: 30 },
        { id: "t2", weight: 15 },
        { id: "t3", weight: 10 },
      ]);
      expect(weighted.reduce((acc, s) => acc + s.share, 0)).toBe(1001);
      expect(weighted[0].share).toBeGreaterThan(weighted[1].share);
      expect(weighted[1].share).toBeGreaterThan(weighted[2].share);
    });

    it("generates unique cryptographic references", () => {
      const refs = new Set(Array.from({ length: 50 }, () => generateSecureReference("INV-2026")));
      expect(refs.size).toBe(50);
    });
  });

  describe("Sliding-Window Rate Limiter, Singleflight Cache & Circuit Breaker", () => {
    it("enforces sliding-window request limits cleanly", async () => {
      const key = `test-rl-${Date.now()}`;
      const r1 = await checkRateLimit(key, 2, 60);
      const r2 = await checkRateLimit(key, 2, 60);
      const r3 = await checkRateLimit(key, 2, 60);
      expect(r1.allowed).toBe(true);
      expect(r2.allowed).toBe(true);
      expect(r3.allowed).toBe(false);
    });

    it("coalesces concurrent cache misses via singleflight getOrComputeCached", async () => {
      let executions = 0;
      const key = `sf-${Date.now()}`;
      const compute = async () => {
        executions++;
        await new Promise((r) => setTimeout(r, 20));
        return { ok: true };
      };

      const [a, b, c] = await Promise.all([
        getOrComputeCached(key, 60, compute),
        getOrComputeCached(key, 60, compute),
        getOrComputeCached(key, 60, compute),
      ]);

      expect(executions).toBe(1);
      expect(a.value).toEqual({ ok: true });
      expect(b.value).toEqual({ ok: true });
      expect(c.value).toEqual({ ok: true });

      await setCached(`${key}:2`, { v: 42 }, 60);
      expect(await getCached<{ v: number }>(`${key}:2`)).toEqual({ v: 42 });
    });

    it("trips CircuitBreaker on sliding-window failures and enforces single-probe recovery", async () => {
      const cb = new CircuitBreaker({
        name: "TestSvc",
        failureThreshold: 3,
        resetTimeoutMs: 25,
        minWindowSamples: 3,
        failureRateThreshold: 0.6,
      });

      for (let i = 0; i < 3; i++) {
        await expect(
          cb.execute(async () => {
            throw new Error("boom");
          })
        ).rejects.toThrow("boom");
      }
      expect(cb.state).toBe("OPEN");

      await expect(cb.execute(async () => "ok")).rejects.toBeInstanceOf(CircuitBreakerOpenError);

      await new Promise((r) => setTimeout(r, 35));
      expect(await cb.execute(async () => "p1")).toBe("p1");
      expect(cb.state).toBe("HALF_OPEN");
      expect(await cb.execute(async () => "p2")).toBe("p2");
      expect(cb.state).toBe("CLOSED");
    });
  });
});
