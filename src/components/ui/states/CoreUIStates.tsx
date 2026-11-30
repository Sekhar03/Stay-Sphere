"use client";

import React from "react";
import Link from "next/link";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Inbox,
  Lock,
  RefreshCw,
  SearchX,
  Sparkles,
  Wifi,
  WifiOff,
  X,
  type LucideIcon,
} from "lucide-react";

export type UIStateTheme = "light" | "dark";

export interface UIStateAction {
  label: string;
  onClick?: () => void;
  href?: string;
  icon?: LucideIcon;
  disabled?: boolean;
}

function ActionButton({
  action,
  primary = false,
  theme = "light",
}: {
  action: UIStateAction;
  primary?: boolean;
  theme?: UIStateTheme;
}) {
  const Icon = action.icon;
  const cls = primary
    ? "inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold bg-[#0071e3] hover:bg-[#0077ed] text-white shadow-sm transition-all btn-press cursor-pointer disabled:opacity-50"
    : theme === "dark"
      ? "inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium bg-white/10 hover:bg-white/15 text-slate-100 border border-white/10 transition-all btn-press cursor-pointer disabled:opacity-50"
      : "inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200/80 transition-all btn-press cursor-pointer disabled:opacity-50";

  if (action.href) {
    return (
      <Link href={action.href} className={cls}>
        {Icon && <Icon className="w-3.5 h-3.5" />}
        <span>{action.label}</span>
      </Link>
    );
  }

  return (
    <button
      type="button"
      onClick={action.onClick}
      disabled={action.disabled}
      className={cls}
    >
      {Icon && <Icon className="w-3.5 h-3.5" />}
      <span>{action.label}</span>
    </button>
  );
}

/* ───────────────────────────────────────────────────────────────────────────
 * 1. EMPTY STATE — Guide user before data exists
 * ─────────────────────────────────────────────────────────────────────────── */
export interface EmptyStateProps {
  icon?: LucideIcon;
  title: string;
  description: string;
  tips?: string[];
  action?: UIStateAction;
  secondaryAction?: UIStateAction;
  theme?: UIStateTheme;
  className?: string;
}

export function EmptyState({
  icon: Icon = Inbox,
  title,
  description,
  tips,
  action,
  secondaryAction,
  theme = "light",
  className = "",
}: EmptyStateProps) {
  const isDark = theme === "dark";
  return (
    <div
      className={`rounded-2xl border border-dashed p-8 sm:p-10 text-center ${
        isDark
          ? "bg-slate-900/60 border-slate-700/80 text-slate-100"
          : "bg-white border-slate-300/90 text-slate-900"
      } ${className}`}
      role="status"
    >
      <div
        className={`w-12 h-12 rounded-2xl mx-auto mb-3.5 flex items-center justify-center ${
          isDark
            ? "bg-blue-500/15 text-blue-400 border border-blue-500/20"
            : "bg-blue-50 text-[#0071e3] border border-blue-100"
        }`}
      >
        <Icon className="w-6 h-6" />
      </div>
      <h3 className="text-sm sm:text-base font-semibold tracking-tight">{title}</h3>
      <p
        className={`text-xs sm:text-[13px] max-w-md mx-auto mt-1.5 leading-relaxed ${
          isDark ? "text-slate-400" : "text-slate-500"
        }`}
      >
        {description}
      </p>

      {tips && tips.length > 0 && (
        <ul
          className={`mt-4 max-w-sm mx-auto text-left text-xs space-y-1.5 rounded-xl p-3 border ${
            isDark
              ? "bg-slate-950/60 border-slate-800 text-slate-300"
              : "bg-slate-50 border-slate-200/80 text-slate-600"
          }`}
        >
          {tips.map((tip) => (
            <li key={tip} className="flex items-start gap-2">
              <Sparkles className="w-3.5 h-3.5 text-[#0071e3] shrink-0 mt-0.5" />
              <span>{tip}</span>
            </li>
          ))}
        </ul>
      )}

      {(action || secondaryAction) && (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          {action && <ActionButton action={action} primary theme={theme} />}
          {secondaryAction && <ActionButton action={secondaryAction} theme={theme} />}
        </div>
      )}
    </div>
  );
}

/* ───────────────────────────────────────────────────────────────────────────
 * 2. LOADING STATE — Perceived speed matters; keep wait active
 * 5. SLOW NETWORK PROGRESS — Incremental progress, avoid frozen spinners
 * ─────────────────────────────────────────────────────────────────────────── */
export interface SlowNetworkProgressProps {
  stageLabel: string;
  progressPercent: number;
  elapsedMs: number;
  isSlow?: boolean;
  onCancel?: () => void;
  onRetry?: () => void;
  theme?: UIStateTheme;
  className?: string;
}

export function SlowNetworkProgress({
  stageLabel,
  progressPercent,
  elapsedMs,
  isSlow = false,
  onCancel,
  onRetry,
  theme = "light",
  className = "",
}: SlowNetworkProgressProps) {
  const isDark = theme === "dark";
  const seconds = (elapsedMs / 1000).toFixed(1);
  const clamped = Math.max(8, Math.min(100, progressPercent));

  return (
    <div
      className={`rounded-2xl border p-4 ${
        isDark
          ? "bg-slate-900/90 border-slate-800 text-slate-100"
          : "bg-white border-slate-200 text-slate-900 shadow-xs"
      } ${className}`}
      role="status"
      aria-live="polite"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-2">
          <Clock
            className={`w-4 h-4 ${
              isSlow ? "text-amber-500 animate-pulse" : "text-[#0071e3]"
            }`}
          />
          <span className="text-xs font-semibold">{stageLabel}</span>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`text-[11px] font-mono ${
              isDark ? "text-slate-400" : "text-slate-500"
            }`}
          >
            {clamped}% · {seconds}s
          </span>
          {isSlow && onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="text-[11px] font-semibold text-[#0071e3] hover:underline cursor-pointer"
            >
              Retry
            </button>
          )}
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className={`text-[11px] font-medium hover:underline cursor-pointer ${
                isDark ? "text-slate-400" : "text-slate-500"
              }`}
            >
              Cancel
            </button>
          )}
        </div>
      </div>

      <div
        className={`h-1.5 w-full rounded-full overflow-hidden ${
          isDark ? "bg-slate-800" : "bg-slate-100"
        }`}
      >
        <div
          className={`h-full rounded-full progress-fill ${
            isSlow ? "bg-amber-500" : "bg-[#0071e3]"
          }`}
          style={{ width: `${clamped}%` }}
        />
      </div>

      {isSlow && (
        <p
          className={`text-[11px] mt-2 ${
            isDark ? "text-amber-300/90" : "text-amber-700"
          }`}
        >
          Your connection appears slower than usual. We&apos;re still fetching the latest data—no need to refresh.
        </p>
      )}
    </div>
  );
}

export interface LoadingStateProps {
  variant?: "cards" | "list" | "panel";
  count?: number;
  statusText?: string;
  isSlow?: boolean;
  elapsedMs?: number;
  progressPercent?: number;
  onCancel?: () => void;
  onRetry?: () => void;
  theme?: UIStateTheme;
  className?: string;
}

export function LoadingState({
  variant = "cards",
  count = 6,
  statusText = "Loading content…",
  isSlow = false,
  elapsedMs = 0,
  progressPercent = 28,
  onCancel,
  onRetry,
  theme = "light",
  className = "",
}: LoadingStateProps) {
  const isDark = theme === "dark";
  const items = Array.from({ length: count }, (_, i) => i);

  return (
    <div className={`space-y-4 ${className}`} role="status" aria-busy="true" aria-live="polite">
      <SlowNetworkProgress
        stageLabel={statusText}
        progressPercent={progressPercent}
        elapsedMs={elapsedMs}
        isSlow={isSlow}
        onCancel={onCancel}
        onRetry={onRetry}
        theme={theme}
      />

      {variant === "cards" && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {items.map((n) => (
            <div
              key={n}
              className={`rounded-2xl overflow-hidden border flex flex-col ${
                isDark ? "bg-slate-900 border-slate-800" : "bg-white border-slate-200"
              }`}
            >
              <div className="h-48 w-full skeleton" />
              <div className="p-4 space-y-3">
                <div className="flex justify-between items-center">
                  <div className="h-3 rounded w-1/3 skeleton" />
                  <div className="h-3 rounded w-10 skeleton" />
                </div>
                <div className="h-4 rounded w-2/3 skeleton" />
                <div className="h-3 rounded w-full skeleton" />
                <div className="flex gap-1.5 pt-1">
                  <div className="h-5 rounded-md w-16 skeleton" />
                  <div className="h-5 rounded-md w-14 skeleton" />
                  <div className="h-5 rounded-md w-20 skeleton" />
                </div>
                <div className="pt-2 border-t border-slate-100/70 flex items-center justify-between">
                  <div className="h-5 rounded w-20 skeleton" />
                  <div className="h-7 rounded-full w-24 skeleton" />
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {variant === "list" && (
        <div className="space-y-3">
          {items.map((n) => (
            <div
              key={n}
              className={`rounded-xl border p-4 flex items-center gap-4 ${
                isDark ? "bg-slate-900 border-slate-800" : "bg-white border-slate-200"
              }`}
            >
              <div className="w-11 h-11 rounded-xl shrink-0 skeleton" />
              <div className="flex-1 space-y-2">
                <div className="h-3.5 rounded w-1/3 skeleton" />
                <div className="h-3 rounded w-2/3 skeleton" />
              </div>
              <div className="h-7 rounded-full w-20 shrink-0 skeleton" />
            </div>
          ))}
        </div>
      )}

      {variant === "panel" && (
        <div
          className={`rounded-2xl border p-6 space-y-4 ${
            isDark ? "bg-slate-900 border-slate-800" : "bg-white border-slate-200"
          }`}
        >
          <div className="h-5 rounded w-1/4 skeleton" />
          <div className="h-3.5 rounded w-2/3 skeleton" />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
            <div className="h-20 rounded-xl skeleton" />
            <div className="h-20 rounded-xl skeleton" />
            <div className="h-20 rounded-xl skeleton" />
          </div>
        </div>
      )}
    </div>
  );
}

/* ───────────────────────────────────────────────────────────────────────────
 * 3. ERROR STATE — Clear cause plus actionable recovery
 * ─────────────────────────────────────────────────────────────────────────── */
export interface ErrorStateProps {
  title?: string;
  cause: string;
  code?: string;
  onRetry?: () => void;
  retryLabel?: string;
  secondaryAction?: UIStateAction;
  theme?: UIStateTheme;
  className?: string;
}

export function ErrorState({
  title = "We couldn't complete that request",
  cause,
  code,
  onRetry,
  retryLabel = "Try again",
  secondaryAction,
  theme = "light",
  className = "",
}: ErrorStateProps) {
  const isDark = theme === "dark";
  return (
    <div
      className={`rounded-2xl border p-6 sm:p-8 text-center ${
        isDark
          ? "bg-rose-950/25 border-rose-500/30 text-slate-100"
          : "bg-white border-rose-200 text-slate-900 shadow-sm"
      } ${className}`}
      role="alert"
    >
      <div
        className={`w-12 h-12 rounded-2xl mx-auto mb-3.5 flex items-center justify-center ${
          isDark ? "bg-rose-500/20 text-rose-400" : "bg-rose-50 text-rose-600"
        }`}
      >
        <AlertTriangle className="w-6 h-6" />
      </div>
      <h3 className="text-base font-bold tracking-tight">{title}</h3>
      <p
        className={`text-xs sm:text-[13px] max-w-md mx-auto mt-1.5 leading-relaxed ${
          isDark ? "text-slate-300" : "text-slate-600"
        }`}
      >
        {cause}
      </p>

      {code && (
        <div
          className={`inline-block mt-3 px-2.5 py-1 rounded-lg font-mono text-[10px] ${
            isDark
              ? "bg-slate-900 text-slate-400 border border-slate-800"
              : "bg-slate-100 text-slate-600"
          }`}
        >
          Error code: {code}
        </div>
      )}

      {(onRetry || secondaryAction) && (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          {onRetry && (
            <ActionButton
              action={{ label: retryLabel, onClick: onRetry, icon: RefreshCw }}
              primary
              theme={theme}
            />
          )}
          {secondaryAction && <ActionButton action={secondaryAction} theme={theme} />}
        </div>
      )}
    </div>
  );
}

/* ───────────────────────────────────────────────────────────────────────────
 * 4. OFFLINE STATE — Inform state; prevent blank views
 * ─────────────────────────────────────────────────────────────────────────── */
export interface OfflineStateProps {
  title?: string;
  description?: string;
  hasCachedContent?: boolean;
  onRetry?: () => void;
  onViewCached?: () => void;
  theme?: UIStateTheme;
  className?: string;
}

export function OfflineState({
  title = "You're currently offline",
  description = "Check your Wi-Fi or mobile data connection. Any previously loaded listings or saved drafts remain available.",
  hasCachedContent = false,
  onRetry,
  onViewCached,
  theme = "light",
  className = "",
}: OfflineStateProps) {
  const isDark = theme === "dark";
  return (
    <div
      className={`rounded-2xl border p-6 sm:p-8 text-center ${
        isDark
          ? "bg-slate-900 border-amber-500/30 text-slate-100"
          : "bg-amber-50/50 border-amber-200 text-slate-900"
      } ${className}`}
      role="status"
      aria-live="polite"
    >
      <div
        className={`w-12 h-12 rounded-2xl mx-auto mb-3.5 flex items-center justify-center ${
          isDark ? "bg-amber-500/20 text-amber-400" : "bg-amber-100 text-amber-700"
        }`}
      >
        <WifiOff className="w-6 h-6" />
      </div>
      <h3 className="text-base font-bold tracking-tight">{title}</h3>
      <p
        className={`text-xs sm:text-[13px] max-w-md mx-auto mt-1.5 leading-relaxed ${
          isDark ? "text-slate-300" : "text-slate-600"
        }`}
      >
        {description}
      </p>

      <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
        {onRetry && (
          <ActionButton
            action={{ label: "Retry connection", onClick: onRetry, icon: Wifi }}
            primary
            theme={theme}
          />
        )}
        {hasCachedContent && onViewCached && (
          <ActionButton
            action={{ label: "View cached data", onClick: onViewCached }}
            theme={theme}
          />
        )}
      </div>
    </div>
  );
}

/* ───────────────────────────────────────────────────────────────────────────
 * 6. ZERO SEARCH RESULTS — Provide suggestions/alternatives, avoid dead ends
 * ─────────────────────────────────────────────────────────────────────────── */
export interface SearchSuggestion {
  label: string;
  onSelect: () => void;
}

export interface ZeroSearchResultsProps {
  querySummary?: string;
  title?: string;
  description?: string;
  suggestions?: SearchSuggestion[];
  onResetFilters: () => void;
  resetLabel?: string;
  theme?: UIStateTheme;
  className?: string;
}

export function ZeroSearchResults({
  querySummary,
  title = "No matching results found",
  description = "Try broadening your filters or exploring one of these popular alternatives:",
  suggestions = [],
  onResetFilters,
  resetLabel = "Reset all filters",
  theme = "light",
  className = "",
}: ZeroSearchResultsProps) {
  const isDark = theme === "dark";
  return (
    <div
      className={`rounded-2xl border p-8 text-center ${
        isDark
          ? "bg-slate-900/70 border-slate-800 text-slate-100"
          : "bg-white border-slate-200 text-slate-900 shadow-xs"
      } ${className}`}
      role="status"
    >
      <div
        className={`w-12 h-12 rounded-2xl mx-auto mb-3.5 flex items-center justify-center ${
          isDark ? "bg-slate-800 text-slate-300" : "bg-slate-100 text-slate-600"
        }`}
      >
        <SearchX className="w-6 h-6" />
      </div>
      <h3 className="text-base font-bold tracking-tight">{title}</h3>
      {querySummary && (
        <p
          className={`text-xs font-medium mt-1 ${
            isDark ? "text-blue-400" : "text-[#0071e3]"
          }`}
        >
          Active filters: {querySummary}
        </p>
      )}
      <p
        className={`text-xs sm:text-[13px] max-w-md mx-auto mt-1.5 leading-relaxed ${
          isDark ? "text-slate-400" : "text-slate-500"
        }`}
      >
        {description}
      </p>

      {suggestions.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2 max-w-lg mx-auto">
          {suggestions.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={item.onSelect}
              className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
                isDark
                  ? "bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200"
                  : "bg-slate-50 hover:bg-blue-50 border-slate-200 hover:border-blue-200 text-slate-700 hover:text-[#0071e3]"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}

      <div className="mt-5">
        <ActionButton
          action={{ label: resetLabel, onClick: onResetFilters, icon: RefreshCw }}
          primary
          theme={theme}
        />
      </div>
    </div>
  );
}

/* ───────────────────────────────────────────────────────────────────────────
 * 7. PERMISSION DENIED — Explain rationale and recovery route
 * ─────────────────────────────────────────────────────────────────────────── */
export interface PermissionDeniedStateProps {
  title?: string;
  rationale: string;
  requiredRole?: string;
  currentRole?: string;
  primaryAction: UIStateAction;
  secondaryAction?: UIStateAction;
  theme?: UIStateTheme;
  className?: string;
}

export function PermissionDeniedState({
  title = "Access restricted",
  rationale,
  requiredRole,
  currentRole,
  primaryAction,
  secondaryAction,
  theme = "light",
  className = "",
}: PermissionDeniedStateProps) {
  const isDark = theme === "dark";
  return (
    <div
      className={`rounded-2xl border p-6 sm:p-8 text-center ${
        isDark
          ? "bg-slate-900 border-rose-500/30 text-slate-100"
          : "bg-white border-slate-200 text-slate-900 shadow-sm"
      } ${className}`}
      role="alert"
    >
      <div
        className={`w-12 h-12 rounded-2xl mx-auto mb-3.5 flex items-center justify-center ${
          isDark ? "bg-rose-500/20 text-rose-400" : "bg-rose-50 text-rose-600"
        }`}
      >
        <Lock className="w-6 h-6" />
      </div>
      <h3 className="text-base font-bold tracking-tight">{title}</h3>
      <p
        className={`text-xs sm:text-[13px] max-w-md mx-auto mt-1.5 leading-relaxed ${
          isDark ? "text-slate-300" : "text-slate-600"
        }`}
      >
        {rationale}
      </p>

      {(requiredRole || currentRole) && (
        <div
          className={`mt-3 inline-flex flex-wrap items-center justify-center gap-2 px-3 py-1.5 rounded-xl text-[11px] border ${
            isDark
              ? "bg-slate-950/60 border-slate-800 text-slate-300"
              : "bg-slate-50 border-slate-200 text-slate-600"
          }`}
        >
          {requiredRole && (
            <span>
              Required: <strong className="font-semibold">{requiredRole}</strong>
            </span>
          )}
          {requiredRole && currentRole && <span aria-hidden="true">·</span>}
          {currentRole && (
            <span>
              Current: <strong className="font-semibold">{currentRole}</strong>
            </span>
          )}
        </div>
      )}

      <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
        <ActionButton action={primaryAction} primary theme={theme} />
        {secondaryAction && <ActionButton action={secondaryAction} theme={theme} />}
      </div>
    </div>
  );
}

/* ───────────────────────────────────────────────────────────────────────────
 * 8. DRAFT RESTORED NOTICE (supports Session Expiry draft persistence)
 * ─────────────────────────────────────────────────────────────────────────── */
export function DraftRestoredBanner({
  savedAt,
  onDiscard,
  onDismiss,
  theme = "light",
}: {
  savedAt: number | null;
  onDiscard?: () => void;
  onDismiss?: () => void;
  theme?: UIStateTheme;
}) {
  const isDark = theme === "dark";
  const timeText = savedAt
    ? new Date(savedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : "recently";

  return (
    <div
      className={`rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs ${
        isDark
          ? "bg-blue-950/50 border-blue-500/30 text-blue-200"
          : "bg-blue-50 border-blue-200 text-blue-900"
      }`}
      role="status"
    >
      <div className="flex items-center gap-2 min-w-0">
        <Sparkles className="w-4 h-4 text-[#0071e3] shrink-0" />
        <span className="truncate">
          Saved draft restored ({timeText}). Your progress was preserved.
        </span>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        {onDiscard && (
          <button
            type="button"
            onClick={onDiscard}
            className="font-semibold underline hover:opacity-80 cursor-pointer"
          >
            Discard
          </button>
        )}
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss draft notice"
            className="p-0.5 rounded hover:bg-black/10 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}

/* ───────────────────────────────────────────────────────────────────────────
 * 9. FORM VALIDATION — Inline error placement at exact input field
 * ─────────────────────────────────────────────────────────────────────────── */
export interface InlineFieldErrorProps {
  id?: string;
  message?: string | null;
  theme?: UIStateTheme;
}

export function InlineFieldError({ id, message, theme = "light" }: InlineFieldErrorProps) {
  if (!message) return null;
  return (
    <p
      id={id}
      role="alert"
      className={`mt-1.5 flex items-center gap-1.5 text-[11px] font-medium ${
        theme === "dark" ? "text-rose-400" : "text-rose-600"
      }`}
    >
      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
      <span>{message}</span>
    </p>
  );
}

export interface FormFieldProps {
  label: string;
  htmlFor: string;
  required?: boolean;
  error?: string | null;
  hint?: string;
  theme?: UIStateTheme;
  className?: string;
  children: React.ReactNode;
}

export function FormField({
  label,
  htmlFor,
  required = false,
  error,
  hint,
  theme = "light",
  className = "",
  children,
}: FormFieldProps) {
  const isDark = theme === "dark";
  const errorId = `${htmlFor}-error`;
  return (
    <div className={className}>
      <label
        htmlFor={htmlFor}
        className={`block text-xs font-medium mb-1 ${
          isDark ? "text-slate-300" : "text-slate-700"
        }`}
      >
        {label}
        {required && <span className="text-rose-500 ml-0.5">*</span>}
      </label>
      {children}
      {hint && !error && (
        <p className={`mt-1 text-[11px] ${isDark ? "text-slate-400" : "text-slate-500"}`}>
          {hint}
        </p>
      )}
      <InlineFieldError id={errorId} message={error} theme={theme} />
    </div>
  );
}

/* ───────────────────────────────────────────────────────────────────────────
 * 10. SUCCESS STATE — Acknowledge completion, provide clear next step
 * ─────────────────────────────────────────────────────────────────────────── */
export interface SuccessDetailRow {
  label: string;
  value: string;
}

export interface SuccessStateProps {
  title: string;
  description: string;
  details?: SuccessDetailRow[];
  nextStep: UIStateAction;
  secondaryAction?: UIStateAction;
  theme?: UIStateTheme;
  className?: string;
}

export function SuccessState({
  title,
  description,
  details = [],
  nextStep,
  secondaryAction,
  theme = "light",
  className = "",
}: SuccessStateProps) {
  const isDark = theme === "dark";
  return (
    <div
      className={`rounded-2xl p-6 text-center space-y-4 ${
        isDark ? "bg-slate-900 text-slate-100" : "bg-white text-slate-900"
      } ${className}`}
      role="status"
      aria-live="polite"
    >
      <div
        className={`w-12 h-12 rounded-full mx-auto flex items-center justify-center ${
          isDark ? "bg-emerald-500/20 text-emerald-400" : "bg-emerald-100 text-emerald-600"
        }`}
      >
        <CheckCircle2 className="w-6 h-6" />
      </div>

      <div className="space-y-1.5">
        <h4 className="text-base font-bold tracking-tight">{title}</h4>
        <p
          className={`text-xs max-w-sm mx-auto leading-relaxed ${
            isDark ? "text-slate-300" : "text-slate-600"
          }`}
        >
          {description}
        </p>
      </div>

      {details.length > 0 && (
        <div
          className={`p-3.5 rounded-xl border text-xs text-left space-y-1.5 ${
            isDark
              ? "bg-slate-950/60 border-slate-800 text-slate-300"
              : "bg-slate-50 border-slate-200 text-slate-700"
          }`}
        >
          {details.map((row) => (
            <div key={row.label} className="flex items-center justify-between gap-3">
              <span className={isDark ? "text-slate-400" : "text-slate-500"}>{row.label}</span>
              <span className="font-semibold text-right">{row.value}</span>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
        <ActionButton
          action={{ ...nextStep, icon: nextStep.icon ?? ArrowRight }}
          primary
          theme={theme}
        />
        {secondaryAction && <ActionButton action={secondaryAction} theme={theme} />}
      </div>
    </div>
  );
}
