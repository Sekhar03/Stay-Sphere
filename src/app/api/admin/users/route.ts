export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db/prisma";
import { requireAuth } from "@/lib/auth/rbac";
import { Role } from "@/lib/constants";
import { sendEmail, getAccountApprovalTemplate } from "@/lib/email/mailer";
import { invalidateCachePrefix } from "@/lib/cache/redisCache";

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
        role: true,
        isActive: true,
        createdAt: true,
        ownerProfile: {
          select: { id: true, companyName: true, isKycVerified: true },
        },
        staffProfile: {
          select: {
            id: true,
            staffRole: true,
            property: { select: { id: true, name: true } },
          },
        },
        tenantProfile: {
          select: {
            id: true,
            isKycVerified: true,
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
    const { userId, isActive, role, isKycVerified } = body;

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
        ownerProfile: { select: { id: true } },
        tenantProfile: { select: { id: true } },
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
    if (isActive !== undefined) updateData.isActive = Boolean(isActive);
    if (role !== undefined) {
      if (!Object.values(Role).includes(role)) {
        return NextResponse.json({ error: "Invalid role value" }, { status: 400 });
      }
      updateData.role = role;
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (role === Role.PG_OWNER && !existingUser.ownerProfile) {
        await tx.ownerProfile.create({
          data: {
            userId,
            companyName: `${existingUser.name}'s Living`,
            isKycVerified: Boolean(isKycVerified),
          },
        });
      }
      if (role === Role.CUSTOMER_TENANT && !existingUser.tenantProfile) {
        await tx.tenantProfile.create({
          data: {
            userId,
            isKycVerified: Boolean(isKycVerified),
            kycStatus: isKycVerified ? "APPROVED" : "PENDING",
          },
        });
      }

      if (isKycVerified !== undefined) {
        await tx.ownerProfile.updateMany({
          where: { userId },
          data: { isKycVerified: Boolean(isKycVerified) },
        });
        await tx.tenantProfile.updateMany({
          where: { userId },
          data: {
            isKycVerified: Boolean(isKycVerified),
            kycStatus: Boolean(isKycVerified) ? "APPROVED" : "REJECTED",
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

    // Only dispatch approval email on inactive -> active transition
    const wasNewlyActivated = isActive === true && existingUser.isActive === false;
    if (wasNewlyActivated) {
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
        metadata: JSON.stringify(updateData),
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
