import { describe, it, expect, beforeEach, vi } from "vitest";
import { z } from "zod";
import {
  clearDraft,
  emitSessionExpired,
  listActiveDraftKeys,
  loadDraft,
  onSessionExpired,
  saveDraft,
} from "@/lib/ui/draftStorage";
import { validateFieldsWithZod } from "@/lib/ui/formValidation";

class MemoryStorage implements Storage {
  private store = new Map<string, string>();
  get length() {
    return this.store.size;
  }
  clear(): void {
    this.store.clear();
  }
  getItem(key: string): string | null {
    return this.store.has(key) ? this.store.get(key)! : null;
  }
  key(index: number): string | null {
    return Array.from(this.store.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
}

describe("Core UI States — Draft Persistence & Session Expiry", () => {
  beforeEach(() => {
    const storage = new MemoryStorage();
    const target = new EventTarget();
    (globalThis as any).window = Object.assign(target, {
      localStorage: storage,
      location: { pathname: "/properties/pg-1", search: "" },
    });
  });

  it("saves, loads, lists, and clears form drafts", () => {
    const ok = saveDraft("schedule-visit:pg-1", { name: "Aarav", phone: "9876543210" });
    expect(ok).toBe(true);

    const loaded = loadDraft<{ name: string; phone: string }>("schedule-visit:pg-1");
    expect(loaded?.data).toEqual({ name: "Aarav", phone: "9876543210" });
    expect(listActiveDraftKeys()).toEqual(["schedule-visit:pg-1"]);

    clearDraft("schedule-visit:pg-1");
    expect(loadDraft("schedule-visit:pg-1")).toBeNull();
    expect(listActiveDraftKeys()).toEqual([]);
  });

  it("expires stale drafts automatically", () => {
    saveDraft("expired-draft", { note: "old" }, -1000);
    expect(loadDraft("expired-draft")).toBeNull();
  });

  it("emits session-expired event with active draft keys before auth teardown", () => {
    saveDraft("owner-property-form", { name: "Sunrise Residency" });
    const handler = vi.fn();
    const unsubscribe = onSessionExpired(handler);

    emitSessionExpired("Token expired", "/owner/properties/new");

    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0][0]).toMatchObject({
      reason: "Token expired",
      redirectTo: "/owner/properties/new",
      savedDraftKeys: ["owner-property-form"],
    });

    unsubscribe();
  });
});

describe("Core UI States — Inline Form Validation", () => {
  const schema = z.object({
    name: z.string().trim().min(2, "Name too short"),
    phone: z.string().regex(/^[6-9]\d{9}$/, "Invalid mobile number"),
    email: z.string().email("Invalid email").or(z.literal("")),
  });

  it("maps Zod errors to exact field keys for inline placement", () => {
    const result = validateFieldsWithZod(schema, {
      name: "A",
      phone: "123",
      email: "bad-email",
    });

    expect(result.success).toBe(false);
    expect(result.fieldErrors).toEqual({
      name: "Name too short",
      phone: "Invalid mobile number",
      email: "Invalid email",
    });
  });

  it("returns success and parsed data when valid", () => {
    const result = validateFieldsWithZod(schema, {
      name: "Priya Das",
      phone: "9876543210",
      email: "",
    });

    expect(result.success).toBe(true);
    expect(result.fieldErrors).toEqual({});
    expect(result.data).toEqual({
      name: "Priya Das",
      phone: "9876543210",
      email: "",
    });
  });
});
