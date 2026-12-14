export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db/prisma";
import { requireAuth } from "@/lib/auth/rbac";
import { Role, StaffRole, PropertyVerificationStatus } from "@/lib/constants";
import { hashPassword } from "@/lib/auth/jwt";
import { adminCreateUserSchema, normalizeIndianPhone, buildPhoneCandidates } from "@/lib/validators";
import { sendEmail, getAccountApprovalTemplate } from "@/lib/email/mailer";
import { invalidateCachePrefix } from "@/lib/cache/redisCache";

const parseOptionalDate = (raw?: string | null): Date | null => {
  if (!raw || !raw.trim()) return null;
  const parsed = new Date(raw.trim());
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const extractMediaIdFromUrl = (url?: string | null): string | null => {
  if (!url) return null;
  const match = url.match(/\/api\/media\/file\/([^/?#]+)/);
  return match?.[1] || null;
};

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth([Role.SUPER_ADMIN]);
    if ("errorResponse" in auth) return auth.errorResponse;

    const { searchParams } = new URL(req.url);
    const role = searchParams.get("role");
    const search = searchParams.get("search");

    const where: any = {};
    if (role && role !== "ALL") {
      where.role = role;
    }
    if (search) {
      where.OR = [
        { name: { contains: search, mode: "insensitive" } },
        { email: { contains: search, mode: "insensitive" } },
        { phone: { contains: search, mode: "insensitive" } },
      ];
    }

    const users = await prisma.user.findMany({
      where,
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        avatarUrl: true,
        role: true,
        isActive: true,
        createdAt: true,
        ownerProfile: {
          select: {
            id: true,
            companyName: true,
            panNumber: true,
            gstNumber: true,
            kycDocUrl: true,
            isKycVerified: true,
            rejectionReason: true,
          },
        },
        staffProfile: {
          select: {
            id: true,
            ownerId: true,
            staffRole: true,
            isActive: true,
            permissions: true,
            property: { select: { id: true, name: true } },
          },
        },
        tenantProfile: {
          select: {
            id: true,
            isKycVerified: true,
            kycStatus: true,
            rejectionReason: true,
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
            currentBed: {
              select: {
                bedNumber: true,
                room: { select: { roomNumber: true, property: { select: { name: true } } } },
              },
            },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    return NextResponse.json({ users });
  } catch (error) {
    console.error("Admin fetch users error:", error);
    return NextResponse.json({ error: "Failed to fetch users" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireAuth([Role.SUPER_ADMIN]);
    if ("errorResponse" in auth) return auth.errorResponse;

    const body = await req.json();
    const { userId, isActive, role, isKycVerified, approveKyc } = body;

    if (!userId) {
      return NextResponse.json({ error: "User ID is required" }, { status: 400 });
    }

    const existingUser = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        isActive: true,
        role: true,
        name: true,
        ownerProfile: { select: { id: true, isKycVerified: true } },
        tenantProfile: { select: { id: true, isKycVerified: true, kycStatus: true } },
      },
    });

    if (!existingUser) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    if (
      userId === auth.user.userId &&
      (isActive === false || (role !== undefined && role !== existingUser.role))
    ) {
      return NextResponse.json(
        { error: "Cannot deactivate or change role of your own Super Admin account" },
        { status: 400 }
      );
    }

    const updateData: any = {};
    if (isActive !== undefined) {
      updateData.isActive = Boolean(isActive);
      if (isActive === true) {
        updateData.emailVerified = new Date();
      }
    }
    if (role !== undefined) {
      if (!Object.values(Role).includes(role)) {
        return NextResponse.json({ error: "Invalid role value" }, { status: 400 });
      }
      updateData.role = role;
    }

    const effectiveVerifyKyc =
      isKycVerified !== undefined
        ? Boolean(isKycVerified)
        : Boolean(approveKyc)
        ? true
        : undefined;

    const updated = await prisma.$transaction(async (tx) => {
      if (role === Role.PG_OWNER && !existingUser.ownerProfile) {
        await tx.ownerProfile.create({
          data: {
            userId,
            companyName: `${existingUser.name}'s Living`,
            isKycVerified: Boolean(effectiveVerifyKyc),
          },
        });
      }
      if (role === Role.CUSTOMER_TENANT && !existingUser.tenantProfile) {
        await tx.tenantProfile.create({
          data: {
            userId,
            isKycVerified: Boolean(effectiveVerifyKyc),
            kycStatus: effectiveVerifyKyc ? "APPROVED" : "PENDING",
          },
        });
      }

      if (effectiveVerifyKyc !== undefined) {
        await tx.ownerProfile.updateMany({
          where: { userId },
          data: {
            isKycVerified: effectiveVerifyKyc,
            rejectionReason: effectiveVerifyKyc ? null : undefined,
          },
        });
        if (effectiveVerifyKyc && existingUser.ownerProfile?.id) {
          await tx.pGProperty.updateMany({
            where: {
              ownerId: existingUser.ownerProfile.id,
              verificationStatus: PropertyVerificationStatus.PENDING_VERIFICATION,
            },
            data: {
              verificationStatus: PropertyVerificationStatus.APPROVED,
              isPublished: true,
            },
          });
        }
        await tx.tenantProfile.updateMany({
          where: { userId },
          data: {
            isKycVerified: effectiveVerifyKyc,
            kycStatus: effectiveVerifyKyc ? "APPROVED" : "REJECTED",
            ...(effectiveVerifyKyc ? { rejectionReason: null } : {}),
          },
        });
      }

      return tx.user.update({
        where: { id: userId },
        data: updateData,
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          role: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
        },
      });
    });

    // Dispatch activation notification + approval email on inactive -> active transition
    const wasNewlyActivated = isActive === true && existingUser.isActive === false;
    if (wasNewlyActivated) {
      await prisma.notification.create({
        data: {
          userId: updated.id,
          title: effectiveVerifyKyc ? "KYC & Account Approved" : "Account Activated",
          message: effectiveVerifyKyc
            ? "Your registration and KYC verification have been approved by StaySphere Admin. Your account is now active."
            : "Your StaySphere account has been activated by an administrator.",
          isRead: false,
        },
      }).catch(() => {});
      try {
        const appUrl = (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/+$/, "");
        const loginUrl = `${appUrl}/login`;

        const emailHtml = getAccountApprovalTemplate({
          userName: updated.name,
          userEmail: updated.email,
          role: updated.role,
          loginUrl,
        });

        await sendEmail({
          to: updated.email,
          subject: "🎉 Your StaySphere Account has been Approved! Login Details Inside",
          html: emailHtml,
          template: "ACCOUNT_APPROVAL",
        });
      } catch (emailErr) {
        console.warn("Could not dispatch approval email from admin users tab:", emailErr);
      }
    }

    await prisma.auditLog.create({
      data: {
        userId: auth.user.userId,
        action: "ADMIN_USER_UPDATED",
        entityType: "USER",
        entityId: userId,
        metadata: JSON.stringify({ ...updateData, effectiveVerifyKyc }),
      },
    });

    await Promise.allSettled([
      invalidateCachePrefix("admin:stats:"),
      invalidateCachePrefix("owner:overview:"),
      invalidateCachePrefix("properties:list:"),
    ]);

    return NextResponse.json({ user: updated });
  } catch (error) {
    console.error("Admin update user error:", error);
    return NextResponse.json({ error: "Failed to update user" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth([Role.SUPER_ADMIN]);
    if ("errorResponse" in auth) return auth.errorResponse;

    const rawBody = await req.json();
    const parsed = adminCreateUserSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid user details" },
        { status: 400 }
      );
    }

    const data = parsed.data;
    const normalizedEmail = data.email.toLowerCase().trim();
    const normalizedPhone = normalizeIndianPhone(data.phone);
    const phoneCandidates = buildPhoneCandidates(data.phone);

    const existing = await prisma.user.findFirst({
      where: {
        OR: [
          { email: normalizedEmail },
          ...phoneCandidates.map((p) => ({ phone: p })),
        ],
      },
      select: { id: true },
    });

    if (existing) {
      return NextResponse.json(
        { error: "An account with this email or mobile number already exists." },
        { status: 409 }
      );
    }

    if (data.role === Role.PG_STAFF && !data.ownerId?.trim()) {
      return NextResponse.json(
        { error: "An Owner Profile must be selected when creating PG Staff." },
        { status: 400 }
      );
    }

    if (data.role === Role.PG_STAFF && data.ownerId?.trim()) {
      const ownerExists = await prisma.ownerProfile.findUnique({
        where: { id: data.ownerId.trim() },
        select: { id: true },
      });
      if (!ownerExists) {
        return NextResponse.json({ error: "Selected Owner Profile not found" }, { status: 404 });
      }
    }

    const passwordHash = await hashPassword(data.password);
    const shouldActivate = Boolean(data.activateImmediately);
    const shouldVerifyKyc = shouldActivate && Boolean(data.verifyKycImmediately);

    const createdUser = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          name: data.name.trim(),
          email: normalizedEmail,
          phone: normalizedPhone,
          passwordHash,
          avatarUrl: data.photoUrl?.trim() || null,
          role: data.role,
          isActive: shouldActivate,
          emailVerified: shouldActivate ? new Date() : null,
          phoneVerified: shouldActivate && normalizedPhone ? new Date() : null,
        },
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          role: true,
          isActive: true,
          createdAt: true,
        },
      });

      if (data.role === Role.CUSTOMER_TENANT) {
        const clientIp = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "127.0.0.1";
        await tx.tenantProfile.create({
          data: {
            userId: user.id,
            dateOfBirth: parseOptionalDate(data.dateOfBirth),
            gender: data.gender || null,
            occupation: data.occupation || null,
            organizationName: data.organizationName?.trim() || null,
            addressLine1: data.addressLine1?.trim() || null,
            addressLine2: data.addressLine2?.trim() || null,
            city: data.city?.trim() || null,
            state: data.state?.trim() || null,
            pincode: data.pincode?.trim() || null,
            emergencyContactName: data.emergencyContactName?.trim() || null,
            emergencyRelation: data.emergencyRelation?.trim() || null,
            emergencyContact:
              normalizeIndianPhone(data.emergencyContact) || data.emergencyContact?.trim() || null,
            foodPreference: data.foodPreference || null,
            preferredMoveInDate: parseOptionalDate(data.preferredMoveInDate),
            photoUrl: data.photoUrl?.trim() || null,
            idProofType: data.idProofType?.trim() || "Aadhaar Card",
            idProofNumber: data.idProofNumber?.trim() || null,
            idProofDocumentUrl: data.idProofDocumentUrl?.trim() || null,
            isKycVerified: shouldVerifyKyc,
            kycStatus: shouldVerifyKyc ? "APPROVED" : "PENDING",
            tcAcceptedAt: new Date(),
            tcAcceptedIp: clientIp,
            tcVersion: "v1.0-2026-ADMIN",
          },
        });
      } else if (data.role === Role.PG_OWNER) {
        await tx.ownerProfile.create({
          data: {
            userId: user.id,
            companyName: data.companyName?.trim() || `${user.name}'s Living`,
            panNumber: data.panNumber?.trim().toUpperCase() || null,
            gstNumber: data.gstNumber?.trim().toUpperCase() || null,
            bankAccountName: data.bankAccountName?.trim() || user.name,
            bankAccountNumber: data.bankAccountNumber?.trim() || null,
            bankIfscCode: data.bankIfscCode?.trim().toUpperCase() || null,
            kycDocUrl: data.kycDocUrl?.trim() || null,
            isKycVerified: shouldVerifyKyc,
          },
        });
      } else if (data.role === Role.PG_STAFF && data.ownerId) {
        const staffRole = (data.staffRole || StaffRole.PROPERTY_MANAGER) as string;
        await tx.staffProfile.create({
          data: {
            userId: user.id,
            ownerId: data.ownerId.trim(),
            propertyId: data.propertyId?.trim() || null,
            staffRole,
            permissions: JSON.stringify(Array.isArray(data.permissions) ? data.permissions : []),
            isActive: shouldActivate,
          },
        });
      }

      const linkedMediaIds = [
        extractMediaIdFromUrl(data.idProofDocumentUrl),
        extractMediaIdFromUrl(data.photoUrl),
        extractMediaIdFromUrl(data.kycDocUrl),
      ].filter((id): id is string => Boolean(id));

      if (linkedMediaIds.length > 0) {
        await tx.media.updateMany({
          where: { id: { in: linkedMediaIds }, ownerUserId: "anonymous" },
          data: { ownerUserId: user.id },
        });
      }

      await tx.auditLog.create({
        data: {
          userId: auth.user.userId,
          action: "ADMIN_CREATED_USER",
          entityType: "USER",
          entityId: user.id,
          metadata: JSON.stringify({
            createdByAdminId: auth.user.userId,
            role: user.role,
            email: user.email,
            isActive: user.isActive,
            verifyKycImmediately: shouldVerifyKyc,
          }),
        },
      });

      return user;
    });

    let emailSent = false;
    if (shouldActivate && data.sendCredentialsEmail) {
      try {
        const appUrl = (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/+$/, "");
        const loginUrl =
          createdUser.role === Role.PG_OWNER || createdUser.role === Role.PG_STAFF
            ? `${appUrl}/owner`
            : createdUser.role === Role.SUPER_ADMIN
            ? `${appUrl}/admin`
            : `${appUrl}/tenant`;

        const emailHtml = getAccountApprovalTemplate({
          userName: createdUser.name,
          userEmail: createdUser.email,
          role: createdUser.role,
          loginUrl,
          temporaryPassword: data.password,
        });

        await sendEmail({
          to: createdUser.email,
          subject: "🎉 Your StaySphere Account is Ready! Login Credentials Inside",
          html: emailHtml,
          template: "ACCOUNT_APPROVAL",
        });
        emailSent = true;
      } catch (emailErr) {
        console.warn("Could not send credentials email for admin-created user:", emailErr);
      }
    }

    await Promise.allSettled([
      invalidateCachePrefix("admin:stats:"),
      invalidateCachePrefix("owner:overview:"),
    ]);

    return NextResponse.json(
      {
        success: true,
        user: createdUser,
        emailSent,
        message: shouldActivate
          ? `${createdUser.name} (${createdUser.role}) created & activated${emailSent ? ` — credentials emailed to ${createdUser.email}` : ""}.`
          : `${createdUser.name} created and queued for admin KYC review.`,
      },
      { status: 201 }
    );
  } catch (error: any) {
    console.error("Admin create user error:", error);
    return NextResponse.json({ error: "Failed to create user" }, { status: 500 });
  }
}
