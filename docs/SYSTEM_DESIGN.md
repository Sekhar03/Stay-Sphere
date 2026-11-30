# StaySphere — System Design & Frontend Resilience Architecture

This document defines the end-to-end system architecture of **StaySphere**, covering both backend reliability (transactional bed holds, Razorpay HMAC verification, BullMQ outbox workers) and the **10 Core UI States & Resilience Architecture** across public discovery and authenticated portals.

---

## 1. High-Level Architecture

```mermaid
flowchart LR
    U["Client Browser / Capacitor App"] --> G["GlobalUIStateMonitor (Offline, Slow Net, Session Expiry)"]
    G --> UI["Next.js App Router Pages & CoreUIStates"]
    UI --> API["Next.js API Routes (Zod + RBAC + Rate Limit)"]
    API --> DB[("PostgreSQL (Prisma)")]
    API --> Redis[("Redis Cache & BullMQ")]
    API --> Ext["External Services (Razorpay, Google Maps, Media Storage)"]
    Redis --> Worker["Rent Reminder & Outbox Workers"]
```

---

## 2. Core UI States & Frontend Resilience Matrix

Every interactive surface in StaySphere implements a deterministic UI state contract via [`CoreUIStates.tsx`](../src/components/ui/states/CoreUIStates.tsx) so users never encounter blank views, frozen spinners, silent failures, or lost form input.

| # | Core UI State | Component / Hook | Trigger Condition | UX & Recovery Behavior |
|---|---|---|---|---|
| 1 | **Empty State** | `EmptyState` | No records exist yet (e.g. empty shortlist) | Guides user with actionable tips + primary CTA |
| 2 | **Loading State** | `LoadingState` | Initial uncached fetch | Skeleton layout matching final cards + active status bar |
| 3 | **Error State** | `ErrorState` / `error.tsx` | HTTP `>= 400`, runtime exception, or network failure | Clear human-readable cause, optional digest/code, Retry + safe fallback |
| 4 | **Offline State** | `GlobalUIStateMonitor` + `OfflineState` | `navigator.onLine === false` / `offline` event | Non-blocking banner preserves existing view; fallback card offers Retry / Cached view |
| 5 | **Slow Network** | `useSlowLoading` + `SlowNetworkProgress` | Elapsed > `2500ms` or `2g`/`slow-2g`/high RTT | Incremental stages + animated progress bar + Retry/Cancel |
| 6 | **Zero Search Results** | `ZeroSearchResults` | Query/filter returns `0` matches | Shows active filter summary + clickable locality/filter alternatives + Reset |
| 7 | **Permission Denied** | `PermissionDeniedState` | Role mismatch (e.g. non-`SUPER_ADMIN` at `/admin`) | Explains rationale, shows `Required` vs `Current` role, provides recovery routes |
| 8 | **Session Expiry** | `draftStorage` + `useDraftPersistence` | `401` on guarded request or `staysphere:session-expired` | Flushes form drafts to `localStorage` **before** auth teardown + shows resume modal |
| 9 | **Form Validation** | `FormField` + `InlineFieldError` + `validateFieldsWithZod` | Client-side Zod validation failure | Places error directly below exact field (`aria-invalid`, `role="alert"`) + focuses first error |
| 10 | **Success State** | `SuccessState` | Mutation/booking/visit succeeds | Confirms completion with summary metadata + primary next-step CTA |

---

## 3. State Transition Flows

### 3.1 Data Fetching, Slow Network & Offline Degradation

```mermaid
stateDiagram-v2
    [*] --> Loading: Fetch initiated (no cache)
    [*] --> Revalidating: Stale cache hit (render cached)
    Loading --> SlowNetwork: Elapsed >= 2500ms
    SlowNetwork --> Loaded: 200 OK (items > 0)
    Loading --> Loaded: 200 OK (items > 0)
    Loading --> ZeroResults: 200 OK (items == 0 & filters active)
    Loading --> Empty: 200 OK (items == 0 & no filters)
    Loading --> OfflineFallback: !navigator.onLine
    Loading --> Error: Network / 5xx error
    Revalidating --> OfflineBanner: !navigator.onLine (keep cached view)
    OfflineFallback --> Loading: Retry connection
    Error --> Loading: Try again
```

### 3.2 Session Expiry & Draft-Preserving Auth Teardown

```mermaid
sequenceDiagram
    participant Form as Active Form (useDraftPersistence)
    participant Guard as fetchWithSessionGuard
    participant Bus as window (staysphere:session-expired)
    participant Store as localStorage (TTL 24h)
    participant Monitor as GlobalUIStateMonitor

    Form->>Store: Debounced auto-save (350ms)
    Form->>Guard: Submit authenticated request
    Guard-->>Bus: 401 Unauthorized detected -> emitSessionExpired()
    Bus->>Form: Flush latest form state immediately
    Form->>Store: saveDraft(key, latestValue)
    Bus->>Monitor: Open SessionExpiry modal ("draft saved")
    Monitor->>Form: User signs in via /login?redirect=...
    Form->>Store: loadDraft(key) on mount -> DraftRestoredBanner
```

---

## 4. Security, Validation & Reliability Layers

1. **Dual-Layer Validation (Client + Server)**:
   - Client forms validate synchronously with Zod (`validateFieldsWithZod`) for instant exact-field inline feedback (`FormField` / `InlineFieldError`) and `focusFirstInvalidField`.
   - API routes re-validate payloads independently with Zod schemas in `src/lib/validators/`.
2. **RBAC & Permission Boundaries**:
   - Server-side JWT verification (`src/lib/auth/jwt.ts`) and role guards (`src/lib/auth/rbac.ts`).
   - Client-side role mismatches render `PermissionDeniedState` with explicit rationale and safe navigation back to the user's authorized portal.
3. **Transactional & Async Backend Guarantees**:
   - **Bed Reservations**: Prisma transactional isolation prevents double-booking (`src/lib/bookings/bedHoldManager.ts`).
   - **Payments**: Razorpay order creation + HMAC-SHA256 signature verification + webhook reconciliation (`src/lib/payments/`).
   - **Resilience Primitives**: Circuit breaker (`src/lib/circuitBreaker.ts`), rate limiting (`src/lib/rateLimit.ts`), and BullMQ/outbox workers (`src/lib/queue/`).
