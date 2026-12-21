export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/jwt";
import { saveFileBuffer, isReadOnlyFilesystemError, isEc2RemoteConfigured } from "@/lib/media/storage";
import { processServerImage } from "@/lib/media/serverCompressor";
import type { MediaKind } from "@/lib/media/compress";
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

const EXT_TO_MIME: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
};

function detectMimeFromMagicBytes(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf.subarray(0, 5).toString("ascii") === "%PDF-") return "application/pdf";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  if (
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  if (buf.subarray(4, 8).toString("ascii") === "ftyp") return "image/heic";
  return null;
}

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

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    if (buffer.length > MAX_FILE_SIZE) {
      return NextResponse.json(
        { error: "File size must be between 1 byte and 15MB." },
        { status: 400 }
      );
    }

    let mimeType = (file.type || "").toLowerCase().trim();
    if (mimeType === "image/jpg") mimeType = "image/jpeg";
    if (mimeType === "image/x-png") mimeType = "image/png";
    if (!mimeType || mimeType === "application/octet-stream") {
      const extFromName = file.name?.split(".").pop()?.toLowerCase() || "";
      mimeType = detectMimeFromMagicBytes(buffer) || EXT_TO_MIME[extFromName] || mimeType;
    }

    if (!ALLOWED_MIME_TYPES.has(mimeType)) {
      return NextResponse.json(
        {
          error:
            "Invalid file format. Please upload PDF, JPG, PNG, or WebP documents.",
        },
        { status: 400 }
      );
    }

    if (!hasValidMagicBytes(buffer, mimeType)) {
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
    const isPublicPurpose = purpose === "PROPERTY_PHOTO" || purpose === "PANORAMA" || purpose === "PROFILE";
    const storageKey = isPublicPurpose
      ? `public/uploads/${userId}/${mediaId}-${hash.slice(0, 8)}.${ext}`
      : `uploads/documents/${userId}/${mediaId}-${hash.slice(0, 8)}.${ext}`;
    const ec2Active = isEc2RemoteConfigured() || Boolean(process.env.MEDIA_STORAGE_DIR?.trim());

    let finalUrl = `/api/media/file/${mediaId}`;
    let storedInDbInline = false;
    let generatedBlurData: string | undefined;
    let generatedWidth: number | undefined;
    let generatedHeight: number | undefined;
    let variantsMeta: Record<string, any> | undefined;

    try {
      const saved = await saveFileBuffer(storageKey, buffer, mimeType);
      // For private documents stored on EC2/EBS, always serve via authenticated /api/media/file/[id]
      finalUrl = isPublicPurpose || !ec2Active ? saved.url : `/api/media/file/${mediaId}`;

      // Opportunistically generate responsive WebP variants + blurData for real image uploads
      if (mimeType.startsWith("image/")) {
        try {
          const kindMap: Record<string, MediaKind> = {
            PROPERTY_PHOTO: "PHOTO",
            PANORAMA: "PANORAMA",
            PROFILE: "PROFILE",
            KYC: "KYC",
            TICKET: "TICKET",
          };
          const processed = await processServerImage(buffer, kindMap[purpose] || "PHOTO");
          generatedBlurData = processed.blurData;
          generatedWidth = processed.width;
          generatedHeight = processed.height;
          variantsMeta = {};

          const baseKeyPrefix = storageKey.replace(/\.[^/.]+$/, "");
          for (const [vName, vData] of Object.entries(processed.variants)) {
            const vKey = `${baseKeyPrefix}-${vName}.webp`;
            const vSaved = await saveFileBuffer(vKey, vData.buffer, vData.contentType);
            variantsMeta[vName] = {
              key: vSaved.key,
              url: isPublicPurpose || !ec2Active ? vSaved.url : `/api/media/file/${mediaId}?variant=${encodeURIComponent(vName)}`,
              width: vData.width,
              height: vData.height,
              bytes: vData.bytes,
            };
          }
          if (variantsMeta.medium?.url && isPublicPurpose) {
            finalUrl = variantsMeta.medium.url;
          }
        } catch {
          // Non-fatal: keep the validated original image if Sharp cannot decode synthetic/HEIC bytes
          variantsMeta = undefined;
        }
      }
    } catch (storageErr) {
      if (!isReadOnlyFilesystemError(storageErr) && !process.env.VERCEL) {
        throw storageErr;
      }
      // Read-only serverless deployment (e.g. Vercel without Blob/EC2) — store in Media DB row
      storedInDbInline = true;
    }

    const serializedVariants = storedInDbInline
      ? JSON.stringify({
          inlineFile: {
            mimeType,
            filename: file.name,
            base64: buffer.toString("base64"),
          },
        })
      : variantsMeta
      ? JSON.stringify(variantsMeta)
      : undefined;

    if (session?.userId || storedInDbInline || ec2Active) {
      try {
        await prisma.media.create({
          data: {
            id: mediaId,
            ownerUserId: session?.userId || "anonymous",
            purpose,
            visibility: isPublicPurpose ? "PUBLIC" : "PRIVATE",
            status: "READY",
            sha256: hash,
            storageKey,
            url: finalUrl,
            ...(serializedVariants ? { variants: serializedVariants } : {}),
            ...(generatedBlurData ? { blurData: generatedBlurData } : {}),
            ...(generatedWidth ? { width: generatedWidth } : {}),
            ...(generatedHeight ? { height: generatedHeight } : {}),
            bytes: buffer.length,
          },
        });
      } catch (dbErr) {
        if (storedInDbInline) {
          throw dbErr;
        }
        console.warn("Media DB record creation skipped:", dbErr);
      }
    }

    return NextResponse.json({
      success: true,
      url: finalUrl,
      mediaId,
      filename: file.name,
      size: file.size,
      mimeType,
      ...(variantsMeta ? { variants: variantsMeta } : {}),
      ...(generatedBlurData ? { blurData: generatedBlurData } : {}),
    });
  } catch (error: any) {
    console.error("Document upload failed:", error);
    return NextResponse.json(
      { error: "Failed to upload document" },
      { status: 500 }
    );
  }
}
