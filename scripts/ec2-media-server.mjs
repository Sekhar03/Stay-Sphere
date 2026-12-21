#!/usr/bin/env node
/**
 * StaySphere Amazon EC2 Media & Document Storage Server
 *
 * Lightweight, zero-dependency HTTP object store backed by an EC2 EBS volume.
 *
 * Environment variables:
 *   EC2_STORAGE_TOKEN      (required) Shared bearer secret matching the Next.js app
 *   EC2_MEDIA_DIR          (optional) Storage root directory (default: /var/lib/staysphere/media)
 *   EC2_MEDIA_PORT         (optional) Listen port (default: 4000)
 *   EC2_MEDIA_HOST         (optional) Bind host (default: 0.0.0.0)
 *   EC2_MAX_UPLOAD_MB      (optional) Max upload size in MB (default: 25)
 *   EC2_ALLOW_PUBLIC_GET   (optional) Set to "true" to allow unauthenticated GET for /objects/public/...
 */

import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

const PORT = Number(process.env.EC2_MEDIA_PORT || 4000);
const HOST = process.env.EC2_MEDIA_HOST || "0.0.0.0";
const STORAGE_ROOT = path.resolve(process.env.EC2_MEDIA_DIR || "/var/lib/staysphere/media");
const STORAGE_TOKEN = (process.env.EC2_STORAGE_TOKEN || "").trim();
const MAX_BYTES = Number(process.env.EC2_MAX_UPLOAD_MB || 25) * 1024 * 1024;
const ALLOW_PUBLIC_GET = process.env.EC2_ALLOW_PUBLIC_GET === "true";

if (!STORAGE_TOKEN) {
  console.error("[EC2 Media Server] FATAL: EC2_STORAGE_TOKEN environment variable is required.");
  process.exit(1);
}

const MIME_MAP = {
  webp: "image/webp",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  heic: "image/heic",
  heif: "image/heif",
  pdf: "application/pdf",
};

function isAuthorized(req) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) return false;
  const provided = header.slice(7).trim();
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(STORAGE_TOKEN, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function resolveObjectPath(urlPath) {
  if (!urlPath.startsWith("/objects/")) return null;
  const rawRelative = urlPath.slice("/objects/".length);
  const decodedSegments = rawRelative
    .split("/")
    .filter(Boolean)
    .map((seg) => decodeURIComponent(seg));

  if (
    decodedSegments.length === 0 ||
    decodedSegments.some((seg) => seg === "." || seg === ".." || seg.includes("\\") || seg.includes("\0"))
  ) {
    return null;
  }

  const relativeKey = decodedSegments.join("/");
  const fullPath = path.resolve(STORAGE_ROOT, relativeKey);
  if (fullPath !== STORAGE_ROOT && !fullPath.startsWith(STORAGE_ROOT + path.sep)) {
    return null;
  }
  return { relativeKey, fullPath };
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

async function readRequestBody(req, maxBytes) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const err = new Error("Payload too large");
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

await fs.mkdir(STORAGE_ROOT, { recursive: true });

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = reqUrl.pathname;

    if (req.method === "GET" && pathname === "/health") {
      return sendJson(res, 200, {
        ok: true,
        service: "staysphere-ec2-media",
        storageRoot: STORAGE_ROOT,
        uptimeSeconds: Math.round(process.uptime()),
      });
    }

    const resolved = resolveObjectPath(pathname);
    if (!resolved) {
      return sendJson(res, 400, { error: "Invalid object path" });
    }

    const isPublicObject = resolved.relativeKey.startsWith("public/");
    const publicGetAllowed = req.method === "GET" && ALLOW_PUBLIC_GET && isPublicObject;

    if (!publicGetAllowed && !isAuthorized(req)) {
      return sendJson(res, 401, { error: "Unauthorized" });
    }

    if (req.method === "PUT") {
      const contentLength = Number(req.headers["content-length"] || "0");
      if (contentLength > MAX_BYTES) {
        return sendJson(res, 413, { error: "Upload exceeds maximum size limit" });
      }
      const buffer = await readRequestBody(req, MAX_BYTES);
      await fs.mkdir(path.dirname(resolved.fullPath), { recursive: true });
      const tmpPath = `${resolved.fullPath}.${crypto.randomUUID()}.tmp`;
      await fs.writeFile(tmpPath, buffer);
      await fs.rename(tmpPath, resolved.fullPath);
      return sendJson(res, 200, {
        ok: true,
        key: resolved.relativeKey,
        bytes: buffer.length,
      });
    }

    if (req.method === "GET") {
      let data;
      try {
        data = await fs.readFile(resolved.fullPath);
      } catch (err) {
        if (err.code === "ENOENT") {
          return sendJson(res, 404, { error: "Object not found" });
        }
        throw err;
      }

      const ext = resolved.relativeKey.split(".").pop()?.toLowerCase() || "";
      const contentType = MIME_MAP[ext] || "application/octet-stream";
      res.writeHead(200, {
        "Content-Type": contentType,
        "Content-Length": data.length,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": isPublicObject ? "public, max-age=31536000, immutable" : "private, no-store",
      });
      res.end(data);
      return;
    }

    if (req.method === "DELETE") {
      try {
        await fs.unlink(resolved.fullPath);
      } catch (err) {
        if (err.code !== "ENOENT") throw err;
      }
      return sendJson(res, 200, { ok: true, deleted: resolved.relativeKey });
    }

    return sendJson(res, 405, { error: "Method not allowed" });
  } catch (err) {
    const status = err?.statusCode || 500;
    console.error("[EC2 Media Server] Request error:", err);
    return sendJson(res, status, { error: err?.message || "Internal server error" });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[EC2 Media Server] Listening on http://${HOST}:${PORT} -> ${STORAGE_ROOT}`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    console.log(`[EC2 Media Server] Received ${signal}, shutting down...`);
    server.close(() => process.exit(0));
  });
}
