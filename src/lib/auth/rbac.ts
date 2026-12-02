import crypto from "crypto";
import { Role } from "@/lib/constants";
import { getServerSession, JWTPayload } from "./jwt";
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db/prisma";

export async function requireAuth(
  allowedRoles?: Role[],
  requiredPermission?: string
): Promise<{ user: JWTPayload } | { errorResponse: NextResponse }> {
  const session = await getServerSession();

  if (!session) {
    return {
      errorResponse: NextResponse.json(
        { error: "Authentication required. Please sign in." },
        { status: 401 }
      ),
    };
  }

  // Re-verify account active status & live role from DB so suspended/demoted
  // accounts lose access immediately instead of waiting for 7-day JWT expiry.
  const dbUser = await prisma.user.findUnique({
    where: { id: session.userId },
    select: {
      id: true,
      role: true,
      isActive: true,
      email: true,
      name: true,
      ownerProfile: { select: { id: true } },
      staffProfile: {
        select: {
          isActive: true,
          ownerId: true,
          propertyId: true,
          staffRole: true,
          permissions: true,
        },
      },
    },
  });

  if (!dbUser || !dbUser.isActive) {
    return {
      errorResponse: NextResponse.json(
        { error: "Session invalid or account is deactivated." },
        { status: 401 }
      ),
    };
  }

  const liveRole = dbUser.role as Role;
  let livePermissions: string[] = session.permissions || [];
  if (liveRole === Role.PG_STAFF) {
    if (!dbUser.staffProfile || !dbUser.staffProfile.isActive) {
      return {
        errorResponse: NextResponse.json(
          { error: "Forbidden: Staff account is inactive." },
          { status: 403 }
        ),
      };
    }
    try {
      livePermissions = JSON.parse(dbUser.staffProfile.permissions || "[]");
    } catch {
      livePermissions = [];
    }
  }

  const effectiveUser: JWTPayload = {
    userId: dbUser.id,
    email: dbUser.email,
    name: dbUser.name,
    role: liveRole,
    ownerId: dbUser.ownerProfile?.id || dbUser.staffProfile?.ownerId || undefined,
    propertyId: dbUser.staffProfile?.propertyId || undefined,
    staffRole: dbUser.staffProfile?.staffRole || undefined,
    permissions: livePermissions,
  };

  // Super Admin has full platform access
  if (effectiveUser.role === Role.SUPER_ADMIN) {
    return { user: effectiveUser };
  }

  // Check role authorization
  if (allowedRoles && allowedRoles.length > 0) {
    if (!allowedRoles.includes(effectiveUser.role)) {
      return {
        errorResponse: NextResponse.json(
          { error: "Forbidden: You do not have permission to access this resource." },
          { status: 403 }
        ),
      };
    }
  }

  // If PG_STAFF, check granular permission if provided
  if (effectiveUser.role === Role.PG_STAFF && requiredPermission) {
    if (!livePermissions.includes(requiredPermission)) {
      return {
        errorResponse: NextResponse.json(
          { error: `Forbidden: Missing required staff permission: ${requiredPermission}` },
          { status: 403 }
        ),
      };
    }
  }

  return { user: effectiveUser };
}

export function timingSafeSecretMatch(provided: string | null | undefined, expected: string | undefined): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Authorizes cron jobs via CRON_SECRET (Bearer token or x-cron-secret header)
 * or an authenticated SUPER_ADMIN session. Never fails open when CRON_SECRET is unset.
 */
export async function verifyCronOrAdminAuth(req: NextRequest): Promise<NextResponse | null> {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = req.headers.get("authorization");
  const bearerToken = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
  const headerSecret = req.headers.get("x-cron-secret");

  if (cronSecret && cronSecret.trim().length > 0) {
    if (
      timingSafeSecretMatch(bearerToken, cronSecret) ||
      timingSafeSecretMatch(headerSecret, cronSecret)
    ) {
      return null;
    }
  }

  const adminCheck = await requireAuth([Role.SUPER_ADMIN]);
  if ("errorResponse" in adminCheck) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return null;
}
