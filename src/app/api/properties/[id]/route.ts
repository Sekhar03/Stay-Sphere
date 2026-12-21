export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db/prisma";
import { requireAuth } from "@/lib/auth/rbac";
import { getServerSession } from "@/lib/auth/jwt";
import { canManageProperty } from "@/lib/auth/ownership";
import { PropertyVerificationStatus, Role, FALLBACK_AMENITY_CODE_MAP } from "@/lib/constants";
import { updatePropertySchema } from "@/lib/validators";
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
          foodIncluded: property.foodOption !== "NONE",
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

    if (auth.user.role !== Role.SUPER_ADMIN && property.owner?.userId !== auth.user.userId) {
      return NextResponse.json({ error: "Forbidden: Not your property" }, { status: 403 });
    }

    await prisma.pGProperty.delete({ where: { id } });
    await Promise.all([
      invalidateCachePrefix(`property:detail:${id}`),
      invalidateCachePrefix(`property:detail:${property.slug}`),
      invalidateCachePrefix("properties:list:"),
      invalidateCachePrefix("owner:overview:"),
      invalidateCachePrefix("admin:stats:"),
    ]);

    return NextResponse.json({ message: "Property deleted successfully" });
  } catch (error) {
    console.error("Delete property error:", error);
    return NextResponse.json({ error: "Failed to delete property" }, { status: 500 });
  }
}

export async function PATCH(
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

    if (auth.user.role !== Role.SUPER_ADMIN && property.owner?.userId !== auth.user.userId) {
      return NextResponse.json({ error: "Forbidden: Not your property" }, { status: 403 });
    }

    const body = await req.json();
    const data = updatePropertySchema.parse(body);

    const shouldResubmitToPending =
      auth.user.role !== Role.SUPER_ADMIN &&
      (data.resubmit || property.verificationStatus === PropertyVerificationStatus.REJECTED);

    const serializedMenuItems =
      data.menuItems === undefined
        ? undefined
        : typeof data.menuItems === "string"
        ? data.menuItems
        : JSON.stringify(data.menuItems || {});

    const updated = await prisma.$transaction(async (tx) => {
      const saved = await tx.pGProperty.update({
        where: { id },
        data: {
          ...(data.name !== undefined ? { name: data.name } : {}),
          ...(data.description !== undefined ? { description: data.description } : {}),
          ...(data.propertyType !== undefined ? { propertyType: data.propertyType } : {}),
          ...(data.genderPreference !== undefined ? { genderPreference: data.genderPreference } : {}),
          ...(data.foodOption !== undefined ? { foodOption: data.foodOption } : {}),
          ...(serializedMenuItems !== undefined ? { menuItems: serializedMenuItems } : {}),
          ...(data.noticePeriodDays !== undefined ? { noticePeriodDays: data.noticePeriodDays } : {}),
          ...(data.gateClosingTime !== undefined ? { gateClosingTime: data.gateClosingTime } : {}),
          ...(data.rules !== undefined ? { rules: JSON.stringify(data.rules) } : {}),
          ...(data.startingRent !== undefined ? { startingRent: data.startingRent } : {}),
          ...(data.securityDeposit !== undefined ? { securityDeposit: data.securityDeposit } : {}),
          ...(data.maintenanceCharges !== undefined ? { maintenanceCharges: data.maintenanceCharges } : {}),
          ...(data.electricityCharges !== undefined ? { electricityCharges: data.electricityCharges } : {}),
          ...(shouldResubmitToPending
            ? {
                verificationStatus: PropertyVerificationStatus.PENDING_VERIFICATION,
                isPublished: false,
                rejectionReason: null,
              }
            : {}),
        },
      });

      if (data.address !== undefined) {
        await tx.propertyAddress.upsert({
          where: { propertyId: id },
          update: {
            addressLine1: data.address.addressLine1,
            addressLine2: data.address.addressLine2 ?? null,
            landmark: data.address.landmark ?? null,
            locality: data.address.locality,
            area: data.address.area || data.address.locality,
            city: data.address.city,
            state: data.address.state,
            pincode: data.address.pincode,
            latitude: data.address.latitude,
            longitude: data.address.longitude,
            ...(data.address.googlePlaceId !== undefined ? { googlePlaceId: data.address.googlePlaceId } : {}),
          },
          create: {
            propertyId: id,
            addressLine1: data.address.addressLine1,
            addressLine2: data.address.addressLine2 ?? null,
            landmark: data.address.landmark ?? null,
            locality: data.address.locality,
            area: data.address.area || data.address.locality,
            city: data.address.city,
            state: data.address.state,
            pincode: data.address.pincode,
            latitude: data.address.latitude,
            longitude: data.address.longitude,
            googlePlaceId: data.address.googlePlaceId ?? null,
          },
        });
      }

      if (data.images !== undefined) {
        await tx.propertyMedia.deleteMany({ where: { propertyId: id } });
        await tx.propertyMedia.createMany({
          data: data.images.map((url, idx) => ({
            propertyId: id,
            url,
            isCover: idx === 0,
            sortOrder: idx,
          })),
        });
      }

      if (data.amenityIds !== undefined) {
        const requested = data.amenityIds.map((v) => v.trim()).filter(Boolean);
        const codes = requested.map(
          (v) => FALLBACK_AMENITY_CODE_MAP[v.toLowerCase()] || v.toUpperCase()
        );
        const validAmenities = requested.length
          ? await tx.amenity.findMany({
              where: { OR: [{ id: { in: requested } }, { code: { in: codes } }] },
              select: { id: true },
            })
          : [];
        await tx.propertyAmenity.deleteMany({ where: { propertyId: id } });
        if (validAmenities.length > 0) {
          await tx.propertyAmenity.createMany({
            data: validAmenities.map((a) => ({ propertyId: id, amenityId: a.id })),
          });
        }
      }

      return tx.pGProperty.findUnique({
        where: { id },
        include: { address: true, media: true, rooms: { include: { beds: true } } },
      });
    });

    if (shouldResubmitToPending && updated) {
      try {
        const admins = await prisma.user.findMany({
          where: { role: Role.SUPER_ADMIN, isActive: true },
          select: { id: true },
        });
        if (admins.length > 0) {
          await prisma.notification.createMany({
            data: admins.map((admin) => ({
              userId: admin.id,
              title: "Property Resubmitted for Approval",
              message: `${updated.name} was updated by ${auth.user.name} and resubmitted for verification.`,
              link: "/admin?tab=properties",
            })),
          });
        }
      } catch (notifErr) {
        console.warn("Admin resubmit notification failed:", notifErr);
      }
    }

    await Promise.allSettled([
      invalidateCachePrefix(`property:detail:${id}`),
      invalidateCachePrefix(`property:detail:${property.slug}`),
      invalidateCachePrefix("properties:list:"),
      invalidateCachePrefix("owner:overview:"),
      invalidateCachePrefix("admin:stats:"),
    ]);

    return NextResponse.json({
      property: updated,
      resubmitted: shouldResubmitToPending,
    });
  } catch (error: any) {
    if (error?.errors) {
      return NextResponse.json({ error: error.errors[0]?.message || "Validation error" }, { status: 400 });
    }
    console.error("Update property error:", error);
    return NextResponse.json({ error: "Failed to update property" }, { status: 500 });
  }
}
