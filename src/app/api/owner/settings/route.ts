export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db/prisma";
import { requireAuth } from "@/lib/auth/rbac";
import { Role } from "@/lib/constants";
import { isSafeHttpOrRelativeUrl } from "@/lib/validators";
import { invalidateCachePrefix } from "@/lib/cache/redisCache";

const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const GST_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;

export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireAuth([Role.PG_OWNER, Role.SUPER_ADMIN]);
    if ("errorResponse" in auth) return auth.errorResponse;

    const body = await req.json();
    const {
      companyName,
      panNumber,
      gstNumber,
      bankAccountNumber,
      bankIfscCode,
      bankAccountName,
      kycDocUrl,
    } = body;

    if (kycDocUrl && !isSafeHttpOrRelativeUrl(String(kycDocUrl))) {
      return NextResponse.json({ error: "Invalid KYC document URL" }, { status: 400 });
    }

    const cleanPan = panNumber ? String(panNumber).trim().toUpperCase() : "";
    if (cleanPan && !PAN_REGEX.test(cleanPan)) {
      return NextResponse.json({ error: "Invalid PAN format (expected e.g. ABCDE1234F)" }, { status: 400 });
    }

    const cleanGst = gstNumber ? String(gstNumber).trim().toUpperCase() : "";
    if (cleanGst && !GST_REGEX.test(cleanGst)) {
      return NextResponse.json({ error: "Invalid GSTIN format" }, { status: 400 });
    }

    const cleanIfsc = bankIfscCode ? String(bankIfscCode).trim().toUpperCase() : "";
    if (cleanIfsc && !IFSC_REGEX.test(cleanIfsc)) {
      return NextResponse.json({ error: "Invalid IFSC code format (expected e.g. SBIN0001234)" }, { status: 400 });
    }

    const cleanAccount = bankAccountNumber ? String(bankAccountNumber).replace(/\s+/g, "") : "";
    if (cleanAccount && (cleanAccount.length < 8 || cleanAccount.length > 20 || !/^\d+$/.test(cleanAccount))) {
      return NextResponse.json({ error: "Bank account number must be 8-20 digits" }, { status: 400 });
    }

    const owner = await prisma.ownerProfile.findUnique({
      where: { userId: auth.user.userId },
    });

    if (!owner) {
      return NextResponse.json({ error: "Owner profile not found" }, { status: 404 });
    }

    const updated = await prisma.ownerProfile.update({
      where: { id: owner.id },
      data: {
        companyName: companyName !== undefined ? String(companyName).trim() : undefined,
        panNumber: panNumber !== undefined ? (cleanPan || null) : undefined,
        gstNumber: gstNumber !== undefined ? (cleanGst || null) : undefined,
        bankAccountNumber: bankAccountNumber !== undefined ? (cleanAccount || null) : undefined,
        bankIfscCode: bankIfscCode !== undefined ? (cleanIfsc || null) : undefined,
        bankAccountName: bankAccountName !== undefined ? String(bankAccountName).trim() : undefined,
        kycDocUrl: kycDocUrl || undefined,
      },
    });

    await prisma.auditLog.create({
      data: {
        userId: auth.user.userId,
        action: "OWNER_SETTINGS_UPDATED",
        entityType: "OWNER_PROFILE",
        entityId: owner.id,
      },
    });

    await invalidateCachePrefix(`owner:overview:${auth.user.userId}`);

    return NextResponse.json({ owner: updated });
  } catch (error) {
    console.error("Owner settings error:", error);
    return NextResponse.json({ error: "Failed to update owner settings" }, { status: 500 });
  }
}
