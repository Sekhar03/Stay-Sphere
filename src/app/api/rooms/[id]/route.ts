export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db/prisma";
import { requireAuth } from "@/lib/auth/rbac";
import { Role } from "@/lib/constants";
import { updateRoomSchema } from "@/lib/validators";
import { invalidateCachePrefix } from "@/lib/cache/redisCache";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuth([Role.PG_OWNER, Role.SUPER_ADMIN]);
    if ("errorResponse" in auth) return auth.errorResponse;

    const { id } = await params;
    const room = await prisma.room.findUnique({
      where: { id },
      include: {
        property: {
          include: { owner: true },
        },
      },
    });

    if (!room) {
      return NextResponse.json({ error: "Room not found" }, { status: 404 });
    }

    if (
      auth.user.role !== Role.SUPER_ADMIN &&
      room.property.owner.userId !== auth.user.userId
    ) {
      return NextResponse.json({ error: "Unauthorized for this property" }, { status: 403 });
    }

    const body = await req.json();
    const data = updateRoomSchema.parse(body);

    const updated = await prisma.$transaction(async (tx) => {
      const saved = await tx.room.update({
        where: { id },
        data: {
          ...(data.roomNumber !== undefined ? { roomNumber: data.roomNumber } : {}),
          ...(data.floorNumber !== undefined ? { floorNumber: data.floorNumber } : {}),
          ...(data.sharingType !== undefined ? { sharingType: data.sharingType } : {}),
          ...(data.monthlyRent !== undefined ? { monthlyRent: data.monthlyRent } : {}),
          ...(data.securityDeposit !== undefined ? { securityDeposit: data.securityDeposit } : {}),
          ...(data.hasAttachedBath !== undefined ? { hasAttachedBath: data.hasAttachedBath } : {}),
          ...(data.hasBalcony !== undefined ? { hasBalcony: data.hasBalcony } : {}),
          ...(data.hasAirCondition !== undefined ? { hasAirCondition: data.hasAirCondition } : {}),
          ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
        },
        include: { beds: true },
      });

      // Keep property.startingRent synchronized with the lowest active room rent
      const activeRooms = await tx.room.findMany({
        where: { propertyId: room.propertyId, isActive: true },
        select: { monthlyRent: true },
      });
      if (activeRooms.length > 0) {
        const minRent = Math.min(...activeRooms.map((r) => r.monthlyRent));
        await tx.pGProperty.update({
          where: { id: room.propertyId },
          data: { startingRent: minRent },
        });
      }

      return saved;
    });

    await Promise.allSettled([
      invalidateCachePrefix(`property:detail:${room.propertyId}`),
      invalidateCachePrefix(`property:detail:${room.property.slug}`),
      invalidateCachePrefix("properties:list:"),
      invalidateCachePrefix("owner:overview:"),
    ]);

    return NextResponse.json({ room: updated });
  } catch (error: any) {
    console.error("Update room error:", error);
    if (error?.name === "ZodError") {
      return NextResponse.json(
        { error: "Validation error", details: error.errors },
        { status: 400 }
      );
    }
    return NextResponse.json({ error: "Failed to update room" }, { status: 500 });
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
    const room = await prisma.room.findUnique({
      where: { id },
      include: {
        property: {
          include: { owner: true },
        },
        beds: true,
      },
    });

    if (!room) {
      return NextResponse.json({ error: "Room not found" }, { status: 404 });
    }

    if (
      auth.user.role !== Role.SUPER_ADMIN &&
      room.property.owner.userId !== auth.user.userId
    ) {
      return NextResponse.json({ error: "Unauthorized for this property" }, { status: 403 });
    }

    const bedIds = room.beds.map((b) => b.id);

    const [activeAllocations, activeBookings] = await Promise.all([
      bedIds.length > 0
        ? prisma.tenantAllocation.count({
            where: { bedId: { in: bedIds }, isActive: true },
          })
        : 0,
      prisma.booking.count({
        where: {
          roomId: id,
          status: { in: ["AWAITING_PAYMENT", "PENDING_PAYMENT", "CONFIRMED", "CHECKED_IN"] },
        },
      }),
    ]);

    if (activeAllocations > 0 || activeBookings > 0) {
      return NextResponse.json(
        {
          error:
            "Cannot delete a room with active tenants or pending/confirmed bookings. Mark it inactive or move residents first.",
        },
        { status: 409 }
      );
    }

    await prisma.$transaction(async (tx) => {
      await tx.room.delete({ where: { id } });

      const remainingRooms = await tx.room.findMany({
        where: { propertyId: room.propertyId, isActive: true },
        select: { monthlyRent: true },
      });
      if (remainingRooms.length > 0) {
        const minRent = Math.min(...remainingRooms.map((r) => r.monthlyRent));
        await tx.pGProperty.update({
          where: { id: room.propertyId },
          data: { startingRent: minRent },
        });
      }
    });

    await Promise.allSettled([
      invalidateCachePrefix(`property:detail:${room.propertyId}`),
      invalidateCachePrefix(`property:detail:${room.property.slug}`),
      invalidateCachePrefix("properties:list:"),
      invalidateCachePrefix("owner:overview:"),
    ]);

    return NextResponse.json({ message: "Room deleted successfully" });
  } catch (error) {
    console.error("Delete room error:", error);
    return NextResponse.json({ error: "Failed to delete room" }, { status: 500 });
  }
}
