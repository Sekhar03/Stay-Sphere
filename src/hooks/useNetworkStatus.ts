"use client";

import { useEffect, useState } from "react";

export interface NetworkStatus {
  isOnline: boolean;
  isSlowNetwork: boolean;
  effectiveType: string | null;
  downlinkMbps: number | null;
  rttMs: number | null;
}

interface NetworkInformationLike extends EventTarget {
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
  saveData?: boolean;
}

function getConnection(): NetworkInformationLike | null {
  if (typeof navigator === "undefined") return null;
  const nav = navigator as Navigator & {
    connection?: NetworkInformationLike;
    mozConnection?: NetworkInformationLike;
    webkitConnection?: NetworkInformationLike;
  };
  return nav.connection || nav.mozConnection || nav.webkitConnection || null;
}

function readNetworkStatus(): NetworkStatus {
  const isOnline = typeof navigator !== "undefined" ? navigator.onLine : true;
  const conn = getConnection();
  const effectiveType = conn?.effectiveType ?? null;
  const downlinkMbps = typeof conn?.downlink === "number" ? conn.downlink : null;
  const rttMs = typeof conn?.rtt === "number" ? conn.rtt : null;

  const isSlowNetwork = Boolean(
    isOnline &&
      (effectiveType === "slow-2g" ||
        effectiveType === "2g" ||
        (downlinkMbps !== null && downlinkMbps > 0 && downlinkMbps < 1.0) ||
        (rttMs !== null && rttMs > 650) ||
        conn?.saveData)
  );

  return {
    isOnline,
    isSlowNetwork,
    effectiveType,
    downlinkMbps,
    rttMs,
  };
}

/**
 * Tracks browser connectivity and slow-network heuristics (effectiveType, RTT, downlink).
 */
export function useNetworkStatus(): NetworkStatus {
  const [status, setStatus] = useState<NetworkStatus>({
    isOnline: true,
    isSlowNetwork: false,
    effectiveType: null,
    downlinkMbps: null,
    rttMs: null,
  });

  useEffect(() => {
    const sync = () => setStatus(readNetworkStatus());
    sync();

    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);

    const conn = getConnection();
    conn?.addEventListener?.("change", sync);

    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
      conn?.removeEventListener?.("change", sync);
    };
  }, []);

  return status;
}

export interface SlowLoadingState {
  isSlow: boolean;
  elapsedMs: number;
  stageIndex: number;
  stageLabel: string;
  progressPercent: number;
}

const DEFAULT_STAGES = [
  "Connecting to server…",
  "Loading your data…",
  "Still working — slower network detected…",
  "Almost ready — finalizing response…",
];

/**
 * Keeps long waits active with incremental stages and progress instead of frozen spinners.
 */
export function useSlowLoading(
  isLoading: boolean,
  options?: { thresholdMs?: number; stages?: string[] }
): SlowLoadingState {
  const thresholdMs = options?.thresholdMs ?? 2500;
  const stages = options?.stages?.length ? options.stages : DEFAULT_STAGES;
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    if (!isLoading) {
      setElapsedMs(0);
      return;
    }

    const startedAt = Date.now();
    const interval = window.setInterval(() => {
      setElapsedMs(Date.now() - startedAt);
    }, 400);

    return () => window.clearInterval(interval);
  }, [isLoading]);

  const isSlow = isLoading && elapsedMs >= thresholdMs;
  const stageIndex = !isLoading
    ? 0
    : elapsedMs < 1200
      ? 0
      : elapsedMs < thresholdMs
        ? Math.min(1, stages.length - 1)
        : elapsedMs < thresholdMs + 3500
          ? Math.min(2, stages.length - 1)
          : stages.length - 1;

  // Smoothly approach 92% while active so progress feels alive without falsely hitting 100%.
  const progressPercent = !isLoading
    ? 0
    : Math.min(92, Math.round(18 + (1 - Math.exp(-elapsedMs / 3200)) * 74));

  return {
    isSlow,
    elapsedMs,
    stageIndex,
    stageLabel: stages[stageIndex] ?? stages[0],
    progressPercent,
  };
}
