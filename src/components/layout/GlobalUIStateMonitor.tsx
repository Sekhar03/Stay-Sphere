"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { WifiOff, Gauge, LogIn, ShieldCheck, RefreshCw, X } from "lucide-react";
import { toast } from "sonner";
import { useNetworkStatus } from "@/hooks/useNetworkStatus";
import {
  onSessionExpired,
  type SessionExpiredDetail,
} from "@/lib/ui/draftStorage";

/**
 * Global monitor for:
 * - #4 Offline State: Informs user without blanking the current view
 * - #5 Slow Network: Alerts when connection degrades so waits feel active
 * - #8 Session Expiry: Confirms draft state was persisted before auth teardown
 */
export default function GlobalUIStateMonitor() {
  const router = useRouter();
  const { isOnline, isSlowNetwork, effectiveType } = useNetworkStatus();
  const wasOfflineRef = useRef(false);
  const [dismissedSlow, setDismissedSlow] = useState(false);
  const [sessionExpired, setSessionExpired] = useState<SessionExpiredDetail | null>(
    null
  );

  useEffect(() => {
    if (!isOnline) {
      wasOfflineRef.current = true;
    } else if (wasOfflineRef.current) {
      wasOfflineRef.current = false;
      toast.success("Connection restored. You are back online.");
    }
  }, [isOnline]);

  useEffect(() => {
    if (!isSlowNetwork) {
      setDismissedSlow(false);
    }
  }, [isSlowNetwork]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const cap = (window as any).Capacitor;
    if (!cap?.isNativePlatform?.()) return;

    const appPlugin = cap?.Plugins?.App;
    if (!appPlugin?.addListener) return;

    let urlHandle: { remove?: () => void } | undefined;
    let backHandle: { remove?: () => void } | undefined;

    Promise.resolve(
      appPlugin.addListener("appUrlOpen", (event: { url?: string }) => {
        if (!event?.url) return;
        try {
          const parsed = new URL(event.url);
          const targetPath = `${parsed.pathname}${parsed.search}${parsed.hash}`;
          if (targetPath && targetPath.startsWith("/")) {
            router.push(targetPath);
          }
        } catch {
          // ignore malformed deep link URL
        }
      })
    ).then((handle) => {
      urlHandle = handle;
    });

    Promise.resolve(
      appPlugin.addListener("backButton", ({ canGoBack }: { canGoBack?: boolean }) => {
        if (canGoBack && window.history.length > 1) {
          window.history.back();
        } else {
          appPlugin.exitApp?.();
        }
      })
    ).then((handle) => {
      backHandle = handle;
    });

    return () => {
      urlHandle?.remove?.();
      backHandle?.remove?.();
    };
  }, [router]);

  useEffect(() => {
    return onSessionExpired((detail) => {
      setSessionExpired(detail);
    });
  }, []);

  const loginHref = sessionExpired?.redirectTo
    ? `/login?redirect=${encodeURIComponent(sessionExpired.redirectTo)}`
    : "/login";

  return (
    <>
      {/* #4 Offline State Banner — prevents blank views while keeping user informed */}
      {!isOnline && (
        <div
          role="status"
          aria-live="assertive"
          className="sticky top-0 z-50 w-full bg-amber-500 text-slate-950 px-4 py-2 text-xs font-medium shadow-md"
        >
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <WifiOff className="w-4 h-4 shrink-0" />
              <span>
                <strong>You&apos;re offline.</strong> Viewing cached content — any form drafts are saved locally until your connection returns.
              </span>
            </div>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-950 text-white text-[11px] font-semibold hover:bg-slate-800 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              Retry
            </button>
          </div>
        </div>
      )}

      {/* #5 Slow Network Banner */}
      {isOnline && isSlowNetwork && !dismissedSlow && (
        <div
          role="status"
          aria-live="polite"
          className="sticky top-0 z-40 w-full bg-slate-900 text-slate-100 border-b border-slate-700 px-4 py-1.5 text-xs"
        >
          <div className="max-w-7xl mx-auto flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Gauge className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>
                Slow network detected{effectiveType ? ` (${effectiveType})` : ""}. Incremental loading is active.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setDismissedSlow(true)}
              aria-label="Dismiss slow network notice"
              className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* #8 Session Expiry Modal — confirms draft persistence before auth teardown */}
      {sessionExpired && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="session-expired-title"
          className="overlay-enter fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs"
        >
          <div className="modal-enter max-w-md w-full rounded-2xl bg-white border border-slate-200 shadow-2xl p-6 space-y-4 text-slate-900">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-blue-50 text-[#0071e3] flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 id="session-expired-title" className="text-sm font-bold">
                    Session expired — draft saved
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {sessionExpired.reason}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSessionExpired(null)}
                aria-label="Close session expired dialog"
                className="p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-900">
              {sessionExpired.savedDraftKeys.length > 0
                ? `Preserved ${sessionExpired.savedDraftKeys.length} active draft(s) locally. Sign back in to continue right where you left off.`
                : "Any unsaved form state has been safely persisted locally before signing you out."}
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setSessionExpired(null)}
                className="px-4 py-2 rounded-full text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
              >
                Stay on page
              </button>
              <Link
                href={loginHref}
                onClick={() => setSessionExpired(null)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold bg-[#0071e3] hover:bg-[#0077ed] text-white shadow-sm"
              >
                <LogIn className="w-3.5 h-3.5" />
                Sign in to resume
              </Link>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
