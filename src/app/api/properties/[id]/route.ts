export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db/prisma";
import { requireAuth } from "@/lib/auth/rbac";
import { getServerSession } from "@/lib/auth/jwt";
import { canManageProperty } from "@/lib/auth/ownership";
import { PropertyVerificationStatus, Role } from "@/lib/constants";
import { releaseExpiredBedHolds } from "@/lib/bookings/bedHoldManager";
import { getOrComputeCached, invalidateCachePrefix } from "@/lib/cache/redisCache";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;

    // Cooldown-gated sweep avoids hammering Postgres on every detail page load
    await releaseExpiredBedHolds();

    const cacheKey = `property:detail:${id}`;
    const { value: cachedResult, cacheHit } = await getOrComputeCached<{
      property: any;
      isPublic: boolean;
    } | null>(cacheKey, 30, async () => {
      const property = await prisma.pGProperty.findFirst({
        where: {
          OR: [{ id }, { slug: id }],
        },
        include: {
          address: true,
          owner: {
            select: {
              id: true,
              companyName: true,
              isKycVerified: true,
              user: {
                select: {
                  id: true,
                  name: true,
                  phone: true,
                  avatarUrl: true,
                },
              },
            },
          },
          propertyAmenities: {
            include: {
              amenity: true,
            },
          },
          media: {
            orderBy: { sortOrder: "asc" },
          },
          mediaItems: {
            where: { status: "READY", deletedAt: null },
            orderBy: { sortOrder: "asc" },
          },
          virtualTours: {
            orderBy: { sortOrder: "asc" },
            include: {
              room: true,
            },
          },
          rooms: {
            where: { isActive: true },
            include: {
              beds: true,
            },
            orderBy: { monthlyRent: "asc" },
          },
          reviews: {
            where: { isApproved: true },
            include: {
              user: {
                select: {
                  name: true,
                  avatarUrl: true,
                },
              },
            },
            orderBy: { createdAt: "desc" },
          },
        },
      });

      if (!property) return null;

      const ratingsCount = property.reviews.length;
      const avgRating =
        ratingsCount > 0
          ? property.reviews.reduce((acc, r) => acc + r.rating, 0) / ratingsCount
          : 0;

      const isPublic =
        Boolean(property.isPublished) &&
        property.verificationStatus === PropertyVerificationStatus.APPROVED;

      return {
        isPublic,
        property: {
          ...property,
          avgRating: parseFloat(avgRating.toFixed(1)),
          reviewCount: ratingsCount,
        },
      };
    });

    if (!cachedResult) {
      return NextResponse.json({ error: "Property not found" }, { status: 404 });
    }

    if (!cachedResult.isPublic) {
      const session = await getServerSession();
      const canViewUnpublished = session
        ? await canManageProperty(session, cachedResult.property.id)
        : false;
      if (!canViewUnpublished) {
        return NextResponse.json({ error: "Property not found" }, { status: 404 });
      }
      return NextResponse.json({ property: cachedResult.property });
    }

    const res = NextResponse.json({ property: cachedResult.property });
    res.headers.set("Cache-Control", "public, s-maxage=30, stale-while-revalidate=30");
    res.headers.set("X-Cache", cacheHit ? "HIT" : "MISS");
    return res;
  } catch (error) {
    console.error("Fetch property detail error:", error);
    return NextResponse.json({ error: "Failed to fetch property details" }, { status: 500 });
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuth([Role.PG_OWNER, Role.SUPER_ADMIN]);
    if ("errorResponse" in auth) return auth.errorResponse;

    const { id } = await params;
    const property = await prisma.pGProperty.findUnique({
      where: { id },
      include: { owner: true },
    });

    if (!property) {
      return NextResponse.json({ error: "Property not found" }, { status: 404 });
    }

    // Hide unpublished or unapproved listings from public viewers
    if (!property.isPublished || property.verificationStatus !== PropertyVerificationStatus.APPROVED) {
      const session = await getServerSession();
      const canViewUnpublished = session ? await canManageProperty(session, property.id) : false;
      if (!canViewUnpublished) {
        return NextResponse.json({ error: "Property not found" }, { status: 404 });
      }
    }

    if (auth.user.role !== Role.SUPER_ADMIN && property.owner.userId !== auth.user.userId) {
      return NextResponse.json({ error: "Forbidden: Not your property" }, { status: 403 });
    }

    await prisma.pGProperty.delete({ where: { id } });
    await Promise.all([
      invalidateCachePrefix(`property:detail:${id}`),
      invalidateCachePrefix("properties:list:"),
    ]);

    return NextResponse.json({ message: "Property deleted successfully" });
  } catch (error) {
    console.error("Delete property error:", error);
    return NextResponse.json({ error: "Failed to delete property" }, { status: 500 });
  }
}
