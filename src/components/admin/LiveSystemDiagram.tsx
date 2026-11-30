"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  CreditCard,
  Database,
  Globe,
  Layers,
  Mail,
  MapPin,
  MinusCircle,
  Pause,
  Play,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  Wrench,
  XCircle,
  Zap,
} from "lucide-react";
import { useSlowLoading } from "@/hooks/useNetworkStatus";
import { ErrorState, LoadingState, PermissionDeniedState } from "@/components/ui/states";
import type { NodeHealthStatus, ServiceNodeHealth } from "@/app/api/admin/system-health/route";

interface Summary {
  uptimeSec: number;
  heapUsedMb: number;
  rssMb: number;
  dbStatus: NodeHealthStatus;
  dbLatencyMs: number;
  secondaryDbStatus?: NodeHealthStatus;
  secondaryDbLatencyMs?: number;
  activeDbRole?: "primary" | "secondary";
  failoverCount?: number;
  pendingOutbox: number;
  failedOutbox: number;
  bullmqWaiting?: number;
  bullmqActive?: number;
  bullmqFailed?: number;
  paymentCircuit: string;
  paymentTrips: number;
  activeSessions: number;
  failedPayments24h: number;
  failedEmails24h: number;
  redisConfigured: boolean;
  paymentConfigured: boolean;
  mapsConfigured: boolean;
  smtpConfigured: boolean;
}

interface SystemHealthResponse {
  overallStatus: NodeHealthStatus;
  checkedAt: string;
  summary: Summary;
  nodes: ServiceNodeHealth[];
  incidents: ServiceNodeHealth[];
}

// SVG canvas coordinates — 1120 × 480 viewBox
const NODE_W = 170;
const NODE_H = 72;
const POSITIONS: Record<string, { x: number; y: number }> = {
  "edge-ui": { x: 100, y: 240 },
  "nextjs-api": { x: 360, y: 240 },
  postgres: { x: 640, y: 70 },
  "postgres-secondary": { x: 640, y: 185 },
  redis: { x: 640, y: 300 },
  bullmq: { x: 640, y: 410 },
  payments: { x: 950, y: 80 },
  maps: { x: 950, y: 240 },
  mailer: { x: 950, y: 400 },
};

const EDGES: { id: string; from: string; to: string; label: string }[] = [
  { id: "e1", from: "edge-ui", to: "nextjs-api", label: "HTTPS / JWT" },
  { id: "e2", from: "nextjs-api", to: "postgres", label: "Primary SQL" },
  { id: "e2b", from: "nextjs-api", to: "postgres-secondary", label: "Auto Failover" },
  { id: "e2c", from: "postgres", to: "postgres-secondary", label: "Standby" },
  { id: "e3", from: "nextjs-api", to: "redis", label: "Cache / RL" },
  { id: "e4", from: "nextjs-api", to: "bullmq", label: "Job Enqueue" },
  { id: "e5", from: "redis", to: "bullmq", label: "Queue Stream" },
  { id: "e6", from: "postgres", to: "payments", label: "Razorpay / UPI" },
  { id: "e7", from: "redis", to: "maps", label: "Geo Cache" },
  { id: "e8", from: "bullmq", to: "mailer", label: "SMTP Outbox" },
];

const ICONS: Record<string, React.ComponentType<{ className?: string; color?: string }>> = {
  "edge-ui": Globe,
  "nextjs-api": Server,
  postgres: Database,
  "postgres-secondary": Database,
  redis: Cpu,
  bullmq: Layers,
  payments: CreditCard,
  maps: MapPin,
  mailer: Mail,
};

function nodeStyle(status: NodeHealthStatus) {
  switch (status) {
    case "DOWN":
      return {
        stroke: "#f43f5e",
        glow: "rgba(244,63,94,0.5)",
        packet: "#fb7185",
        border: "stroke-rose-500",
        bg: "#1a0a0d",
        textStatus: "DOWN",
        dot: "#f43f5e",
        badge: "bg-rose-500/20 text-rose-300 border-rose-500/40",
      };
    case "DEGRADED":
      return {
        stroke: "#f59e0b",
        glow: "rgba(245,158,11,0.3)",
        packet: "#fbbf24",
        border: "stroke-amber-500",
        bg: "#1a1200",
        textStatus: "DEGRADED",
        dot: "#f59e0b",
        badge: "bg-amber-500/20 text-amber-300 border-amber-500/30",
      };
    case "NOT_CONFIGURED":
      return {
        stroke: "#64748b",
        glow: "transparent",
        packet: "#94a3b8",
        border: "stroke-slate-600",
        bg: "#0f1623",
        textStatus: "NOT CONFIGURED",
        dot: "#64748b",
        badge: "bg-slate-700/40 text-slate-400 border-slate-600/50",
      };
    default:
      return {
        stroke: "#10b981",
        glow: "rgba(16,185,129,0.25)",
        packet: "#38bdf8",
        border: "stroke-emerald-500",
        bg: "#041412",
        textStatus: "LIVE",
        dot: "#10b981",
        badge: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
      };
  }
}

function edgePath(from: { x: number; y: number }, to: { x: number; y: number }) {
  const fx = from.x;
  const fy = from.y;
  const tx = to.x;
  const ty = to.y;
  const isVertical = Math.abs(tx - fx) < 10;

  if (isVertical) {
    const sy = fy + NODE_H / 2;
    const ey = ty - NODE_H / 2;
    return { d: `M ${fx} ${sy} L ${tx} ${ey}`, mx: fx, my: (sy + ey) / 2 };
  }

  const sx = fx + NODE_W / 2;
  const ex = tx - NODE_W / 2;
  const dy = ty - fy;
  const cx1 = sx + (ex - sx) * 0.5;
  return {
    d: `M ${sx} ${fy} C ${cx1} ${fy}, ${cx1} ${ty}, ${ex} ${ty}`,
    mx: (sx + ex) / 2,
    my: fy + dy * 0.5,
  };
}

function formatUptime(s: number) {
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

export default function LiveSystemDiagram() {
  const [data, setData] = useState<SystemHealthResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [autoPoll, setAutoPoll] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const slowLoad = useSlowLoading(loading && !data);

  const fetchHealth = useCallback(async () => {
    try {
      setError(null);
      const res = await fetch("/api/admin/system-health", { cache: "no-store" });
      if (res.status === 401 || res.status === 403) { setForbidden(true); return; }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json() as SystemHealthResponse;
      setData(json);
      setForbidden(false);
    } catch (err: any) {
      setError(err?.message || "Failed to probe live system health");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchHealth(); }, [fetchHealth]);
  useEffect(() => {
    if (!autoPoll) return;
    const id = window.setInterval(fetchHealth, 5000);
    return () => window.clearInterval(id);
  }, [autoPoll, fetchHealth]);

  if (forbidden) return (
    <PermissionDeniedState
      theme="dark"
      title="Super Admin Access Required"
      rationale="Live pipeline telemetry and RCA are restricted to Super Administrators."
      requiredRole="SUPER_ADMIN"
      primaryAction={{ label: "Sign in as Admin", href: "/admin/login" }}
    />
  );

  if (loading && !data) return (
    <LoadingState
      theme="dark"
      variant="panel"
      statusText={slowLoad.stageLabel}
      isSlow={slowLoad.isSlow}
      elapsedMs={slowLoad.elapsedMs}
      progressPercent={slowLoad.progressPercent}
      onRetry={fetchHealth}
    />
  );

  if (error && !data) return (
    <ErrorState theme="dark" title="System health probe failed" cause={error} onRetry={fetchHealth} />
  );

  if (!data) return null;

  const nodeMap = new Map(data.nodes.map((n) => [n.id, n]));
  const { summary } = data;
  const selectedNode = data.nodes.find((n) => n.id === selectedId)
    ?? data.incidents[0]
    ?? data.nodes[0];

  const overallStyle = nodeStyle(data.overallStatus);

  return (
    <div className="space-y-4 text-slate-100">

      {/* ── Real-time stats ── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          {
            label: "Active Sessions",
            value: summary.activeSessions,
            sub: `Uptime: ${formatUptime(summary.uptimeSec)}`,
            icon: Activity,
            tone: "emerald",
          },
          {
            label: "DB Query Latency",
            value: `${summary.dbLatencyMs}ms`,
            sub: summary.dbStatus === "HEALTHY" ? "Neon PostgreSQL · Live" : summary.dbStatus,
            icon: Database,
            tone: summary.dbStatus === "HEALTHY" ? "emerald" : summary.dbStatus === "DEGRADED" ? "amber" : "rose",
          },
          {
            label: "Outbox Queue",
            value: `${summary.bullmqWaiting ?? summary.pendingOutbox} Waiting`,
            sub: `${summary.bullmqFailed ?? summary.failedOutbox} failed · ${summary.bullmqActive ?? 0} active`,
            icon: Zap,
            tone: (summary.bullmqFailed ?? summary.failedOutbox) > 0 ? "amber" : "blue",
          },
          {
            label: "Payment Circuit",
            value: summary.paymentCircuit,
            sub: summary.paymentConfigured
              ? `${summary.paymentTrips} trips · ${summary.failedPayments24h} failed 24h`
              : "No live gateway configured",
            icon: ShieldCheck,
            tone: !summary.paymentConfigured ? "slate" : summary.paymentCircuit === "OPEN" ? "rose" : "emerald",
          },
        ].map((s) => {
          const Icon = s.icon;
          const toneMap: Record<string, string> = {
            emerald: "bg-emerald-500/15 text-emerald-400",
            amber: "bg-amber-500/15 text-amber-400",
            rose: "bg-rose-500/15 text-rose-400",
            blue: "bg-blue-500/15 text-blue-400",
            slate: "bg-slate-700/40 text-slate-400",
          };
          return (
            <div
              key={s.label}
              className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 flex items-start justify-between gap-2"
            >
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-slate-400 truncate">{s.label}</div>
                <div className="text-base font-bold text-white mt-0.5 truncate">{String(s.value)}</div>
                <div className="text-[10px] text-slate-400 mt-0.5 truncate">{s.sub}</div>
              </div>
              <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${toneMap[s.tone] ?? toneMap.slate}`}>
                <Icon className="w-4 h-4" />
              </div>
            </div>
          );
        })}
      </div>

      {/* ── Toolbar ── */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-slate-900/90 border border-slate-800 px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-xl bg-blue-500/15 border border-blue-500/30 flex items-center justify-center text-blue-400">
            <Activity className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-bold">Live Data-Flow & RCA</span>
              <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold border ${overallStyle.badge}`}>
                <span className="w-1.5 h-1.5 rounded-full animate-pulse" style={{ background: overallStyle.dot }} />
                {data.overallStatus}
              </span>
              {data.incidents.length > 0 && (
                <span className="text-[11px] text-rose-300 font-semibold">
                  {data.incidents.length} alert{data.incidents.length > 1 ? "s" : ""} — click nodes to inspect
                </span>
              )}
            </div>
            <div className="text-[11px] text-slate-400">
              Probed: {new Date(data.checkedAt).toLocaleTimeString()} ·
              Packets animate only on LIVE/DEGRADED paths
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setAutoPoll((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium bg-slate-800 hover:bg-slate-700 border border-slate-700 cursor-pointer"
          >
            {autoPoll ? <Pause className="w-3.5 h-3.5 text-amber-400" /> : <Play className="w-3.5 h-3.5 text-emerald-400" />}
            {autoPoll ? "Live (5s)" : "Paused"}
          </button>
          <button
            type="button"
            onClick={fetchHealth}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-[#0071e3] hover:bg-[#0077ed] text-white cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Probe Now
          </button>
        </div>
      </div>

      {/* ── SVG Pipeline Canvas ── */}
      <div className="rounded-2xl bg-[#030710] border border-slate-800 overflow-x-auto p-3">
        <div className="relative mx-auto" style={{ minWidth: 760 }}>
          <svg
            viewBox="0 0 1120 490"
            className="w-full"
            style={{ aspectRatio: "1120/490" }}
          >
            <defs>
              {/* grid pattern */}
              <pattern id="grid" width="28" height="28" patternUnits="userSpaceOnUse">
                <circle cx="14" cy="14" r="0.7" fill="rgba(148,163,184,0.18)" />
              </pattern>

              {/* glow filters per status */}
              <filter id="glow-down" x="-40%" y="-40%" width="180%" height="180%">
                <feGaussianBlur stdDeviation="4" result="blur" />
                <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
              </filter>
              <filter id="glow-green" x="-30%" y="-30%" width="160%" height="160%">
                <feGaussianBlur stdDeviation="2.5" result="blur" />
                <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
              </filter>

              {/* Layer label stripe */}
              <linearGradient id="stripe-grad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="rgba(99,102,241,0.08)" />
                <stop offset="100%" stopColor="transparent" />
              </linearGradient>
            </defs>

            {/* Background grid */}
            <rect width="1120" height="490" fill="url(#grid)" />

            {/* Layer swimlane dividers */}
            {[260, 540, 820].map((x) => (
              <line
                key={x}
                x1={x} y1="10" x2={x} y2="480"
                stroke="rgba(99,102,241,0.12)"
                strokeWidth="1"
                strokeDasharray="4 4"
              />
            ))}

            {/* Layer header labels */}
            {[
              { x: 100, label: "1. EDGE" },
              { x: 360, label: "2. CORE" },
              { x: 640, label: "3. DATA & QUEUES" },
              { x: 950, label: "4. EXTERNAL SERVICES" },
            ].map(({ x, label }) => (
              <text
                key={label}
                x={x}
                y="22"
                textAnchor="middle"
                fontSize="10"
                fontWeight="700"
                fill="rgba(148,163,184,0.5)"
                fontFamily="monospace"
              >
                {label}
              </text>
            ))}

            {/* ── Edges / Pipelines ── */}
            {EDGES.map((edge, idx) => {
              const fp = POSITIONS[edge.from];
              const tp = POSITIONS[edge.to];
              const fn = nodeMap.get(edge.from);
              const tn = nodeMap.get(edge.to);
              if (!fp || !tp) return null;

              const bothConfigured = fn?.configured && tn?.configured;
              const edgeStatus: NodeHealthStatus =
                fn?.status === "DOWN" || tn?.status === "DOWN" ? "DOWN" :
                fn?.status === "DEGRADED" || tn?.status === "DEGRADED" ? "DEGRADED" :
                !bothConfigured ? "NOT_CONFIGURED" :
                "HEALTHY";

              const s = nodeStyle(edgeStatus);
              const { d, mx, my } = edgePath(fp, tp);
              const isActive = edgeStatus === "HEALTHY" || edgeStatus === "DEGRADED";
              const dur = edgeStatus === "DEGRADED" ? "3.5s" : "1.9s";

              return (
                <g key={edge.id}>
                  {/* Track */}
                  <path
                    d={d}
                    fill="none"
                    stroke={s.stroke}
                    strokeOpacity={edgeStatus === "DOWN" ? 0.9 : edgeStatus === "NOT_CONFIGURED" ? 0.2 : 0.5}
                    strokeWidth={edgeStatus === "DOWN" ? 2.5 : 2}
                    strokeDasharray={edgeStatus === "DOWN" ? "7 5" : edgeStatus === "NOT_CONFIGURED" ? "3 5" : undefined}
                    filter={edgeStatus === "DOWN" ? "url(#glow-down)" : undefined}
                  />

                  {/* Animated data packets — ONLY when pipeline is active */}
                  {isActive && (
                    <>
                      <circle r="4" fill={s.packet} opacity="0.9" filter="url(#glow-green)">
                        <animateMotion dur={dur} repeatCount="indefinite" begin={`${(idx * 0.28).toFixed(2)}s`} path={d} />
                      </circle>
                      <circle r="2.8" fill={s.packet} opacity="0.55">
                        <animateMotion dur={dur} repeatCount="indefinite" begin={`${(idx * 0.28 + 0.95).toFixed(2)}s`} path={d} />
                      </circle>
                    </>
                  )}

                  {/* Pipeline label pill */}
                  <g transform={`translate(${mx},${my})`}>
                    <rect x="-40" y="-10" width="80" height="20" rx="10"
                      fill="#06090f"
                      stroke={s.stroke}
                      strokeOpacity={edgeStatus === "NOT_CONFIGURED" ? 0.25 : 0.7}
                      strokeWidth="1"
                    />
                    <text x="0" y="4" textAnchor="middle" fontSize="9" fontWeight="600"
                      fill={
                        edgeStatus === "DOWN" ? "#fda4af" :
                        edgeStatus === "NOT_CONFIGURED" ? "#64748b" :
                        "#cbd5e1"
                      }
                    >
                      {edge.label}
                    </text>

                    {/* ✕ badge on broken pipelines */}
                    {edgeStatus === "DOWN" && (
                      <g transform="translate(38,-10)">
                        <circle r="8.5" fill="#e11d48" />
                        <path d="M-3-3L3 3M3-3L-3 3" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
                      </g>
                    )}
                    {/* – badge on unconfigured */}
                    {edgeStatus === "NOT_CONFIGURED" && (
                      <g transform="translate(38,-10)">
                        <circle r="7" fill="#334155" />
                        <path d="M-3 0 L3 0" stroke="#94a3b8" strokeWidth="2" strokeLinecap="round" />
                      </g>
                    )}
                  </g>
                </g>
              );
            })}

            {/* ── Service nodes (foreignObject → full HTML cards inside SVG) ── */}
            {data.nodes.map((node) => {
              const pos = POSITIONS[node.id];
              if (!pos) return null;
              const s = nodeStyle(node.status);
              const Icon = ICONS[node.id] ?? Server;
              const isSelected = selectedNode?.id === node.id;

              return (
                <foreignObject
                  key={node.id}
                  x={pos.x - NODE_W / 2}
                  y={pos.y - NODE_H / 2}
                  width={NODE_W}
                  height={NODE_H}
                  className="overflow-visible"
                >
                  <div
                    // @ts-ignore
                    xmlns="http://www.w3.org/1999/xhtml"
                    onClick={() => setSelectedId(node.id)}
                    className={`w-full h-full rounded-xl border cursor-pointer text-left p-2.5 relative select-none
                      ${isSelected ? "ring-2 ring-[#0071e3]" : ""}
                    `}
                    style={{
                      background: s.bg,
                      borderColor: s.stroke,
                      borderWidth: 1.5,
                      boxShadow: `0 0 14px ${s.glow}`,
                    }}
                  >
                    {/* Status dot + name */}
                    <div className="flex items-center justify-between gap-1 mb-0.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Icon className="w-3 h-3 shrink-0" color={s.stroke} />
                        <span className="text-[11px] font-bold text-white truncate">{node.label}</span>
                      </div>
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ background: s.dot, boxShadow: node.status !== "HEALTHY" ? `0 0 6px ${s.dot}` : undefined }}
                      />
                    </div>

                    <p className="text-[9.5px] leading-tight truncate" style={{ color: "rgba(203,213,225,0.75)" }}>
                      {node.detail}
                    </p>

                    <div className="flex items-center justify-between mt-1">
                      <span className="text-[9px] font-bold" style={{ color: s.stroke }}>
                        {s.textStatus}
                      </span>
                      {typeof node.latencyMs === "number" && (
                        <span className="text-[9px] font-mono text-slate-400">{node.latencyMs}ms</span>
                      )}
                    </div>

                    {/* Corner badge */}
                    {node.status === "DOWN" && (
                      <span className="absolute -top-2.5 -right-2.5 w-5 h-5 rounded-full bg-rose-600 flex items-center justify-center ring-2 ring-black animate-pulse">
                        <XCircle className="w-3.5 h-3.5 text-white" />
                      </span>
                    )}
                    {node.status === "DEGRADED" && (
                      <span className="absolute -top-2 -right-2 w-5 h-5 rounded-full bg-amber-500 flex items-center justify-center ring-2 ring-black">
                        <AlertTriangle className="w-3 h-3 text-black" />
                      </span>
                    )}
                    {node.status === "NOT_CONFIGURED" && (
                      <span className="absolute -top-2 -right-2 w-5 h-5 rounded-full bg-slate-600 flex items-center justify-center ring-2 ring-black">
                        <MinusCircle className="w-3 h-3 text-slate-200" />
                      </span>
                    )}
                  </div>
                </foreignObject>
              );
            })}
          </svg>
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-400 px-1">
        {[
          { dot: "#10b981", label: "LIVE — real probe healthy, packets flowing" },
          { dot: "#f59e0b", label: "DEGRADED — slow or intermittent" },
          { dot: "#f43f5e", label: "DOWN — circuit OPEN or connection failed" },
          { dot: "#64748b", label: "NOT CONFIGURED — credentials are placeholder / missing" },
        ].map(({ dot, label }) => (
          <span key={label} className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full" style={{ background: dot }} />
            {label}
          </span>
        ))}
        <span className="ml-auto text-slate-500">Dashed line = broken or unconfigured · No packets = no data flow</span>
      </div>

      {/* RCA Panels */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-2.5">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-rose-400" />
            <h4 className="text-xs font-bold uppercase tracking-wider">Instant Root Cause Analysis</h4>
          </div>
          {data.incidents.length === 0 ? (
            <div className="flex items-center gap-2 rounded-xl bg-emerald-950/30 border border-emerald-500/30 p-3 text-xs text-emerald-200">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              All configured services healthy. Zero active incidents.
            </div>
          ) : (
            <div className="space-y-2">
              {data.incidents.map((inc) => {
                const is = nodeStyle(inc.status);
                return (
                  <div
                    key={inc.id}
                    onClick={() => setSelectedId(inc.id)}
                    className="rounded-xl p-3 text-xs space-y-1 cursor-pointer border"
                    style={{ background: `${is.bg}`, borderColor: `${is.stroke}80` }}
                  >
                    <div className="flex items-center justify-between font-semibold">
                      <span className="flex items-center gap-1.5" style={{ color: is.stroke }}>
                        {inc.status === "NOT_CONFIGURED"
                          ? <MinusCircle className="w-3.5 h-3.5" />
                          : <XCircle className="w-3.5 h-3.5" />}
                        {inc.label}
                      </span>
                      <span className="text-[10px]" style={{ color: is.stroke }}>{inc.status}</span>
                    </div>
                    <p className="text-slate-300">{inc.rcaHint || inc.detail}</p>
                    {inc.recoveryAction && (
                      <p className="text-amber-300 flex items-center gap-1.5">
                        <Wrench className="w-3 h-3 shrink-0" />
                        {inc.recoveryAction}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {selectedNode && (
          <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-200">
                Node Inspector: {selectedNode.label}
              </h4>
              <span
                className="px-2 py-0.5 rounded-full text-[10px] font-bold border"
                style={{
                  color: nodeStyle(selectedNode.status).stroke,
                  borderColor: `${nodeStyle(selectedNode.status).stroke}66`,
                }}
              >
                {selectedNode.status}
              </span>
            </div>
            <p className="text-xs text-slate-300">{selectedNode.detail}</p>
            {selectedNode.rcaHint && (
              <div className="rounded-xl bg-rose-950/30 border border-rose-500/30 p-2.5 text-xs text-rose-200">
                <strong>Cause:</strong> {selectedNode.rcaHint}
              </div>
            )}
            {selectedNode.recoveryAction && (
              <div className="rounded-xl bg-blue-950/30 border border-blue-500/30 p-2.5 text-xs text-blue-200">
                <strong>Recovery:</strong> {selectedNode.recoveryAction}
              </div>
            )}
            {selectedNode.metrics && Object.keys(selectedNode.metrics).length > 0 && (
              <div className="grid grid-cols-2 gap-2 pt-1">
                {Object.entries(selectedNode.metrics).map(([k, v]) => (
                  <div key={k} className="rounded-lg bg-slate-950/70 border border-slate-800 px-3 py-1.5 text-xs">
                    <div className="text-[10px] uppercase text-slate-500 mb-0.5">{k}</div>
                    <div className="font-mono font-semibold text-slate-200">{String(v)}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
