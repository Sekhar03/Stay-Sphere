import { describe, it, expect, vi, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { hashPassword, comparePassword, signToken, verifyToken } from "@/lib/auth/jwt";
import { timingSafeSecretMatch } from "@/lib/auth/rbac";
import { generateSignedUrl, verifySignedUrl, readFileBuffer } from "@/lib/media/storage";
import { verifyUpiWebhookSignature, getUpiOrder } from "@/lib/payments/upi-gateway";
import { verifyRazorpaySignature } from "@/lib/payments/razorpay";
import { isSafeHttpOrRelativeUrl, safeUrlSchema } from "@/lib/validators";
import { Role } from "@/lib/constants";

describe("Security Hardening Suite", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe("Password Hashing & JWT Integrity", () => {
    it("hashes passwords with bcrypt (cost 12) and never stores plaintext", async () => {
      const plain = "StrongPass#2026";
      const hash = await hashPassword(plain);

      expect(hash).not.toBe(plain);
      expect(hash).toMatch(/^\$2[ab]\$12\$/);
      expect(await comparePassword(plain, hash)).toBe(true);
      expect(await comparePassword("wrong-password", hash)).toBe(false);
      expect(await comparePassword("", hash)).toBe(false);
    });

    it("enforces HS256 and rejects tampered or alg:none JWT tokens", () => {
      const token = signToken({
        userId: "user-1",
        email: "user@staysphere.in",
        name: "Test User",
        role: Role.CUSTOMER_TENANT,
      });

      const verified = verifyToken(token);
      expect(verified?.userId).toBe("user-1");

      // Tampered payload
      const parts = token.split(".");
      const fakePayload = Buffer.from(
        JSON.stringify({ userId: "user-1", role: Role.SUPER_ADMIN })
      ).toString("base64url");
      expect(verifyToken(`${parts[0]}.${fakePayload}.${parts[2]}`)).toBeNull();

      // alg: none attack
      const noneHeader = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
      expect(verifyToken(`${noneHeader}.${fakePayload}.`)).toBeNull();

      // Signed with wrong secret
      const forged = jwt.sign({ userId: "user-1", role: Role.SUPER_ADMIN }, "wrong-secret", {
        algorithm: "HS256",
      });
      expect(verifyToken(forged)).toBeNull();
    });
  });

  describe("Timing-Safe Secret Matching", () => {
    it("matches identical secrets and rejects mismatched or empty secrets", () => {
      expect(timingSafeSecretMatch("super-secret-token", "super-secret-token")).toBe(true);
      expect(timingSafeSecretMatch("super-secret-tokeN", "super-secret-token")).toBe(false);
      expect(timingSafeSecretMatch("short", "super-secret-token")).toBe(false);
      expect(timingSafeSecretMatch(null, "super-secret-token")).toBe(false);
      expect(timingSafeSecretMatch("anything", undefined)).toBe(false);
    });
  });

  describe("Media Path Traversal & Signed URL Verification", () => {
    it("blocks path traversal and sibling directory escapes", async () => {
      await expect(readFileBuffer("../../.env")).rejects.toThrow(/Path traversal/i);
      await expect(readFileBuffer("../uploads_evil/secret.txt")).rejects.toThrow(/Path traversal/i);
    });

    it("verifies valid signed URLs and safely rejects malformed/expired signatures", () => {
      const signed = generateSignedUrl("private/kyc/u1/doc.webp", 300);
      const url = new URL(`http://localhost${signed}`);
      const key = url.searchParams.get("key")!;
      const expires = Number(url.searchParams.get("expires")!);
      const sig = url.searchParams.get("sig")!;

      expect(verifySignedUrl(key, expires, sig)).toBe(true);
      // Malformed / wrong-length sig must return false instead of throwing RangeError
      expect(verifySignedUrl(key, expires, "short")).toBe(false);
      expect(verifySignedUrl(key, Math.floor(Date.now() / 1000) - 10, sig)).toBe(false);
      expect(verifySignedUrl("private/kyc/other/doc.webp", expires, sig)).toBe(false);
    });
  });

  describe("Production Payment Bypass Guards", () => {
    it("blocks upi_dev_ simulated order verification in production", async () => {
      vi.stubEnv("NODE_ENV", "production");
      await expect(getUpiOrder("upi_dev_free_booking")).rejects.toThrow(/Invalid payment reference/i);
    });

    it("blocks default dev webhook secret in production when UPI_GATEWAY_WEBHOOK_SECRET is unset", () => {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("UPI_GATEWAY_WEBHOOK_SECRET", "");
      const body = JSON.stringify({ event: "order.paid" });
      const now = Math.floor(Date.now() / 1000);
      expect(verifyUpiWebhookSignature(body, `t=${now},v1=${"a".repeat(64)}`)).toBe(false);
    });

    it("blocks simulated_success_signature in Razorpay legacy verifier in production", () => {
      vi.stubEnv("NODE_ENV", "production");
      expect(verifyRazorpaySignature("order_dev_123", "pay_123", "simulated_success_signature")).toBe(false);
    });
  });

  describe("URL & Stored XSS Payload Filtering", () => {
    it("allows safe https/http and single-slash relative URLs while blocking javascript/data/protocol-relative URIs", () => {
      expect(isSafeHttpOrRelativeUrl("https://cdn.staysphere.in/img.webp")).toBe(true);
      expect(isSafeHttpOrRelativeUrl("/uploads/doc.pdf")).toBe(true);
      expect(isSafeHttpOrRelativeUrl("javascript:alert(1)")).toBe(false);
      expect(isSafeHttpOrRelativeUrl("JAVASCRIPT:alert(document.cookie)")).toBe(false);
      expect(isSafeHttpOrRelativeUrl("data:text/html,<script>alert(1)</script>")).toBe(false);
      expect(isSafeHttpOrRelativeUrl("vbscript:msgbox(1)")).toBe(false);
      expect(isSafeHttpOrRelativeUrl("file:///etc/passwd")).toBe(false);
      expect(isSafeHttpOrRelativeUrl("//evil.example.com/phish")).toBe(false);
      expect(safeUrlSchema.safeParse("javascript:alert(1)").success).toBe(false);
    });
  });
});
