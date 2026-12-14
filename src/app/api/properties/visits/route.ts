export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db/prisma";
import { getServerSession } from "@/lib/auth/jwt";
import { requireAuth } from "@/lib/auth/rbac";
import { resolveScopedPropertyAccess } from "@/lib/auth/ownership";
import { Role } from "@/lib/constants";
import { z } from "zod";
import { enforceRateLimit } from "@/lib/rateLimit";

const createVisitSchema = z.object({
  propertyId: z.string().min(1, "Property ID is required"),
  name: z.string().min(2, "Name must be at least 2 characters"),
  phone: z.string().min(10, "Valid 10-digit phone number is required"),
  email: z.string().email().optional().or(z.literal("")),
  visitDate: z.string().min(1, "Visit date is required"),
  timeSlot: z.enum(["MORNING", "AFTERNOON", "EVENING"]),
  sharingInterest: z.enum(["SINGLE", "DOUBLE", "TRIPLE", "FOUR_PLUS"]).optional(),
  notes: z.string().max(500).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const rateLimited = await enforceRateLimit(req, "properties:visits", 12, 60);
    if (rateLimited) return rateLimited;

    const body = await req.json();
    const parsed = createVisitSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid input" },
        { status: 400 }
      );
    }

    const { propertyId, name, phone, email, visitDate, timeSlot, sharingInterest, notes } = parsed.data;

    const parsedVisitDate = new Date(visitDate);
    if (Number.isNaN(parsedVisitDate.getTime())) {
      return NextResponse.json({ error: "Invalid visit date format" }, { status: 400 });
    }

    const property = await prisma.pGProperty.findUnique({
      where: { id: propertyId },
      select: { id: true, name: true, ownerId: true, isPublished: true, verificationStatus: true },
    });

    if (!property || !property.isPublished || property.verificationStatus !== "APPROVED") {
      return NextResponse.json({ error: "Property not found or not open for visits" }, { status: 404 });
    }

    // Optional logged-in user check
    const user = await getServerSession();
    const userId = user?.userId || null;

    const visit = await prisma.propertyVisit.create({
      data: {
        propertyId,
        userId,
        ownerId: property.ownerId,
        name,
        phone,
        email: email || null,
        visitDate: parsedVisitDate,
        timeSlot,
        sharingInterest: sharingInterest || null,
        notes: notes || null,
        status: "SCHEDULED",
      },
      include: {
        property: {
          select: {
            id: true,
            name: true,
            address: {
              select: {
                locality: true,
                city: true,
                addressLine1: true,
              },
            },
          },
        },
      },
    });

    return NextResponse.json(
      {
        message: "Visit scheduled successfully",
        visit,
      },
      { status: 201 }
    );
  } catch (error: any) {
    console.error("Create property visit error:", error);
    return NextResponse.json(
      { error: "Failed to schedule property visit" },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth();
    if ("errorResponse" in auth) return auth.errorResponse;
    const user = auth.user;

    const { searchParams } = new URL(req.url);
    const propertyId = searchParams.get("propertyId");

    let where: Record<string, unknown> = {};

    if (user.role === Role.CUSTOMER_TENANT) {
      where.userId = user.userId;
    } else if (user.role === Role.PG_OWNER || user.role === Role.PG_STAFF) {
      const scope = await resolveScopedPropertyAccess(user);
      if ("errorResponse" in scope) {
        return NextResponse.json({ visits: [] });
      }
      if (scope.access.staffPropertyId) {
        if (propertyId && propertyId !== scope.access.staffPropertyId) {
          return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }
        where.propertyId = scope.access.staffPropertyId;
      } else if (scope.access.ownerId) {
        where.ownerId = scope.access.ownerId;
        if (propertyId) {
          where.property = { id: propertyId, ownerId: scope.access.ownerId };
        }
      }
    } else if (user.role === Role.SUPER_ADMIN) {
      if (propertyId) where.propertyId = propertyId;
    } else {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const visits = await prisma.propertyVisit.findMany({
      where,
      orderBy: { visitDate: "asc" },
      include: {
        property: {
          select: {
            id: true,
            name: true,
            address: true,
          },
        },
      },
    });

    return NextResponse.json({ visits });
  } catch (error: any) {
    console.error("Fetch visits error:", error);
    return NextResponse.json(
      { error: "Failed to fetch property visits" },
      { status: 500 }
    );
  }
}

const updateVisitSchema = z.object({
  visitId: z.string().min(1, "Visit ID is required"),
  status: z.enum(["SCHEDULED", "COMPLETED", "CANCELLED", "NO_SHOW"]),
  notes: z.string().max(500).optional(),
});

export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireAuth([Role.PG_OWNER, Role.PG_STAFF, Role.SUPER_ADMIN]);
    if ("errorResponse" in auth) return auth.errorResponse;
    const user = auth.user;

    const body = await req.json();
    const parsed = updateVisitSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid visit update payload" },
        { status: 400 }
      );
    }

    const { visitId, status, notes } = parsed.data;
    const existingVisit = await prisma.propertyVisit.findUnique({
      where: { id: visitId },
      select: { id: true, propertyId: true, ownerId: true, notes: true },
    });

    if (!existingVisit) {
      return NextResponse.json({ error: "Visit not found" }, { status: 404 });
    }

    if (user.role === Role.PG_OWNER || user.role === Role.PG_STAFF) {
      const scope = await resolveScopedPropertyAccess(user);
      if ("errorResponse" in scope) return scope.errorResponse;

      if (scope.access.staffPropertyId && scope.access.staffPropertyId !== existingVisit.propertyId) {
        return NextResponse.json({ error: "Forbidden for this property" }, { status: 403 });
      }
      if (scope.access.ownerId && scope.access.ownerId !== existingVisit.ownerId) {
        return NextResponse.json({ error: "Forbidden for this owner" }, { status: 403 });
      }
    }

    const updated = await prisma.propertyVisit.update({
      where: { id: visitId },
      data: {
        status,
        ...(notes !== undefined ? { notes } : {}),
      },
      include: {
        property: {
          select: { id: true, name: true, address: true },
        },
      },
    });

    return NextResponse.json({ visit: updated });
  } catch (error: any) {
    console.error("Update visit error:", error);
    return NextResponse.json(
      { error: "Failed to update visit status" },
      { status: 500 }
    );
  }
}
