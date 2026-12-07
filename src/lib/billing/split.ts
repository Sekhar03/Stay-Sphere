import crypto from "node:crypto";

export interface SplitParticipant {
  id: string;
  weight?: number; // e.g., occupied days in billing cycle; defaults to 1 (equal split)
}

export interface SplitAllocation {
  id: string;
  share: number;
  weight: number;
}

/**
 * Hamilton's Largest Remainder Method for exact integer currency apportionment.
 * Guarantees sum(allocations.share) === totalAmount with zero rounding drift,
 * distributing any +/- 1 remainder fairly by largest fractional quota.
 */
export function allocateExactBillSplit(
  totalAmount: number,
  participants: SplitParticipant[]
): SplitAllocation[] {
  if (participants.length === 0) return [];
  const total = Math.max(0, Math.round(totalAmount));

  const weights = participants.map((p) => (p.weight && p.weight > 0 ? p.weight : 1));
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);

  if (totalWeight <= 0) {
    return participants.map((p) => ({ id: p.id, share: 0, weight: 0 }));
  }

  const quotas = participants.map((p, idx) => {
    const exact = (total * weights[idx]) / totalWeight;
    const base = Math.floor(exact);
    return {
      idx,
      id: p.id,
      weight: weights[idx],
      base,
      remainder: exact - base,
    };
  });

  const allocatedBase = quotas.reduce((sum, q) => sum + q.base, 0);
  let remainingUnits = total - allocatedBase;

  // Sort copy by descending fractional remainder; deterministic index tie-breaker
  const byRemainder = [...quotas].sort((a, b) => {
    if (Math.abs(b.remainder - a.remainder) > 1e-12) {
      return b.remainder - a.remainder;
    }
    return a.idx - b.idx;
  });

  const shares = new Array<number>(participants.length);
  for (const q of quotas) {
    shares[q.idx] = q.base;
  }

  for (let i = 0; i < byRemainder.length && remainingUnits > 0; i++) {
    shares[byRemainder[i].idx] += 1;
    remainingUnits -= 1;
  }

  return participants.map((p, idx) => ({
    id: p.id,
    share: shares[idx],
    weight: weights[idx],
  }));
}

/**
 * Generate a collision-resistant uppercase alphanumeric reference code
 * using CSPRNG (`crypto.randomBytes`) instead of `Math.random()`.
 */
export function generateSecureReference(prefix: string, randomBytesCount = 4): string {
  const token = crypto.randomBytes(randomBytesCount).toString("hex").toUpperCase();
  return `${prefix}-${token}`;
}
