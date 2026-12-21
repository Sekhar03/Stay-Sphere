import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { NextRequest } from "next/server";
import {
  saveFileBuffer,
  readFileBuffer,
  deleteStorageKey,
  getPublicUrl,
  isEc2RemoteConfigured,
} from "@/lib/media/storage";
import { GET as getPublicMedia } from "@/app/api/media/public/route";

describe("Amazon EC2 Media & Document Storage", () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.EC2_STORAGE_URL;
    delete process.env.EC2_STORAGE_TOKEN;
    delete process.env.EC2_STORAGE_PUBLIC_URL;
    delete process.env.NEXT_PUBLIC_CDN_DOMAIN;
    delete process.env.MEDIA_STORAGE_DIR;
    delete process.env.BLOB_READ_WRITE_TOKEN;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("uploads, reads, and deletes objects on remote EC2 storage server with Bearer auth", async () => {
    process.env.EC2_STORAGE_URL = "https://ec2-media.staysphere.test/";
    process.env.EC2_STORAGE_TOKEN = "live_ec2_secret_token_987654321";

    expect(isEc2RemoteConfigured()).toBe(true);

    const payload = Buffer.from("fake-webp-bytes");
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      expect((init?.headers as Record<string, string>)?.Authorization).toBe(
        "Bearer live_ec2_secret_token_987654321"
      );

      if (init?.method === "PUT") {
        expect(target).toBe(
          "https://ec2-media.staysphere.test/objects/public/properties/prop1/m1/medium.webp"
        );
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (init?.method === "GET") {
        return new Response(payload, { status: 200 });
      }
      if (init?.method === "DELETE") {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    });

    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const saved = await saveFileBuffer(
      "public/properties/prop1/m1/medium.webp",
      payload,
      "image/webp"
    );
    expect(saved.key).toBe("public/properties/prop1/m1/medium.webp");
    expect(saved.url).toBe(
      "/api/media/public?key=public%2Fproperties%2Fprop1%2Fm1%2Fmedium.webp"
    );

    const readBack = await readFileBuffer("public/properties/prop1/m1/medium.webp");
    expect(readBack.equals(payload)).toBe(true);

    await deleteStorageKey("public/properties/prop1/m1/medium.webp");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("uses EC2_STORAGE_PUBLIC_URL when configured for public assets", () => {
    process.env.EC2_STORAGE_URL = "https://ec2-media.staysphere.test";
    process.env.EC2_STORAGE_TOKEN = "live_ec2_secret_token_987654321";
    process.env.EC2_STORAGE_PUBLIC_URL = "https://cdn-ec2.staysphere.test/objects";

    expect(getPublicUrl("public/properties/p1/img.webp")).toBe(
      "https://cdn-ec2.staysphere.test/objects/public/properties/p1/img.webp"
    );
  });

  it("rejects path traversal in storage keys", async () => {
    process.env.EC2_STORAGE_URL = "https://ec2-media.staysphere.test";
    process.env.EC2_STORAGE_TOKEN = "live_ec2_secret_token_987654321";

    await expect(
      saveFileBuffer("public/../private/secret.pdf", Buffer.from("x"), "application/pdf")
    ).rejects.toThrow(/Path traversal/i);
  });

  it("supports persistent MEDIA_STORAGE_DIR for self-hosted EC2 EBS mounts", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "staysphere-ebs-"));
    process.env.MEDIA_STORAGE_DIR = tmpDir;

    try {
      const docBytes = Buffer.from("%PDF-1.4\ntest-document");
      const saved = await saveFileBuffer(
        "uploads/documents/u1/doc_1.pdf",
        docBytes,
        "application/pdf"
      );
      expect(saved.key).toBe("uploads/documents/u1/doc_1.pdf");

      const readBack = await readFileBuffer("uploads/documents/u1/doc_1.pdf");
      expect(readBack.equals(docBytes)).toBe(true);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("blocks private keys and serves public keys in GET /api/media/public", async () => {
    const forbiddenReq = new NextRequest(
      "http://localhost:3000/api/media/public?key=private/kyc/u1/aadhaar.webp"
    );
    const forbiddenRes = await getPublicMedia(forbiddenReq);
    expect(forbiddenRes.status).toBe(403);

    const traversalReq = new NextRequest(
      "http://localhost:3000/api/media/public?key=public/../../etc/passwd"
    );
    const traversalRes = await getPublicMedia(traversalReq);
    expect(traversalRes.status).toBe(403);

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "staysphere-public-"));
    process.env.MEDIA_STORAGE_DIR = tmpDir;

    try {
      const imgBytes = Buffer.from("webp-image-data");
      await saveFileBuffer("public/properties/p1/cover.webp", imgBytes, "image/webp");

      const okReq = new NextRequest(
        "http://localhost:3000/api/media/public?key=public%2Fproperties%2Fp1%2Fcover.webp"
      );
      const okRes = await getPublicMedia(okReq);
      expect(okRes.status).toBe(200);
      expect(okRes.headers.get("content-type")).toBe("image/webp");
      const body = Buffer.from(await okRes.arrayBuffer());
      expect(body.equals(imgBytes)).toBe(true);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
