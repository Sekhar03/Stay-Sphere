export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from "next/server";
import { saveFileBuffer, isReadOnlyFilesystemError } from "@/lib/media/storage";
import { requireAuth } from "@/lib/auth/rbac";
import prisma from "@/lib/db/prisma";

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15MB
const ALLOWED_UPLOAD_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "application/pdf",
]);

export async function PUT(req: NextRequest) {
  try {
    const auth = await requireAuth();
    if ("errorResponse" in auth) return auth.errorResponse;
    const session = auth.user;

    const { searchParams } = new URL(req.url);
    const key = searchParams.get("key");
    const mediaId = searchParams.get("mediaId");

    if (!key || !mediaId) {
      return NextResponse.json(
        { error: "Missing required query parameters: key and mediaId" },
        { status: 400 }
      );
    }

    // Verify media belongs to user and matches preallocated storage key (prevents arbitrary file overwrite)
    const mediaRecord = await prisma.media.findUnique({
      where: { id: mediaId },
    });

    if (!mediaRecord || mediaRecord.ownerUserId !== session.userId) {
      return NextResponse.json(
        { error: "Forbidden: Media record does not exist or access is denied" },
        { status: 403 }
      );
    }

    if (mediaRecord.storageKey !== key) {
      return NextResponse.json(
        { error: "Invalid storage key for allocated mediaId" },
        { status: 400 }
      );
    }

    const contentLength = Number(req.headers.get("content-length") || "0");
    if (contentLength > MAX_UPLOAD_BYTES) {
      return NextResponse.json({ error: "Upload exceeds 15MB limit" }, { status: 413 });
    }

    const contentType = (req.headers.get("content-type") || "image/webp").split(";")[0].trim();
    if (!ALLOWED_UPLOAD_TYPES.has(contentType)) {
      return NextResponse.json({ error: "Unsupported media Content-Type" }, { status: 400 });
    }

    const arrayBuffer = await req.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    if (buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) {
      return NextResponse.json(
        { error: "Upload size must be between 1 byte and 15MB" },
        { status: 400 }
      );
    }

    try {
      await saveFileBuffer(key, buffer, contentType);
    } catch (storageErr) {
      if (!isReadOnlyFilesystemError(storageErr) && !process.env.VERCEL) {
        throw storageErr;
      }
      await prisma.media.update({
        where: { id: mediaId },
        data: {
          variants: JSON.stringify({
            inlineRaw: {
              mimeType: contentType,
              base64: buffer.toString("base64"),
            },
          }),
        },
      });
    }

    return NextResponse.json({
      success: true,
      mediaId,
      storageKey: key,
      bytes: buffer.length,
      message: "Direct file stream written successfully",
    });
  } catch (error: any) {
    console.error("Direct upload stream error:", error);
    return NextResponse.json(
      { error: "Failed to process upload stream" },
      { status: 500 }
    );
  }
}
