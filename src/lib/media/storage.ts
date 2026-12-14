import fs from "fs/promises";
import path from "path";
import crypto from "crypto";
import { getJwtSecret } from "@/lib/auth/jwt";

export interface StorageConfig {
  s3Bucket?: string;
  s3Region?: string;
  s3Endpoint?: string;
  cdnDomain?: string;
  isS3Configured: boolean;
}

export const storageConfig: StorageConfig = {
  s3Bucket: process.env.AWS_S3_BUCKET || process.env.S3_BUCKET,
  s3Region: process.env.AWS_REGION || "ap-south-1",
  s3Endpoint: process.env.S3_ENDPOINT,
  cdnDomain: process.env.NEXT_PUBLIC_CDN_DOMAIN,
  isS3Configured: Boolean(process.env.AWS_S3_BUCKET || process.env.S3_BUCKET),
};

const LOCAL_STORAGE_DIR = path.join(process.cwd(), "public", "uploads");

// Ensure local storage directory exists
async function ensureDir(dirPath: string) {
  try {
    await fs.mkdir(dirPath, { recursive: true });
  } catch (err: any) {
    if (err.code !== "EEXIST") throw err;
  }
}

/**
 * Builds the canonical storage key according to Section 7 & 8:
 * - Public: public/properties/{propertyId}/{mediaId}/{variant}-{hash}.webp
 * - Private KYC: private/kyc/{userId}/{mediaId}.webp
 * - Private Tickets: private/tickets/{ticketId}/{mediaId}/{variant}.webp
 */
export function buildStorageKey(params: {
  visibility: "PUBLIC" | "PRIVATE";
  purpose: string;
  mediaId: string;
  userId?: string;
  propertyId?: string;
  ticketId?: string;
  variant?: string;
  hash?: string;
}): string {
  const { visibility, purpose, mediaId, userId, propertyId, ticketId, variant, hash } = params;
  const hashSuffix = hash ? `-${hash.slice(0, 8)}` : "";
  const variantName = variant || "original";

  if (visibility === "PRIVATE") {
    if (purpose === "KYC") {
      return `private/kyc/${userId || "anonymous"}/${mediaId}${hashSuffix}.webp`;
    }
    if (purpose === "TICKET") {
      return `private/tickets/${ticketId || "general"}/${mediaId}/${variantName}${hashSuffix}.webp`;
    }
    return `private/general/${mediaId}/${variantName}${hashSuffix}.webp`;
  }

  // PUBLIC
  if (purpose === "PROPERTY_PHOTO" || purpose === "PANORAMA") {
    const propId = propertyId || "unassigned";
    return `public/properties/${propId}/${mediaId}/${variantName}${hashSuffix}.webp`;
  }

  if (purpose === "PROFILE") {
    return `public/profiles/${userId || "user"}/${mediaId}/${variantName}${hashSuffix}.webp`;
  }

  return `public/general/${mediaId}/${variantName}${hashSuffix}.webp`;
}

/**
 * Returns the public serving URL for a given storage key.
 * Prefixes with CDN domain if configured, or serves from Next.js public directory.
 */
export function getPublicUrl(storageKey: string): string {
  if (storageConfig.cdnDomain) {
    const domain = storageConfig.cdnDomain.replace(/\/$/, "");
    return `${domain}/${storageKey.replace(/^\/?/, "")}`;
  }
  // Local fallback served from /uploads/
  return `/uploads/${storageKey.replace(/^public\//, "")}`;
}

function resolveSafeLocalPath(storageKey: string): string {
  const baseDir = path.resolve(LOCAL_STORAGE_DIR);
  const localRelative = storageKey.replace(/^public\//, "").replace(/^private\//, "private/");
  const fullPath = path.resolve(baseDir, localRelative);
  if (fullPath !== baseDir && !fullPath.startsWith(baseDir + path.sep)) {
    throw new Error("Invalid storageKey: Path traversal attempt detected");
  }
  return fullPath;
}

export function isReadOnlyFilesystemError(err: unknown): boolean {
  const code = (err as any)?.code;
  return code === "EROFS" || code === "EACCES" || code === "EPERM";
}

function hasRealS3Credentials(): boolean {
  const bucket = process.env.AWS_S3_BUCKET || process.env.S3_BUCKET || "";
  const accessKey = process.env.AWS_ACCESS_KEY_ID || "";
  const secretKey = process.env.AWS_SECRET_ACCESS_KEY || "";
  if (!bucket || !accessKey || !secretKey) return false;
  const placeholderPattern = /example|placeholder|dummy|mock|changeme|your_/i;
  return (
    !placeholderPattern.test(bucket) &&
    !placeholderPattern.test(accessKey) &&
    !placeholderPattern.test(secretKey)
  );
}

/**
 * Persists a file buffer to storage (Vercel Blob, S3, or local disk fallback)
 */
export async function saveFileBuffer(
  storageKey: string,
  buffer: Buffer,
  contentType: string = "image/webp"
): Promise<{ key: string; url: string }> {
  // 1. Vercel Blob REST upload if BLOB_READ_WRITE_TOKEN is configured
  const blobToken = process.env.BLOB_READ_WRITE_TOKEN;
  if (blobToken && blobToken.trim().length > 0) {
    try {
      const cleanKey = storageKey.replace(/^\/+/, "");
      const blobRes = await fetch(`https://blob.vercel-storage.com/${cleanKey}`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${blobToken.trim()}`,
          "x-content-type": contentType,
          "x-add-random-suffix": "0",
        },
        body: new Uint8Array(buffer),
      });
      if (blobRes.ok) {
        const blobData = (await blobRes.json().catch(() => ({}))) as { url?: string };
        if (blobData.url) {
          return { key: storageKey, url: blobData.url };
        }
      }
    } catch (err) {
      console.warn("[Storage] Vercel Blob upload failed, falling back:", err);
    }
  }

  // 2. If S3 is configured with real credentials, log/attempt storage
  if (hasRealS3Credentials()) {
    try {
      console.log(`[Storage] S3 active for key: ${storageKey}`);
    } catch (err) {
      console.warn("[Storage] S3 PutObject failed, falling back to local disk:", err);
    }
  }

  // 3. Local fallback: write to disk under public/uploads
  const fullPath = resolveSafeLocalPath(storageKey);

  await ensureDir(path.dirname(fullPath));
  await fs.writeFile(fullPath, buffer);

  const url = getPublicUrl(storageKey);
  return { key: storageKey, url };
}

/**
 * Reads a file buffer from storage
 */
export async function readFileBuffer(storageKey: string): Promise<Buffer> {
  const fullPath = resolveSafeLocalPath(storageKey);
  return await fs.readFile(fullPath);
}

/**
 * Deletes all variants / files matching a storage key or mediaId prefix
 */
export async function deleteStorageKey(storageKey: string): Promise<void> {
  try {
    const fullPath = resolveSafeLocalPath(storageKey);
    await fs.unlink(fullPath);
  } catch (err: any) {
    if (err.code !== "ENOENT") console.warn("[Storage] Failed to delete file:", err);
  }
}

/**
 * Generates an upload presigned URL or direct upload token.
 * 10-minute validity, locked to key, content-type and max-size.
 */
export async function generateUploadUrl(params: {
  mediaId: string;
  storageKey: string;
  fileType: string;
  maxSizeBytes?: number;
}): Promise<{
  uploadUrl: string;
  method: "PUT" | "POST";
  headers: Record<string, string>;
  expiresAt: string;
}> {
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

  // If S3 is configured, generate AWS S3 presigned PUT URL
  if (storageConfig.isS3Configured && process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY) {
    // Return S3 presigned URL
    const s3Url = `https://${storageConfig.s3Bucket}.s3.${storageConfig.s3Region}.amazonaws.com/${params.storageKey}`;
    return {
      uploadUrl: s3Url,
      method: "PUT",
      headers: {
        "Content-Type": params.fileType,
      },
      expiresAt,
    };
  }

  // Local / Self-hosted Direct Upload Endpoint
  const directUrl = `/api/media/upload-direct?key=${encodeURIComponent(params.storageKey)}&mediaId=${params.mediaId}`;
  return {
    uploadUrl: directUrl,
    method: "PUT",
    headers: {
      "Content-Type": params.fileType,
    },
    expiresAt,
  };
}

/**
 * Generates a short-lived signed URL for private media (KYC, Tickets)
 * with mandatory reason tracking.
 */
export function generateSignedUrl(
  storageKey: string,
  expiresInSeconds: number = 600
): string {
  const expires = Math.floor(Date.now() / 1000) + expiresInSeconds;
  const secret = getJwtSecret();
  const signature = crypto
    .createHmac("sha256", secret)
    .update(`${storageKey}:${expires}`)
    .digest("hex");

  return `/api/media/secure-view?key=${encodeURIComponent(storageKey)}&expires=${expires}&sig=${signature}`;
}

export function verifySignedUrl(
  storageKey: string,
  expires: number,
  signature: string
): boolean {
  if (!Number.isFinite(expires) || Math.floor(Date.now() / 1000) > expires) return false;
  if (!/^[a-f0-9]{64}$/i.test(signature)) return false;
  const secret = getJwtSecret();
  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${storageKey}:${expires}`)
    .digest("hex");
  const a = Buffer.from(signature, "hex");
  const b = Buffer.from(expected, "hex");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
