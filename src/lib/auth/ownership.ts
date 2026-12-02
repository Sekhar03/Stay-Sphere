import { NextResponse } from "next/server";
import prisma from "@/lib/db/prisma";
import { Role } from "@/lib/constants";
import type { JWTPayload } from "./jwt";

export interface ScopedPropertyAccess {
  unrestricted: boolean;
  propertyWhere: Record<string, unknown>;
  ownerId: string | null;
  staffPropertyId: string | null;
}

/**
 * Resolves the strict property filter for SUPER_ADMIN, PG_OWNER, or PG_STAFF.
 * Returns an errorResponse (never an empty `{}` filter) if an owner/staff profile is missing.
 */
export async function resolveScopedPropertyAccess(
  user: JWTPayload
): Promise<{ access: ScopedPropertyAccess } | { errorResponse: NextResponse }> {
  if (user.role === Role.SUPER_ADMIN) {
    return {
      access: {
        unrestricted: true,
        propertyWhere: {},
        ownerId: null,
        staffPropertyId: null,
      },
    };
  }

  if (user.role === Role.PG_OWNER) {
    const owner = await prisma.ownerProfile.findUnique({
      where: { userId: user.userId },
      select: { id: true },
    });
    if (!owner) {
      return {
        errorResponse: NextResponse.json(
          { error: "Owner profile not found" },
          { status: 403 }
        ),
      };
    }
    return {
      access: {
        unrestricted: false,
        propertyWhere: { ownerId: owner.id },
        ownerId: owner.id,
        staffPropertyId: null,
      },
    };
  }

  if (user.role === Role.PG_STAFF) {
    const staff = await prisma.staffProfile.findUnique({
      where: { userId: user.userId },
      select: { ownerId: true, propertyId: true, isActive: true },
    });
    if (!staff || !staff.isActive) {
      return {
        errorResponse: NextResponse.json(
          { error: "Staff profile not found or inactive" },
          { status: 403 }
        ),
      };
    }
    return {
      access: {
        unrestricted: false,
        propertyWhere: staff.propertyId
          ? { id: staff.propertyId }
          : { ownerId: staff.ownerId },
        ownerId: staff.ownerId,
        staffPropertyId: staff.propertyId ?? null,
      },
    };
  }

  return {
    errorResponse: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
  };
}

/**
 * Verifies whether the authenticated user (SUPER_ADMIN, owning PG_OWNER, or assigned PG_STAFF)
 * is authorized to read or mutate the given propertyId.
 */
export async function canManageProperty(
  user: JWTPayload,
  propertyId: string
): Promise<boolean> {
  if (user.role === Role.SUPER_ADMIN) return true;

  const property = await prisma.pGProperty.findUnique({
    where: { id: propertyId },
    select: { id: true, ownerId: true },
  });
  if (!property) return false;

  const scope = await resolveScopedPropertyAccess(user);
  if ("errorResponse" in scope) return false;

  if (scope.access.staffPropertyId) {
    return property.id === scope.access.staffPropertyId;
  }
  return property.ownerId === scope.access.ownerId;
}
