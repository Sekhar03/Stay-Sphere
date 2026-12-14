export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db/prisma";
import { requireAuth } from "@/lib/auth/rbac";
import { Role, PropertyVerificationStatus } from "@/lib/constants";
import { invalidateCachePrefix } from "@/lib/cache/redisCache";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuth([Role.SUPER_ADMIN]);
    if ("errorResponse" in auth) return auth.errorResponse;

    const { id } = await params;
    const body = await req.json();
    const { action, rejectionReason } = body; // action: "APPROVE" or "REJECT"

    if (action !== "APPROVE" && action !== "REJECT") {
      return NextResponse.json({ error: "Invalid action" }, { status: 400 });
    }

    if (action === "REJECT" && (!rejectionReason || !String(rejectionReason).trim())) {
      return NextResponse.json(
        { error: "A rejection reason is required so the owner can fix the listing." },
        { status: 400 }
      );
    }

    const property = await prisma.pGProperty.findUnique({
      where: { id },
      select: {
        id: true,
        slug: true,
        name: true,
        owner: { select: { userId: true } },
      },
    });
    if (!property) {
      return NextResponse.json({ error: "Property not found" }, { status: 404 });
    }

    const updated = await prisma.pGProperty.update({
      where: { id },
      data: {
        verificationStatus:
          action === "APPROVE"
            ? PropertyVerificationStatus.APPROVED
            : PropertyVerificationStatus.REJECTED,
        isPublished: action === "APPROVE",
        rejectionReason: action === "REJECT" ? String(rejectionReason).trim() : null,
      },
    });

    await Promise.allSettled([
      invalidateCachePrefix(`property:detail:${id}`),
      invalidateCachePrefix(`property:detail:${property.slug}`),
      invalidateCachePrefix("properties:list:"),
      invalidateCachePrefix("owner:overview:"),
      invalidateCachePrefix("admin:stats:"),
    ]);

    await prisma.auditLog.create({
      data: {
        userId: auth.user.userId,
        action: action === "APPROVE" ? "PROPERTY_APPROVED" : "PROPERTY_REJECTED",
        entityType: "PGProperty",
        entityId: id,
        metadata: JSON.stringify({ rejectionReason }),
      },
    });

    if (property.owner?.userId) {
      try {
        await prisma.notification.create({
          data: {
            userId: property.owner.userId,
            title:
              action === "APPROVE"
                ? "Property Approved & Live!"
                : "Property Verification Requires Action",
            message:
              action === "APPROVE"
                ? `${property.name} has been verified by StaySphere Admin and is now live on the public marketplace.`
                : `${property.name} was not approved. Reason: ${String(rejectionReason).trim()}. Please review and resubmit from your Owner Dashboard.`,
            link:
              action === "APPROVE"
                ? `/properties/${property.slug || id}`
                : "/owner/dashboard",
          },
        });
      } catch (notifErr) {
        console.warn("Owner property notification failed:", notifErr);
      }
    }

    return NextResponse.json({ property: updated });
  } catch (error) {
    console.error("Property verification error:", error);
    return NextResponse.json({ error: "Failed to update property status" }, { status: 500 });
  }
}
