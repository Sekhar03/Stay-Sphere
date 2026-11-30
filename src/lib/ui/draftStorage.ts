"use client";

export interface StoredDraft<T = unknown> {
  key: string;
  data: T;
  savedAt: number;
  expiresAt: number;
  path?: string;
}

export interface SessionExpiredDetail {
  reason: string;
  redirectTo?: string;
  savedDraftKeys: string[];
  timestamp: number;
}

const DRAFT_PREFIX = "staysphere_draft_v1:";
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const SESSION_EXPIRED_EVENT = "staysphere:session-expired";

function getStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function saveDraft<T>(
  key: string,
  data: T,
  ttlMs: number = DEFAULT_TTL_MS
): boolean {
  const storage = getStorage();
  if (!storage || !key) return false;
  try {
    const now = Date.now();
    const payload: StoredDraft<T> = {
      key,
      data,
      savedAt: now,
      expiresAt: now + ttlMs,
      path: typeof window !== "undefined" ? window.location.pathname : undefined,
    };
    storage.setItem(`${DRAFT_PREFIX}${key}`, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function loadDraft<T>(key: string): StoredDraft<T> | null {
  const storage = getStorage();
  if (!storage || !key) return null;
  try {
    const raw = storage.getItem(`${DRAFT_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredDraft<T>;
    if (!parsed || typeof parsed.expiresAt !== "number") {
      storage.removeItem(`${DRAFT_PREFIX}${key}`);
      return null;
    }
    if (Date.now() > parsed.expiresAt) {
      storage.removeItem(`${DRAFT_PREFIX}${key}`);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearDraft(key: string): void {
  const storage = getStorage();
  if (!storage || !key) return;
  try {
    storage.removeItem(`${DRAFT_PREFIX}${key}`);
  } catch {
    // ignore storage errors
  }
}

export function listActiveDraftKeys(): string[] {
  const storage = getStorage();
  if (!storage) return [];
  const keys: string[] = [];
  const now = Date.now();
  try {
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k && k.startsWith(DRAFT_PREFIX)) {
        const raw = storage.getItem(k);
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw) as StoredDraft;
          if (parsed.expiresAt > now) {
            keys.push(k.slice(DRAFT_PREFIX.length));
          } else {
            storage.removeItem(k);
          }
        } catch {
          storage.removeItem(k);
        }
      }
    }
  } catch {
    // ignore storage errors
  }
  return keys;
}

/**
 * Dispatches a global session-expiry event so active forms persist drafts
 * BEFORE auth teardown or redirect occurs.
 */
export function emitSessionExpired(
  reason = "Your session has expired for security.",
  redirectTo?: string
): void {
  if (typeof window === "undefined") return;
  const detail: SessionExpiredDetail = {
    reason,
    redirectTo,
    savedDraftKeys: listActiveDraftKeys(),
    timestamp: Date.now(),
  };
  window.dispatchEvent(new CustomEvent<SessionExpiredDetail>(SESSION_EXPIRED_EVENT, { detail }));
}

export function onSessionExpired(
  handler: (detail: SessionExpiredDetail) => void
): () => void {
  if (typeof window === "undefined") return () => {};
  const listener = (event: Event) => {
    const custom = event as CustomEvent<SessionExpiredDetail>;
    if (custom.detail) {
      handler(custom.detail);
    }
  };
  window.addEventListener(SESSION_EXPIRED_EVENT, listener);
  return () => window.removeEventListener(SESSION_EXPIRED_EVENT, listener);
}

/**
 * Fetch wrapper that intercepts 401 Unauthorized responses on authenticated endpoints
 * and triggers draft-preserving session expiry handling before teardown.
 */
export async function fetchWithSessionGuard(
  input: RequestInfo | URL,
  init?: RequestInit & { skipSessionGuard?: boolean }
): Promise<Response> {
  const response = await fetch(input, init);
  if (
    response.status === 401 &&
    !init?.skipSessionGuard &&
    typeof window !== "undefined"
  ) {
    const url = typeof input === "string" ? input : input instanceof URL ? input.pathname : input.url;
    if (!url.includes("/api/auth/login") && !url.includes("/api/auth/register")) {
      emitSessionExpired(
        "Your session expired while making this request. Any unsaved form data has been preserved.",
        window.location.pathname + window.location.search
      );
    }
  }
  return response;
}
