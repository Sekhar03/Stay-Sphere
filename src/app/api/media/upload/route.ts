export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/jwt";
import { saveFileBuffer } from "@/lib/media/storage";
import { enforceRateLimit } from "@/lib/rateLimit";
import prisma from "@/lib/db/prisma";
import crypto from "crypto";

const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "application/pdf",
]);

const ALLOWED_PURPOSES = new Set([
  "KYC",
  "PROPERTY_PHOTO",
  "PROPERTY_DOCUMENT",
  "AGREEMENT",
  "PANORAMA",
  "TICKET",
  "PROFILE",
]);

const MAX_FILE_SIZE = 15 * 1024 * 1024; // 15MB

function hasValidMagicBytes(buf: Buffer, mimeType: string): boolean {
  if (buf.length < 12) return false;
  if (mimeType === "application/pdf") {
    return buf.subarray(0, 5).toString("ascii") === "%PDF-";
  }
  if (mimeType === "image/jpeg") {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mimeType === "image/png") {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (mimeType === "image/webp") {
    return (
      buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      buf.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  if (mimeType === "image/heic" || mimeType === "image/heif") {
    return buf.subarray(4, 8).toString("ascii") === "ftyp";
  }
  return false;
}

export async function POST(req: NextRequest) {
  try {
    const rateLimited = await enforceRateLimit(req, "media:upload", 15, 60);
    if (rateLimited) return rateLimited;

    const session = await getServerSession().catch(() => null);

    const formData = await req.formData();
    const file = formData.get("file") as File | null;
    const rawPurpose = String(formData.get("purpose") || "KYC").toUpperCase();
    const purpose = ALLOWED_PURPOSES.has(rawPurpose) ? rawPurpose : "KYC";

    if (!file) {
      return NextResponse.json({ error: "No file uploaded" }, { status: 400 });
    }

    if (file.size === 0 || file.size > MAX_FILE_SIZE) {
      return NextResponse.json(
        { error: "File size must be between 1 byte and 15MB." },
        { status: 400 }
      );
    }

    const mimeType = file.type || "application/octet-stream";
    if (!ALLOWED_MIME_TYPES.has(mimeType)) {
      return NextResponse.json(
        {
          error:
            "Invalid file format. Please upload PDF, JPG, PNG, or WebP documents.",
        },
        { status: 400 }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    if (buffer.length > MAX_FILE_SIZE || !hasValidMagicBytes(buffer, mimeType)) {
      return NextResponse.json(
        { error: "File contents do not match an allowed PDF or image format." },
        { status: 400 }
      );
    }

    const hash = crypto.createHash("sha256").update(buffer).digest("hex");
    const mediaId = "doc_" + crypto.randomUUID().replace(/-/g, "").slice(0, 16);

    const extMap: Record<string, string> = {
      "application/pdf": "pdf",
      "image/jpeg": "jpg",
      "image/png": "png",
      "image/webp": "webp",
      "image/heic": "heic",
      "image/heif": "heif",
    };
    const ext = extMap[mimeType] || "bin";

    const userId = session?.userId || "anonymous";
    const storageKey = `uploads/documents/${userId}/${mediaId}-${hash.slice(0, 8)}.${ext}`;

    const { url } = await saveFileBuffer(storageKey, buffer, mimeType);

    if (session?.userId) {
      try {
        await prisma.media.create({
          data: {
            id: mediaId,
            ownerUserId: session.userId,
            purpose,
            visibility: "PRIVATE",
            status: "READY",
            sha256: hash,
            storageKey,
            url,
            bytes: buffer.length,
          },
        });
      } catch (dbErr) {
        console.warn("Media DB record creation skipped:", dbErr);
      }
    }

    return NextResponse.json({
      success: true,
      url,
      mediaId,
      filename: file.name,
      size: file.size,
      mimeType,
    });
  } catch (error: any) {
    console.error("Document upload failed:", error);
    return NextResponse.json(
      { error: "Failed to upload document" },
      { status: 500 }
    );
  }
}
