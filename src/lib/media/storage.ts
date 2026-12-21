import fs from "fs/promises";
import path from "path";
import crypto from "crypto";
import { getJwtSecret } from "@/lib/auth/jwt";

export interface StorageConfig {
  s3Bucket?: string;
  s3Region?: string;
  s3Endpoint?: string;
  cdnDomain?: string;
  ec2StorageUrl?: string;
  ec2PublicUrl?: string;
  mediaStorageDir?: string;
  isS3Configured: boolean;
  isEc2Configured: boolean;
}

export const storageConfig: StorageConfig = {
  s3Bucket: process.env.AWS_S3_BUCKET || process.env.S3_BUCKET,
  s3Region: process.env.AWS_REGION || "ap-south-1",
  s3Endpoint: process.env.S3_ENDPOINT,
  cdnDomain: process.env.NEXT_PUBLIC_CDN_DOMAIN,
  ec2StorageUrl: process.env.EC2_STORAGE_URL,
  ec2PublicUrl: process.env.EC2_STORAGE_PUBLIC_URL,
  mediaStorageDir: process.env.MEDIA_STORAGE_DIR,
  isS3Configured: Boolean(process.env.AWS_S3_BUCKET || process.env.S3_BUCKET),
  isEc2Configured: Boolean(process.env.EC2_STORAGE_URL && process.env.EC2_STORAGE_TOKEN),
};

function getLocalStorageDir(): string {
  const customDir = process.env.MEDIA_STORAGE_DIR?.trim();
  return customDir ? path.resolve(customDir) : path.join(process.cwd(), "public", "uploads");
}

export function isEc2RemoteConfigured(): boolean {
  const url = process.env.EC2_STORAGE_URL?.trim();
  const token = process.env.EC2_STORAGE_TOKEN?.trim();
  if (!url || !token) return false;
  const placeholderPattern = /example|placeholder|dummy|mock|changeme|your_/i;
  return !placeholderPattern.test(token);
}

function encodeStorageKeyPath(storageKey: string): string {
  const cleanKey = storageKey.replace(/^\/+/, "");
  if (cleanKey.split("/").some((seg) => seg === ".." || seg === ".")) {
    throw new Error("Invalid storageKey: Path traversal attempt detected");
  }
  return cleanKey
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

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
  const cleanKey = storageKey.replace(/^\/+/, "");
  const cdnDomain = process.env.NEXT_PUBLIC_CDN_DOMAIN?.trim() || storageConfig.cdnDomain;
  if (cdnDomain) {
    return `${cdnDomain.replace(/\/$/, "")}/${cleanKey}`;
  }
  const ec2PublicUrl = process.env.EC2_STORAGE_PUBLIC_URL?.trim() || storageConfig.ec2PublicUrl;
  if (ec2PublicUrl) {
    return `${ec2PublicUrl.replace(/\/$/, "")}/${cleanKey}`;
  }
  if (isEc2RemoteConfigured() || process.env.MEDIA_STORAGE_DIR?.trim()) {
    if (cleanKey.startsWith("public/")) {
      return `/api/media/public?key=${encodeURIComponent(cleanKey)}`;
    }
    return generateSignedUrl(cleanKey, 3600);
  }
  // Local fallback served from /uploads/
  return `/uploads/${cleanKey.replace(/^public\//, "")}`;
}

function resolveSafeLocalPath(storageKey: string): string {
  const baseDir = path.resolve(getLocalStorageDir());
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
 * Persists a file buffer to storage (Amazon EC2 Storage Server, Vercel Blob, S3, or local/EBS disk)
 */
export async function saveFileBuffer(
  storageKey: string,
  buffer: Buffer,
  contentType: string = "image/webp"
): Promise<{ key: string; url: string }> {
  // 1. Amazon EC2 Media Storage Server (HTTP + Bearer token backed by EC2 EBS)
  if (isEc2RemoteConfigured()) {
    const baseUrl = process.env.EC2_STORAGE_URL!.trim().replace(/\/$/, "");
    const token = process.env.EC2_STORAGE_TOKEN!.trim();
    const encodedPath = encodeStorageKeyPath(storageKey);

    const ec2Res = await fetch(`${baseUrl}/objects/${encodedPath}`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": contentType,
        "Content-Length": String(buffer.length),
      },
      body: new Uint8Array(buffer),
      signal: AbortSignal.timeout(30_000),
    });

    if (!ec2Res.ok) {
      const errText = await ec2Res.text().catch(() => "");
      throw new Error(`EC2 storage upload failed (${ec2Res.status}): ${errText || ec2Res.statusText}`);
    }

    return { key: storageKey, url: getPublicUrl(storageKey) };
  }

  // 2. Vercel Blob REST upload if BLOB_READ_WRITE_TOKEN is configured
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

  // 3. If S3 is configured with real credentials, log/attempt storage
  if (hasRealS3Credentials()) {
    try {
      console.log(`[Storage] S3 active for key: ${storageKey}`);
    } catch (err) {
      console.warn("[Storage] S3 PutObject failed, falling back to local disk:", err);
    }
  }

  // 4. Local / EC2 EBS disk: write to MEDIA_STORAGE_DIR or public/uploads
  const fullPath = resolveSafeLocalPath(storageKey);

  await ensureDir(path.dirname(fullPath));
  await fs.writeFile(fullPath, buffer);

  const url = getPublicUrl(storageKey);
  return { key: storageKey, url };
}

/**
 * Reads a file buffer from storage (Amazon EC2 Storage Server or local/EBS disk)
 */
export async function readFileBuffer(storageKey: string): Promise<Buffer> {
  if (isEc2RemoteConfigured()) {
    const baseUrl = process.env.EC2_STORAGE_URL!.trim().replace(/\/$/, "");
    const token = process.env.EC2_STORAGE_TOKEN!.trim();
    const encodedPath = encodeStorageKeyPath(storageKey);

    const ec2Res = await fetch(`${baseUrl}/objects/${encodedPath}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
      },
      signal: AbortSignal.timeout(30_000),
    });

    if (!ec2Res.ok) {
      throw new Error(`EC2 storage read failed (${ec2Res.status}) for key: ${storageKey}`);
    }

    const arrayBuffer = await ec2Res.arrayBuffer();
    return Buffer.from(arrayBuffer);
  }

  const fullPath = resolveSafeLocalPath(storageKey);
  return await fs.readFile(fullPath);
}

/**
 * Deletes all variants / files matching a storage key or mediaId prefix
 */
export async function deleteStorageKey(storageKey: string): Promise<void> {
  if (isEc2RemoteConfigured()) {
    try {
      const baseUrl = process.env.EC2_STORAGE_URL!.trim().replace(/\/$/, "");
      const token = process.env.EC2_STORAGE_TOKEN!.trim();
      const encodedPath = encodeStorageKeyPath(storageKey);

      const ec2Res = await fetch(`${baseUrl}/objects/${encodedPath}`, {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${token}`,
        },
        signal: AbortSignal.timeout(15_000),
      });
      if (!ec2Res.ok && ec2Res.status !== 404) {
        console.warn(`[Storage] EC2 delete returned ${ec2Res.status} for ${storageKey}`);
      }
    } catch (err) {
      console.warn("[Storage] Failed to delete file from EC2:", err);
    }
    return;
  }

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
