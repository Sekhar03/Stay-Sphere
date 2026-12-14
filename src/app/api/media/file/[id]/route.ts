export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db/prisma";
import { getServerSession } from "@/lib/auth/jwt";
import { readFileBuffer } from "@/lib/media/storage";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const variantParam = new URL(req.url).searchParams.get("variant");

    const media = await prisma.media.findUnique({
      where: { id },
      select: {
        id: true,
        ownerUserId: true,
        status: true,
        deletedAt: true,
        storageKey: true,
        variants: true,
        visibility: true,
      },
    });

    if (!media || media.deletedAt) {
      return NextResponse.json({ error: "Media file not found" }, { status: 404 });
    }

    if (media.visibility === "PRIVATE" && media.ownerUserId !== "anonymous") {
      const session = await getServerSession().catch(() => null);
      if (!session) {
        return NextResponse.json({ error: "Authentication required" }, { status: 401 });
      }
      const isAuthorized =
        session.userId === media.ownerUserId ||
        session.role === "SUPER_ADMIN" ||
        session.role === "PG_OWNER";
      if (!isAuthorized) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
    }

    let parsedVariants: Record<string, any> | null = null;
    if (media.variants) {
      try {
        parsedVariants = JSON.parse(media.variants);
      } catch {
        parsedVariants = null;
      }
    }

    // 1. Check DB-inline variant or document payload (serverless read-only fallback)
    const variantEntry =
      variantParam && parsedVariants?.[variantParam]?.base64
        ? parsedVariants[variantParam]
        : parsedVariants?.inlineFile?.base64
        ? parsedVariants.inlineFile
        : null;

    if (variantEntry?.base64) {
      const buf = Buffer.from(variantEntry.base64, "base64");
      const contentType = variantEntry.mimeType || "application/octet-stream";
      return new NextResponse(new Uint8Array(buf), {
        status: 200,
        headers: {
          "Content-Type": contentType,
          "Content-Length": String(buf.length),
          "X-Content-Type-Options": "nosniff",
          "Cache-Control":
            media.visibility === "PUBLIC"
              ? "public, max-age=31536000, immutable"
              : "private, no-store",
        },
      });
    }

    // 2. Fallback to local disk key if file exists there
    const targetKey =
      (variantParam && parsedVariants?.[variantParam]?.key) || media.storageKey;
    if (targetKey && targetKey !== "pending") {
      try {
        const diskBuf = await readFileBuffer(targetKey);
        const ext = targetKey.split(".").pop()?.toLowerCase() || "";
        const mimeMap: Record<string, string> = {
          pdf: "application/pdf",
          jpg: "image/jpeg",
          jpeg: "image/jpeg",
          png: "image/png",
          webp: "image/webp",
          heic: "image/heic",
          heif: "image/heif",
        };
        return new NextResponse(new Uint8Array(diskBuf), {
          status: 200,
          headers: {
            "Content-Type": mimeMap[ext] || "application/octet-stream",
            "Content-Length": String(diskBuf.length),
            "X-Content-Type-Options": "nosniff",
            "Cache-Control":
              media.visibility === "PUBLIC"
                ? "public, max-age=31536000, immutable"
                : "private, no-store",
          },
        });
      } catch {
        // Fall through to 404
      }
    }

    return NextResponse.json({ error: "Media content not found" }, { status: 404 });
  } catch (error) {
    console.error("Serve media file error:", error);
    return NextResponse.json({ error: "Failed to load media file" }, { status: 500 });
  }
}
