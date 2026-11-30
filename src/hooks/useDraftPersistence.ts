"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  clearDraft,
  loadDraft,
  onSessionExpired,
  saveDraft,
} from "@/lib/ui/draftStorage";

export interface UseDraftPersistenceOptions<T> {
  /** Unique storage key for this form or workflow */
  key: string;
  /** Current draft state value */
  value: T;
  /** Called once on mount if a valid non-expired draft exists */
  onRestore?: (draft: T, savedAt: number) => void;
  /** Whether auto-persistence is active (default: true) */
  enabled?: boolean;
  /** Debounce interval in ms (default: 350ms) */
  debounceMs?: number;
}

export interface UseDraftPersistenceResult {
  hasRestoredDraft: boolean;
  draftSavedAt: number | null;
  dismissRestoredNotice: () => void;
  discardDraft: () => void;
  persistNow: () => void;
}

/**
 * Automatically persists form draft state to localStorage and flushes
 * immediately if a session-expiry event fires before auth teardown.
 */
export function useDraftPersistence<T>({
  key,
  value,
  onRestore,
  enabled = true,
  debounceMs = 350,
}: UseDraftPersistenceOptions<T>): UseDraftPersistenceResult {
  const [hasRestoredDraft, setHasRestoredDraft] = useState(false);
  const [draftSavedAt, setDraftSavedAt] = useState<number | null>(null);
  const latestValueRef = useRef(value);
  const restoredRef = useRef(false);

  latestValueRef.current = value;

  // Restore once on mount
  useEffect(() => {
    if (!enabled || restoredRef.current) return;
    restoredRef.current = true;
    const existing = loadDraft<T>(key);
    if (existing) {
      setHasRestoredDraft(true);
      setDraftSavedAt(existing.savedAt);
      onRestore?.(existing.data, existing.savedAt);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);

  // Debounced auto-save on value change
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setTimeout(() => {
      const ok = saveDraft(key, latestValueRef.current);
      if (ok) {
        setDraftSavedAt(Date.now());
      }
    }, debounceMs);

    return () => window.clearTimeout(timer);
  }, [key, value, enabled, debounceMs]);

  // Immediate flush before auth teardown / session expiry
  useEffect(() => {
    if (!enabled) return;
    return onSessionExpired(() => {
      saveDraft(key, latestValueRef.current);
      setDraftSavedAt(Date.now());
    });
  }, [key, enabled]);

  const persistNow = useCallback(() => {
    if (!enabled) return;
    if (saveDraft(key, latestValueRef.current)) {
      setDraftSavedAt(Date.now());
    }
  }, [key, enabled]);

  const discardDraft = useCallback(() => {
    clearDraft(key);
    setHasRestoredDraft(false);
    setDraftSavedAt(null);
  }, [key]);

  const dismissRestoredNotice = useCallback(() => {
    setHasRestoredDraft(false);
  }, []);

  return {
    hasRestoredDraft,
    draftSavedAt,
    dismissRestoredNotice,
    discardDraft,
    persistNow,
  };
}
