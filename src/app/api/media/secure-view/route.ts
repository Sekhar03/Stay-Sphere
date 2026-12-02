export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from "next/server";
import { verifySignedUrl, readFileBuffer } from "@/lib/media/storage";
import { getServerSession } from "@/lib/auth/jwt";
import prisma from "@/lib/db/prisma";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const key = searchParams.get("key");
    const expires = parseInt(searchParams.get("expires") || "0", 10);
    const sig = searchParams.get("sig");
    const reason = searchParams.get("reason") || "Resident or Admin Verification";

    if (!key || !expires || !sig) {
      return NextResponse.json(
        { error: "Invalid or incomplete signed URL parameters" },
        { status: 400 }
      );
    }

    // 1. Cryptographic HMAC & expiration check
    const isValid = verifySignedUrl(key, expires, sig);
    if (!isValid) {
      return NextResponse.json(
        { error: "Signed URL has expired or has an invalid signature" },
        { status: 403 }
      );
    }

    // 2. Audit logging for compliance (Section 9: India's DPDP Act and audit requirement)
    const session = await getServerSession().catch(() => null);
    if (session?.userId) {
      await prisma.auditLog.create({
        data: {
          userId: session.userId,
          action: "SECURE_MEDIA_ACCESS",
          entityType: "MEDIA",
          entityId: key,
          metadata: JSON.stringify({
            storageKey: key,
            accessReason: reason,
            ip: req.headers.get("x-forwarded-for") || "unknown",
            userAgent: req.headers.get("user-agent") || "unknown",
          }),
        },
      }).catch((logErr) => console.warn("Audit logging non-blocking error:", logErr));
    }

    // 3. Read buffer
    const fileBuffer = await readFileBuffer(key);

    let detectedType = "image/webp";
    if (fileBuffer.length >= 5 && fileBuffer.subarray(0, 5).toString("ascii") === "%PDF-") {
      detectedType = "application/pdf";
    } else if (fileBuffer.length >= 4 && fileBuffer[0] === 0x89 && fileBuffer[1] === 0x50 && fileBuffer[2] === 0x4e && fileBuffer[3] === 0x47) {
      detectedType = "image/png";
    } else if (fileBuffer.length >= 3 && fileBuffer[0] === 0xff && fileBuffer[1] === 0xd8 && fileBuffer[2] === 0xff) {
      detectedType = "image/jpeg";
    }

    return new NextResponse(new Uint8Array(fileBuffer), {
      headers: {
        "Content-Type": detectedType,
        "Content-Disposition": "inline",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-cache, no-store, must-revalidate",
        "Pragma": "no-cache",
        "Expires": "0",
      },
    });
  } catch (error: any) {
    console.error("Secure view access error:", error);
    return NextResponse.json(
      { error: "Requested secure document cannot be retrieved" },
      { status: 404 }
    );
  }
}
