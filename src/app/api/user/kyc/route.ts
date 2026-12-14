export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db/prisma";
import { requireAuth } from "@/lib/auth/rbac";
import { Role } from "@/lib/constants";
import { isSafeHttpOrRelativeUrl, validateGovernmentIdNumber } from "@/lib/validators";
import { invalidateCachePrefix } from "@/lib/cache/redisCache";
import { z } from "zod";

const ownerKycSchema = z.object({
  companyName: z.string().trim().max(120).optional().nullable(),
  panNumber: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .refine((v) => /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(v), "Invalid PAN format (expected e.g. ABCDE1234F)"),
  gstNumber: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .refine((v) => v === "" || /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(v), "Invalid GSTIN format")
    .optional()
    .nullable(),
  bankAccountNumber: z
    .string()
    .trim()
    .refine((v) => /^[0-9]{8,20}$/.test(v), "Bank account number must be 8-20 digits"),
  bankIfscCode: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .refine((v) => /^[A-Z]{4}0[A-Z0-9]{6}$/.test(v), "Invalid IFSC code format (expected e.g. HDFC0001234)"),
  bankAccountName: z.string().trim().max(120).optional().nullable(),
  kycDocUrl: z
    .string()
    .trim()
    .refine((v) => v === "" || isSafeHttpOrRelativeUrl(v), "Invalid KYC document URL")
    .optional()
    .nullable(),
});

const tenantKycSchema = z.object({
  emergencyContact: z
    .string()
    .trim()
    .refine((v) => v === "" || /^[+\d\s-]{8,20}$/.test(v), "Invalid emergency contact number")
    .optional()
    .nullable(),
  emergencyContactName: z.string().trim().max(80).optional().nullable(),
  emergencyRelation: z.string().trim().max(40).optional().nullable(),
  occupation: z.string().trim().max(40).optional().nullable(),
  organizationName: z.string().trim().max(120).optional().nullable(),
  addressLine1: z.string().trim().max(200).optional().nullable(),
  addressLine2: z.string().trim().max(200).optional().nullable(),
  city: z.string().trim().max(80).optional().nullable(),
  state: z.string().trim().max(80).optional().nullable(),
  pincode: z
    .string()
    .trim()
    .refine((v) => v === "" || /^[1-9][0-9]{5}$/.test(v), "Invalid 6-digit Indian PIN code")
    .optional()
    .nullable(),
  photoUrl: z
    .string()
    .trim()
    .refine((v) => v === "" || isSafeHttpOrRelativeUrl(v), "Invalid photo URL")
    .optional()
    .nullable(),
  idProofType: z
    .string()
    .trim()
    .min(2, "ID Proof Type (Aadhaar/PAN/Passport) is required.")
    .max(50),
  idProofNumber: z
    .string()
    .trim()
    .min(4, "ID proof number must be at least 4 characters")
    .max(30, "ID proof number is too long"),
  idProofDocumentUrl: z
    .string()
    .trim()
    .refine((v) => v === "" || isSafeHttpOrRelativeUrl(v), "Invalid ID proof document URL")
    .optional()
    .nullable(),
}).superRefine((data, ctx) => {
  const err = validateGovernmentIdNumber(data.idProofType, data.idProofNumber);
  if (err) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["idProofNumber"], message: err });
  }
});

// GET /api/user/kyc - get current user's KYC details & verification status
export async function GET() {
  try {
    const auth = await requireAuth();
    if ("errorResponse" in auth) return auth.errorResponse;
    const session = auth.user;

    if (session.role === Role.PG_OWNER) {
      const owner = await prisma.ownerProfile.findUnique({
        where: { userId: session.userId },
        select: {
          id: true,
          companyName: true,
          panNumber: true,
          gstNumber: true,
          bankAccountNumber: true,
          bankIfscCode: true,
          bankAccountName: true,
          kycDocUrl: true,
          isKycVerified: true,
          rejectionReason: true,
        },
      });

      return NextResponse.json({
        role: session.role,
        profile: owner,
        status: owner?.isKycVerified
          ? "VERIFIED"
          : owner?.rejectionReason
          ? "REJECTED"
          : owner?.panNumber
          ? "PENDING_VERIFICATION"
          : "NOT_SUBMITTED",
      });
    }

    if (session.role === Role.CUSTOMER_TENANT) {
      const tenant = await prisma.tenantProfile.findUnique({
        where: { userId: session.userId },
        select: {
          id: true,
          dateOfBirth: true,
          gender: true,
          occupation: true,
          organizationName: true,
          emergencyContactName: true,
          emergencyRelation: true,
          emergencyContact: true,
          addressLine1: true,
          addressLine2: true,
          city: true,
          state: true,
          pincode: true,
          foodPreference: true,
          preferredMoveInDate: true,
          photoUrl: true,
          idProofType: true,
          idProofNumber: true,
          idProofDocumentUrl: true,
          isKycVerified: true,
          kycStatus: true,
          tcAcceptedAt: true,
          rejectionReason: true,
        },
      });

      return NextResponse.json({
        role: session.role,
        profile: tenant,
        status: tenant?.isKycVerified
          ? "VERIFIED"
          : tenant?.rejectionReason
          ? "REJECTED"
          : tenant?.idProofNumber
          ? "PENDING_VERIFICATION"
          : "NOT_SUBMITTED",
      });
    }

    return NextResponse.json({
      role: session.role,
      status: "VERIFIED",
    });
  } catch (error) {
    console.error("Fetch user KYC status error:", error);
    return NextResponse.json({ error: "Failed to fetch KYC status" }, { status: 500 });
  }
}

// POST /api/user/kyc - submit/update KYC documents for verification
export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth();
    if ("errorResponse" in auth) return auth.errorResponse;
    const session = auth.user;

    const body = await req.json();

    if (session.role === Role.PG_OWNER) {
      const parsed = ownerKycSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message || "Invalid owner KYC details" },
          { status: 400 }
        );
      }

      const {
        companyName,
        panNumber,
        gstNumber,
        bankAccountNumber,
        bankIfscCode,
        bankAccountName,
        kycDocUrl,
      } = parsed.data;

      const owner = await prisma.ownerProfile.findUnique({
        where: { userId: session.userId },
      });

      if (!owner) {
        return NextResponse.json({ error: "Owner profile not found" }, { status: 404 });
      }

      const updated = await prisma.ownerProfile.update({
        where: { id: owner.id },
        data: {
          companyName: companyName || undefined,
          panNumber,
          gstNumber: gstNumber || null,
          bankAccountNumber,
          bankIfscCode,
          bankAccountName: bankAccountName || null,
          kycDocUrl: kycDocUrl || null,
          isKycVerified: false, // Reset to false pending admin approval
          rejectionReason: null, // Clear any previous rejection
        },
      });

      // Audit log
      await prisma.auditLog.create({
        data: {
          userId: owner.userId,
          action: "OWNER_KYC_SUBMITTED",
          entityType: "OWNER_PROFILE",
          entityId: updated.id,
          metadata: JSON.stringify({ panNumber, bankAccountNumber: "***" }),
        },
      });

      return NextResponse.json({
        success: true,
        message: "KYC documents submitted successfully. Admin will review and verify your details.",
        profile: updated,
      });
    }

    if (session.role === Role.CUSTOMER_TENANT) {
      const parsed = tenantKycSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message || "Invalid tenant KYC details" },
          { status: 400 }
        );
      }

      const {
        emergencyContact,
        emergencyContactName,
        emergencyRelation,
        occupation,
        organizationName,
        addressLine1,
        addressLine2,
        city,
        state,
        pincode,
        photoUrl,
        idProofType,
        idProofNumber,
        idProofDocumentUrl,
      } = parsed.data;

      let tenant = await prisma.tenantProfile.findUnique({
        where: { userId: session.userId },
      });

      if (!tenant) {
        tenant = await prisma.tenantProfile.create({
          data: { userId: session.userId },
        });
      }

      const updated = await prisma.tenantProfile.update({
        where: { id: tenant.id },
        data: {
          ...(emergencyContact ? { emergencyContact } : {}),
          ...(emergencyContactName ? { emergencyContactName } : {}),
          ...(emergencyRelation ? { emergencyRelation } : {}),
          ...(occupation ? { occupation } : {}),
          ...(organizationName ? { organizationName } : {}),
          ...(addressLine1 ? { addressLine1 } : {}),
          ...(addressLine2 !== undefined ? { addressLine2: addressLine2 || null } : {}),
          ...(city ? { city } : {}),
          ...(state ? { state } : {}),
          ...(pincode ? { pincode } : {}),
          ...(photoUrl ? { photoUrl } : {}),
          idProofType,
          idProofNumber,
          idProofDocumentUrl: idProofDocumentUrl || null,
          isKycVerified: false, // Reset to false pending admin approval
          kycStatus: "PENDING",
          rejectionReason: null, // Clear any previous rejection
        },
      });

      await invalidateCachePrefix("admin:stats:");

      // Audit log
      await prisma.auditLog.create({
        data: {
          userId: tenant.userId,
          action: "TENANT_KYC_SUBMITTED",
          entityType: "TENANT_PROFILE",
          entityId: updated.id,
          metadata: JSON.stringify({ idProofType, idProofNumber: "***" }),
        },
      });

      return NextResponse.json({
        success: true,
        message: "KYC documents submitted successfully. Admin will verify before final check-in.",
        profile: updated,
      });
    }

    return NextResponse.json({ error: "Only owners and tenants can submit KYC" }, { status: 400 });
  } catch (error) {
    console.error("Submit user KYC error:", error);
    return NextResponse.json({ error: "Failed to submit KYC details" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireAuth([Role.CUSTOMER_TENANT]);
    if ("errorResponse" in auth) return auth.errorResponse;

    const body = await req.json();
    if (!body?.tcAccepted) {
      return NextResponse.json({ error: "tcAccepted must be true" }, { status: 400 });
    }

    const clientIp = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "127.0.0.1";
    const existing = await prisma.tenantProfile.findUnique({
      where: { userId: auth.user.userId },
      select: { id: true },
    });

    const updated = existing
      ? await prisma.tenantProfile.update({
          where: { id: existing.id },
          data: {
            tcAcceptedAt: new Date(),
            tcAcceptedIp: clientIp,
            tcVersion: body.tcVersion || "v1.0-2026",
          },
        })
      : await prisma.tenantProfile.create({
          data: {
            userId: auth.user.userId,
            tcAcceptedAt: new Date(),
            tcAcceptedIp: clientIp,
            tcVersion: body.tcVersion || "v1.0-2026",
          },
        });

    return NextResponse.json({ success: true, profile: updated });
  } catch (error) {
    console.error("Accept rental agreement error:", error);
    return NextResponse.json({ error: "Failed to update agreement status" }, { status: 500 });
  }
}
