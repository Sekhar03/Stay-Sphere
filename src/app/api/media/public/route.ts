export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { readFileBuffer } from "@/lib/media/storage";

const MIME_MAP: Record<string, string> = {
  webp: "image/webp",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  heic: "image/heic",
  heif: "image/heif",
  pdf: "application/pdf",
};

export async function GET(req: NextRequest) {
  try {
    const rawKey = new URL(req.url).searchParams.get("key") || "";
    const cleanKey = rawKey.replace(/^\/+/, "");

    if (
      !cleanKey ||
      !cleanKey.startsWith("public/") ||
      cleanKey.includes("..") ||
      cleanKey.includes("\\")
    ) {
      return NextResponse.json({ error: "Forbidden: Invalid public media key" }, { status: 403 });
    }

    const buffer = await readFileBuffer(cleanKey);
    const ext = cleanKey.split(".").pop()?.toLowerCase() || "";
    const contentType = MIME_MAP[ext] || "application/octet-stream";

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(buffer.length),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    });
  } catch (error) {
    console.warn("[Media Public] File not found:", error);
    return NextResponse.json({ error: "Public media file not found" }, { status: 404 });
  }
}
