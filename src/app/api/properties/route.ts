export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db/prisma";
import { requireAuth } from "@/lib/auth/rbac";
import { getServerSession } from "@/lib/auth/jwt";
import { createPropertySchema } from "@/lib/validators";
import {
  BedStatus,
  PropertyVerificationStatus,
  Role,
  GenderPreference,
  FALLBACK_AMENITY_CODE_MAP,
} from "@/lib/constants";
import { getOrComputeCached, invalidateCachePrefix } from "@/lib/cache/redisCache";
import { computePropertyRankScore, scoreSearchRelevance } from "@/lib/search/ranking";
import { generateSecureReference } from "@/lib/billing/split";
import { createRoomsWithBeds, validateUniqueRoomNumbers } from "@/lib/properties/rooms";

// ─── Shared include for property listings ────────────────────────────────────
// Only fetches the first media items + capped amenities to cut payload & DB round-trips.
const LISTING_INCLUDE = {
  address: {
    select: {
      city: true,
      locality: true,
      area: true,
      addressLine1: true,
      latitude: true,
      longitude: true,
    },
  },
  mediaItems: {
    where: { status: "READY", deletedAt: null },
    orderBy: { sortOrder: "asc" },
    take: 5,
    select: {
      url: true,
      blurData: true,
      variants: true,
      sortOrder: true,
    },
  },
  media: {
    orderBy: { sortOrder: "asc" },
    take: 5,
    select: { url: true, sortOrder: true, isCover: true },
  },
  propertyAmenities: {
    take: 8,
    select: {
      amenity: {
        select: { id: true, name: true, iconName: true, code: true },
      },
    },
  },
  virtualTours: {
    select: { id: true },
    take: 1,
  },
  rooms: {
    where: { isActive: true },
    select: {
      id: true,
      roomNumber: true,
      floorNumber: true,
      sharingType: true,
      monthlyRent: true,
      hasAttachedBath: true,
      hasBalcony: true,
      hasAirCondition: true,
      beds: {
        select: { status: true },
      },
    },
    orderBy: [{ floorNumber: "asc" }, { roomNumber: "asc" }],
  },
} as const;

async function getPropertyRatings(ids: string[]) {
  if (ids.length === 0) return new Map<string, { avg: number; count: number }>();
  try {
    const agg = await prisma.review.groupBy({
      by: ["propertyId"],
      where: { propertyId: { in: ids }, isApproved: true },
      _avg: { rating: true },
      _count: { rating: true },
    });
    return new Map(
      agg.map((r) => [r.propertyId, { avg: r._avg.rating ?? 0, count: r._count.rating }])
    );
  } catch (err) {
    console.warn("Property ratings aggregation failed, continuing without ratings:", err);
    return new Map<string, { avg: number; count: number }>();
  }
}

async function queryWithRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch {
    await new Promise((resolve) => setTimeout(resolve, 250));
    return await fn();
  }
}

function buildCanonicalCacheKey(searchParams: URLSearchParams): string {
  const entries = Array.from(searchParams.entries())
    .filter(([, v]) => v !== "")
    .sort(([a], [b]) => a.localeCompare(b));
  const canonical = new URLSearchParams(entries).toString();
  return `properties:list:${canonical || "default"}`;
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const city = searchParams.get("city");
    const locality = searchParams.get("locality");
    const propertyType = searchParams.get("propertyType");
    const gender = searchParams.get("gender") as GenderPreference | null;
    const food = searchParams.get("food");
    const minRent = searchParams.get("minRent");
    const maxRent = searchParams.get("maxRent");
    const sharing = searchParams.get("sharing");
    const search = searchParams.get("search");
    const latParam = searchParams.get("lat");
    const lngParam = searchParams.get("lng");
    const refLat = latParam ? parseFloat(latParam) : NaN;
    const refLng = lngParam ? parseFloat(lngParam) : NaN;
    const hasRefCoords = Number.isFinite(refLat) && Number.isFinite(refLng);

    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10) || 1);
    const limit = Math.min(Math.max(1, parseInt(searchParams.get("limit") || "12", 10) || 12), 24);
    const sortBy = searchParams.get("sortBy") || "createdAt";
    const hasTour = searchParams.get("hasTour") === "true";

    const scope = searchParams.get("scope");
    const session = await getServerSession();
    const isOwnerScope =
      scope === "mine" &&
      Boolean(session && (session.role === Role.PG_OWNER || session.role === Role.SUPER_ADMIN));

    const where: any = {};

    if (isOwnerScope && session?.role === Role.PG_OWNER) {
      const owner = await prisma.ownerProfile.findUnique({
        where: { userId: session.userId },
        select: { id: true },
      });
      if (!owner?.id) {
        return NextResponse.json({
          properties: [],
          pagination: { total: 0, page, limit, totalPages: 1 },
        });
      }
      where.ownerId = owner.id;
    } else if (!isOwnerScope) {
      where.isPublished = true;
      where.verificationStatus = PropertyVerificationStatus.APPROVED;
    }

    if (propertyType && propertyType !== "ALL") where.propertyType = propertyType;

    if (city) {
      where.address = { ...where.address, city: { contains: city, mode: "insensitive" } };
    }

    if (locality) {
      where.address = {
        ...where.address,
        OR: [
          { locality: { contains: locality, mode: "insensitive" } },
          { area: { contains: locality, mode: "insensitive" } },
        ],
      };
    }

    if (gender) where.genderPreference = gender;
    if (food === "true") {
      where.foodOption = { not: "NONE" };
    } else if (food) {
      where.foodOption = food;
    }

    if (hasTour) {
      where.virtualTours = { some: {} };
    }

    if (minRent || maxRent) {
      const minVal = minRent ? parseFloat(minRent) : NaN;
      const maxVal = maxRent ? parseFloat(maxRent) : NaN;
      if (!Number.isNaN(minVal) || !Number.isNaN(maxVal)) {
        where.startingRent = {};
        if (!Number.isNaN(minVal)) where.startingRent.gte = minVal;
        if (!Number.isNaN(maxVal)) where.startingRent.lte = maxVal;
      }
    }

    const hasAirCondition = req.nextUrl.searchParams.get("hasAirCondition") === "true";
    const hasAttachedBath = req.nextUrl.searchParams.get("hasAttachedBath") === "true";
    const hasBalcony = req.nextUrl.searchParams.get("hasBalcony") === "true";

    if (sharing || hasAirCondition || hasAttachedBath || hasBalcony) {
      where.rooms = {
        some: {
          isActive: true,
          ...(sharing ? { sharingType: sharing } : {}),
          ...(hasAirCondition ? { hasAirCondition: true } : {}),
          ...(hasAttachedBath ? { hasAttachedBath: true } : {}),
          ...(hasBalcony ? { hasBalcony: true } : {}),
        },
      };
    }

    const baseWhereWithoutSearch = { ...where };

    if (search) {
      where.OR = [
        { name: { contains: search, mode: "insensitive" } },
        { description: { contains: search, mode: "insensitive" } },
        { address: { city: { contains: search, mode: "insensitive" } } },
        { address: { locality: { contains: search, mode: "insensitive" } } },
        { address: { area: { contains: search, mode: "insensitive" } } },
      ];
    }

    const orderBy: any = {};
    if (sortBy === "priceAsc") orderBy.startingRent = "asc";
    else if (sortBy === "priceDesc") orderBy.startingRent = "desc";
    else orderBy.createdAt = "desc";

    const isPublic = !isOwnerScope;
    const cacheKey = isPublic ? buildCanonicalCacheKey(req.nextUrl.searchParams) : null;

    const computePayload = async () => {
      const useSmartRanking = sortBy === "createdAt" || hasRefCoords || Boolean(search);

      if (!useSmartRanking) {
        const [total, properties] = await queryWithRetry(() =>
          Promise.all([
            prisma.pGProperty.count({ where }),
            prisma.pGProperty.findMany({
              where,
              skip: (page - 1) * limit,
              take: limit,
              orderBy,
              include: LISTING_INCLUDE as any,
            }),
          ])
        );

        const ids = properties.map((p: any) => p.id);
        const ratings = await getPropertyRatings(ids);
        const formatted = properties.map((pg: any) => {
          const { avg: avgRating, count: reviewCount } = ratings.get(pg.id) ?? { avg: 0, count: 0 };
          let availableBedsCount = 0;
          for (const room of pg.rooms || []) {
            for (const b of room.beds || []) {
              if (b.status === BedStatus.AVAILABLE) availableBedsCount++;
            }
          }
          return {
            ...pg,
            avgRating: parseFloat(avgRating.toFixed(1)),
            reviewCount,
            availableBedsCount,
          };
        });

        return {
          properties: formatted,
          pagination: {
            total,
            page,
            limit,
            totalPages: Math.max(1, Math.ceil(total / limit)),
          },
        };
      }

      // Stage 1 (Low-Egress Candidate Scoring): Fetch lightweight fields only for up to 48 candidates
      const candidateSelect = {
        id: true,
        name: true,
        ...(search ? { description: true } : {}),
        verificationStatus: true,
        createdAt: true,
        address: {
          select: {
            city: true,
            locality: true,
            area: true,
            latitude: true,
            longitude: true,
          },
        },
        virtualTours: { select: { id: true }, take: 1 },
        rooms: {
          where: { isActive: true },
          select: { beds: { select: { status: true } } },
        },
      } as const;

      const candidateTake = Math.min(240, Math.max(48, page * limit));

      let [total, candidates] = await queryWithRetry(() =>
        Promise.all([
          prisma.pGProperty.count({ where }),
          prisma.pGProperty.findMany({
            where,
            take: candidateTake,
            orderBy,
            select: candidateSelect as any,
          }),
        ])
      );

      // Fuzzy Damerau-Levenshtein + BM25 fallback if strict substring search found 0 rows
      let fuzzyFiltered = false;
      if (search && candidates.length === 0) {
        const fuzzyPool = await queryWithRetry(() =>
          prisma.pGProperty.findMany({
            where: baseWhereWithoutSearch,
            take: candidateTake,
            orderBy: { createdAt: "desc" },
            select: { ...candidateSelect, description: true } as any,
          })
        );

        const scoredFuzzy = fuzzyPool
          .map((pg: any) => ({
            pg,
            relevance: scoreSearchRelevance(search, {
              name: pg.name,
              locality: pg.address?.locality,
              area: pg.address?.area,
              city: pg.address?.city,
              description: pg.description,
            }),
          }))
          .filter((item) => item.relevance >= 1.0)
          .sort((a, b) => b.relevance - a.relevance);

        candidates = scoredFuzzy.map((s) => s.pg);
        total = candidates.length;
        fuzzyFiltered = true;
      }

      if (candidates.length === 0) {
        return {
          properties: [],
          pagination: {
            total: 0,
            page,
            limit,
            totalPages: 1,
          },
        };
      }

      const candidateIds = candidates.map((p: any) => p.id);
      const ratings = await getPropertyRatings(candidateIds);

      const rankedCandidates = candidates.map((pg: any) => {
        const { avg: avgRating, count: reviewCount } = ratings.get(pg.id) ?? { avg: 0, count: 0 };

        let totalBedsCount = 0;
        let availableBedsCount = 0;
        for (const room of pg.rooms || []) {
          const beds = room.beds || [];
          totalBedsCount += beds.length;
          for (const b of beds) {
            if (b.status === BedStatus.AVAILABLE) availableBedsCount++;
          }
        }

        const rankScore = computePropertyRankScore(
          {
            avgRating,
            reviewCount,
            availableBedsCount,
            totalBedsCount,
            hasVirtualTour: (pg.virtualTours?.length ?? 0) > 0,
            isVerified: pg.verificationStatus === PropertyVerificationStatus.APPROVED,
            latitude: pg.address?.latitude,
            longitude: pg.address?.longitude,
            name: pg.name,
            locality: pg.address?.locality,
            area: pg.address?.area,
            city: pg.address?.city,
            description: pg.description,
            createdAt: pg.createdAt,
          },
          {
            searchQuery: search || undefined,
            refLat: hasRefCoords ? refLat : undefined,
            refLng: hasRefCoords ? refLng : undefined,
          }
        );

        return {
          id: pg.id as string,
          avgRating: parseFloat(avgRating.toFixed(1)),
          reviewCount,
          availableBedsCount,
          rankScore,
        };
      });

      if (!fuzzyFiltered) {
        rankedCandidates.sort((a, b) => b.rankScore - a.rankScore);
      }

      const pagedMeta = rankedCandidates.slice((page - 1) * limit, page * limit);
      const pagedIds = pagedMeta.map((m) => m.id);

      if (pagedIds.length === 0) {
        return {
          properties: [],
          pagination: {
            total,
            page,
            limit,
            totalPages: Math.max(1, Math.ceil(total / limit)),
          },
        };
      }

      // Stage 2: Hydrate full LISTING_INCLUDE ONLY for the winning page IDs (cuts DB egress ~75%)
      const hydrated = await queryWithRetry(() =>
        prisma.pGProperty.findMany({
          where: { id: { in: pagedIds } },
          include: LISTING_INCLUDE as any,
        })
      );
      const hydratedById = new Map<string, any>(hydrated.map((p: any) => [p.id, p]));

      const paged = pagedMeta
        .map((meta) => {
          const full = hydratedById.get(meta.id);
          if (!full) return null;
          return {
            ...full,
            avgRating: meta.avgRating,
            reviewCount: meta.reviewCount,
            availableBedsCount: meta.availableBedsCount,
            rankScore: meta.rankScore,
          };
        })
        .filter(Boolean);

      return {
        properties: paged,
        pagination: {
          total,
          page,
          limit,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
      };
    };

    if (cacheKey) {
      const { value: payload, cacheHit } = await getOrComputeCached(cacheKey, 60, computePayload);
      const res = NextResponse.json(payload);
      res.headers.set("Cache-Control", "public, s-maxage=60, stale-while-revalidate=30");
      res.headers.set("X-Cache", cacheHit ? "HIT" : "MISS");
      return res;
    }

    const payload = await computePayload();
    return NextResponse.json(payload);
  } catch (error) {
    console.error("Fetch properties error:", error);
    return NextResponse.json({ error: "Failed to fetch properties" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth([Role.PG_OWNER, Role.SUPER_ADMIN]);
    if ("errorResponse" in auth) return auth.errorResponse;

    let owner = await prisma.ownerProfile.findUnique({
      where: { userId: auth.user.userId },
    });

    if (!owner && auth.user.role === Role.SUPER_ADMIN) {
      owner = await prisma.ownerProfile.findFirst();
      if (!owner) {
        owner = await prisma.ownerProfile.create({
          data: {
            userId: auth.user.userId,
            companyName: "StaySphere Corporate",
            isKycVerified: true,
          },
        });
      }
    }

    if (!owner && auth.user.role !== Role.SUPER_ADMIN) {
      return NextResponse.json(
        { error: "Owner profile not found. Please complete profile setup." },
        { status: 400 }
      );
    }

    const body = await req.json();
    const data = createPropertySchema.parse(body);

    const ownerId = owner?.id;
    if (!ownerId) {
      return NextResponse.json({ error: "No owner profile available" }, { status: 400 });
    }

    const baseSlug = data.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    const slug = generateSecureReference(baseSlug || "stay", 3).toLowerCase();

    const isAutoApproved = auth.user.role === Role.SUPER_ADMIN;

    const requestedAmenityIds = Array.isArray(data.amenityIds)
      ? data.amenityIds.map((id) => id.trim()).filter(Boolean)
      : [];
    const candidateAmenityCodes = requestedAmenityIds.map(
      (v) => FALLBACK_AMENITY_CODE_MAP[v.toLowerCase()] || v.toUpperCase()
    );
    const validAmenities =
      requestedAmenityIds.length > 0
        ? await prisma.amenity.findMany({
            where: {
              OR: [
                { id: { in: requestedAmenityIds } },
                { code: { in: candidateAmenityCodes } },
              ],
            },
            select: { id: true },
          })
        : [];

    const configuredRooms = Array.isArray(data.rooms) ? data.rooms : [];
    if (configuredRooms.length > 0) {
      validateUniqueRoomNumbers(configuredRooms);
    }

    const effectiveStartingRent =
      configuredRooms.length > 0
        ? Math.min(...configuredRooms.map((r) => r.monthlyRent))
        : data.startingRent;

    const effectiveSecurityDeposit =
      configuredRooms.length > 0
        ? Math.min(...configuredRooms.map((r) => r.securityDeposit ?? data.securityDeposit))
        : data.securityDeposit;

    const serializedMenuItems =
      typeof data.menuItems === "string"
        ? data.menuItems
        : JSON.stringify(data.menuItems || {});

    const newProperty = await prisma.$transaction(async (tx) => {
      const created = await tx.pGProperty.create({
        data: {
          ownerId,
          slug,
          name: data.name,
          description: data.description,
          propertyType: data.propertyType || "PG",
          genderPreference: data.genderPreference,
          foodOption: data.foodOption,
          menuItems: serializedMenuItems,
          noticePeriodDays: data.noticePeriodDays,
          gateClosingTime: data.gateClosingTime,
          rules: JSON.stringify(data.rules || []),
          startingRent: effectiveStartingRent,
          securityDeposit: effectiveSecurityDeposit,
          maintenanceCharges: data.maintenanceCharges,
          electricityCharges: data.electricityCharges,
          isPublished: isAutoApproved,
          verificationStatus: isAutoApproved
            ? PropertyVerificationStatus.APPROVED
            : PropertyVerificationStatus.PENDING_VERIFICATION,
          address: {
            create: {
              addressLine1: data.address.addressLine1,
              addressLine2: data.address.addressLine2,
              landmark: data.address.landmark,
              locality: data.address.locality,
              area: data.address.area,
              city: data.address.city,
              state: data.address.state,
              pincode: data.address.pincode,
              latitude: data.address.latitude,
              longitude: data.address.longitude,
              googlePlaceId: data.address.googlePlaceId,
            },
          },
          media: {
            create: data.images.map((url, idx) => ({
              url,
              isCover: idx === 0,
              sortOrder: idx,
            })),
          },
          propertyAmenities: {
            create: validAmenities.map((a) => ({
              amenityId: a.id,
            })),
          },
        },
        select: { id: true },
      });

      if (configuredRooms.length > 0) {
        await createRoomsWithBeds(tx, created.id, configuredRooms, {
          startingRent: effectiveStartingRent,
          securityDeposit: effectiveSecurityDeposit,
        });
      }

      return tx.pGProperty.findUniqueOrThrow({
        where: { id: created.id },
        include: {
          address: true,
          media: true,
          rooms: {
            include: { beds: true },
            orderBy: [{ floorNumber: "asc" }, { roomNumber: "asc" }],
          },
        },
      });
    });

    if (!isAutoApproved) {
      try {
        const admins = await prisma.user.findMany({
          where: { role: Role.SUPER_ADMIN, isActive: true },
          select: { id: true },
        });
        const totalBeds = configuredRooms.reduce((sum, r) => sum + Number(r.bedCount || 0), 0);
        const roomSummaryText =
          configuredRooms.length > 0
            ? `${configuredRooms.length} room(s) · ${totalBeds} bed(s)`
            : "pending room inventory";

        const notifications = [
          ...admins.map((admin) => ({
            userId: admin.id,
            title: "New Property Pending Approval",
            message: `${newProperty.name} (${data.address.locality}, ${data.address.city}) with ${roomSummaryText} was submitted by ${auth.user.name} for Admin verification.`,
            link: "/admin?tab=properties",
          })),
          {
            userId: auth.user.userId,
            title: "Property Submitted for Verification",
            message: `${newProperty.name} (${roomSummaryText}) is submitted and awaiting Admin approval before appearing on StaySphere search.`,
            link: "/owner/dashboard",
          },
        ];

        if (notifications.length > 0) {
          await prisma.notification.createMany({ data: notifications });
        }
      } catch (notifErr) {
        console.warn("Property submission notifications failed:", notifErr);
      }
    }

    await Promise.allSettled([
      invalidateCachePrefix("owner:overview:"),
      invalidateCachePrefix("admin:stats:"),
      ...(isAutoApproved ? [invalidateCachePrefix("properties:list:")] : []),
    ]);

    return NextResponse.json(
      {
        property: newProperty,
        approvalRequired: !isAutoApproved,
        message: isAutoApproved
          ? "Property published live."
          : "Property submitted for Admin verification. It will appear publicly once approved.",
      },
      { status: 201 }
    );
  } catch (error: any) {
    if (error?.errors) {
      return NextResponse.json({ error: error.errors[0]?.message || "Validation error" }, { status: 400 });
    }
    if (
      typeof error?.message === "string" &&
      (error.message.includes("Duplicate room number") || error.message.includes("valid room number"))
    ) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error("Create property error:", error);
    return NextResponse.json({ error: "Failed to create property" }, { status: 500 });
  }
}
