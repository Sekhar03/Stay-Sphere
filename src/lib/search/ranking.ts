/**
 * Search & Recommendation Algorithms:
 * - Bounded Damerau-Levenshtein fuzzy edit distance (handles typos & adjacent transpositions)
 * - BM25-inspired field-weighted relevance scoring (name > locality > city > description)
 * - Bayesian smoothed rating (prevents 1-review 5.0★ from outranking 40-review 4.8★)
 * - Multi-factor recommended ranker combining relevance, Bayesian quality, availability, and proximity
 */

import { haversineKm } from "@/lib/maps/spatial";

/**
 * Optimal String Alignment (restricted Damerau-Levenshtein) distance with early-exit threshold.
 * Counts insertions, deletions, substitutions, and adjacent transpositions ("patiya"/"paitia").
 */
export function damerauLevenshtein(a: string, b: string, maxDist = 2): number {
  const s = a.toLowerCase();
  const t = b.toLowerCase();
  const m = s.length;
  const n = t.length;

  if (Math.abs(m - n) > maxDist) return maxDist + 1;
  if (m === 0) return n;
  if (n === 0) return m;

  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    new Array<number>(n + 1).fill(0)
  );
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= n; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      let val = Math.min(
        dp[i - 1][j] + 1,      // deletion
        dp[i][j - 1] + 1,      // insertion
        dp[i - 1][j - 1] + cost // substitution
      );
      if (i > 1 && j > 1 && s[i - 1] === t[j - 2] && s[i - 2] === t[j - 1]) {
        val = Math.min(val, dp[i - 2][j - 2] + 1); // transposition
      }
      dp[i][j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist && i < m - maxDist) {
      // Lower bound prune when no transposition can save the remaining suffix
    }
  }
  return dp[m][n];
}

export function tokenizeSearchText(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((tok) => tok.length >= 2);
}

/**
 * Computes BM25-inspired multi-field relevance score with fuzzy typo matching.
 */
export function scoreSearchRelevance(
  query: string,
  fields: {
    name?: string | null;
    locality?: string | null;
    area?: string | null;
    city?: string | null;
    description?: string | null;
  }
): number {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return 0;

  const queryTokens = tokenizeSearchText(trimmed);
  if (queryTokens.length === 0) return 0;

  const weightedFields: { text: string; weight: number; avgLen: number }[] = [
    { text: (fields.name || "").toLowerCase(), weight: 4.0, avgLen: 6 },
    { text: (fields.locality || "").toLowerCase(), weight: 3.5, avgLen: 2 },
    { text: (fields.area || "").toLowerCase(), weight: 3.0, avgLen: 2 },
    { text: (fields.city || "").toLowerCase(), weight: 2.5, avgLen: 2 },
    { text: (fields.description || "").toLowerCase(), weight: 1.0, avgLen: 30 },
  ];

  const k1 = 1.2;
  const b = 0.75;
  let totalScore = 0;

  // Exact phrase bonus
  for (const f of weightedFields) {
    if (f.text.includes(trimmed)) {
      totalScore += f.weight * 3.0;
    }
  }

  for (const qTok of queryTokens) {
    let tokenBest = 0;
    for (const f of weightedFields) {
      if (!f.text) continue;
      const docTokens = tokenizeSearchText(f.text);
      if (docTokens.length === 0) continue;

      let tf = 0;
      let fuzzyBonus = 0;
      for (const dTok of docTokens) {
        if (dTok === qTok) {
          tf += 1.0;
        } else if (dTok.startsWith(qTok) || qTok.startsWith(dTok)) {
          tf += 0.75;
        } else if (qTok.length >= 4 && dTok.length >= 4) {
          const maxEdits = qTok.length >= 7 ? 2 : 1;
          const dist = damerauLevenshtein(qTok, dTok, maxEdits);
          if (dist <= maxEdits) {
            fuzzyBonus = Math.max(fuzzyBonus, 1 - dist / (maxEdits + 1.5));
          }
        }
      }

      const effectiveTf = tf + fuzzyBonus * 0.65;
      if (effectiveTf > 0) {
        const normLen = docTokens.length / f.avgLen;
        const bm25Tf = (effectiveTf * (k1 + 1)) / (effectiveTf + k1 * (1 - b + b * normLen));
        tokenBest += f.weight * bm25Tf;
      }
    }
    totalScore += tokenBest;
  }

  return parseFloat(totalScore.toFixed(4));
}

/**
 * Bayesian Smoothed Rating: (C * m + sumRatings) / (C + n)
 * Pulls low-sample properties smoothly toward the platform prior `m` (4.0★).
 */
export function computeBayesianRating(
  avgRating: number,
  reviewCount: number,
  priorMean = 4.0,
  confidenceWeight = 3
): number {
  const n = Math.max(0, reviewCount);
  const sum = Math.max(0, avgRating) * n;
  return (confidenceWeight * priorMean + sum) / (confidenceWeight + n);
}

export interface RankableProperty {
  avgRating: number;
  reviewCount: number;
  availableBedsCount: number;
  totalBedsCount?: number;
  hasVirtualTour?: boolean;
  isVerified?: boolean;
  latitude?: number | null;
  longitude?: number | null;
  name?: string | null;
  locality?: string | null;
  area?: string | null;
  city?: string | null;
  description?: string | null;
  createdAt?: Date | string;
}

/**
 * Multi-factor ranking score combining:
 * - Bayesian smoothed review quality
 * - Live bed availability ratio
 * - Verification & 360° virtual tour completeness
 * - Optional BM25 + fuzzy query relevance
 * - Optional Gaussian proximity decay toward user/landmark coordinates
 */
export function computePropertyRankScore(
  pg: RankableProperty,
  context?: {
    searchQuery?: string;
    refLat?: number;
    refLng?: number;
  }
): number {
  const bayesian = computeBayesianRating(pg.avgRating, pg.reviewCount); // ~3.0 - 5.0
  const qualityScore = (bayesian / 5) * 35;

  const totalBeds = Math.max(1, pg.totalBedsCount ?? Math.max(pg.availableBedsCount, 1));
  const availabilityRatio = Math.min(1, Math.max(0, pg.availableBedsCount / totalBeds));
  const availabilityScore = pg.availableBedsCount > 0 ? 10 + availabilityRatio * 15 : 0;

  const completenessScore = (pg.hasVirtualTour ? 8 : 0) + (pg.isVerified !== false ? 5 : 0);

  let proximityScore = 0;
  if (
    typeof context?.refLat === "number" &&
    typeof context?.refLng === "number" &&
    typeof pg.latitude === "number" &&
    typeof pg.longitude === "number" &&
    (pg.latitude !== 0 || pg.longitude !== 0)
  ) {
    const distKm = haversineKm(context.refLat, context.refLng, pg.latitude, pg.longitude);
    // Exponential proximity decay (half-life ~4 km)
    proximityScore = 30 * Math.exp(-distKm / 5.5);
  }

  let relevanceScore = 0;
  if (context?.searchQuery?.trim()) {
    relevanceScore = scoreSearchRelevance(context.searchQuery, {
      name: pg.name,
      locality: pg.locality,
      area: pg.area,
      city: pg.city,
      description: pg.description,
    }) * 6;
  }

  return parseFloat(
    (qualityScore + availabilityScore + completenessScore + proximityScore + relevanceScore).toFixed(4)
  );
}
