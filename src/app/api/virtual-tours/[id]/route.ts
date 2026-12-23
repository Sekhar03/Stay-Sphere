export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db/prisma";
import { requireAuth } from "@/lib/auth/rbac";
import { Role } from "@/lib/constants";
import { updateVirtualTourSchema } from "@/lib/validators";
import { invalidateCachePrefix } from "@/lib/cache/redisCache";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuth([Role.PG_OWNER, Role.SUPER_ADMIN]);
    if ("errorResponse" in auth) return auth.errorResponse;

    const { id } = await params;
    const tour = await prisma.virtualTour.findUnique({
      where: { id },
      include: {
        property: {
          include: { owner: true },
        },
      },
    });

    if (!tour) {
      return NextResponse.json({ error: "Virtual tour not found" }, { status: 404 });
    }

    if (
      auth.user.role !== Role.SUPER_ADMIN &&
      tour.property.owner.userId !== auth.user.userId
    ) {
      return NextResponse.json({ error: "Unauthorized for this property" }, { status: 403 });
    }

    const body = await req.json();
    const data = updateVirtualTourSchema.parse(body);

    const updated = await prisma.virtualTour.update({
      where: { id },
      data: {
        ...(data.roomId !== undefined ? { roomId: data.roomId } : {}),
        ...(data.title !== undefined ? { title: data.title } : {}),
        ...(data.assetType !== undefined ? { assetType: data.assetType } : {}),
        ...(data.assetUrl !== undefined ? { assetUrl: data.assetUrl } : {}),
        ...(data.sortOrder !== undefined ? { sortOrder: data.sortOrder } : {}),
        ...(data.hotspotsJson !== undefined
          ? {
              hotspotsJson:
                typeof data.hotspotsJson === "string"
                  ? data.hotspotsJson
                  : JSON.stringify(data.hotspotsJson ?? []),
            }
          : {}),
      },
    });

    await Promise.allSettled([
      invalidateCachePrefix(`property:detail:${tour.propertyId}`),
      invalidateCachePrefix(`property:detail:${tour.property.slug}`),
      invalidateCachePrefix("properties:list:"),
    ]);

    return NextResponse.json({ virtualTour: updated });
  } catch (error: any) {
    console.error("Update virtual tour error:", error);
    if (error?.name === "ZodError") {
      return NextResponse.json(
        { error: "Validation error", details: error.errors },
        { status: 400 }
      );
    }
    return NextResponse.json({ error: "Failed to update virtual tour" }, { status: 500 });
  }
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuth([Role.PG_OWNER, Role.SUPER_ADMIN]);
    if ("errorResponse" in auth) return auth.errorResponse;

    const { id } = await params;
    const tour = await prisma.virtualTour.findUnique({
      where: { id },
      include: {
        property: {
          include: { owner: true },
        },
      },
    });

    if (!tour) {
      return NextResponse.json({ error: "Virtual tour not found" }, { status: 404 });
    }

    if (
      auth.user.role !== Role.SUPER_ADMIN &&
      tour.property.owner.userId !== auth.user.userId
    ) {
      return NextResponse.json({ error: "Unauthorized for this property" }, { status: 403 });
    }

    await prisma.virtualTour.delete({ where: { id } });

    await Promise.allSettled([
      invalidateCachePrefix(`property:detail:${tour.propertyId}`),
      invalidateCachePrefix(`property:detail:${tour.property.slug}`),
      invalidateCachePrefix("properties:list:"),
    ]);

    return NextResponse.json({ message: "Virtual tour deleted successfully" });
  } catch (error) {
    console.error("Delete virtual tour error:", error);
    return NextResponse.json({ error: "Failed to delete virtual tour" }, { status: 500 });
  }
}
