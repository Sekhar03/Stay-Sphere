export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from "next/server";
import { getServerSession, TOKEN_COOKIE_NAME } from "@/lib/auth/jwt";
import prisma, { getDbFailoverStatus } from "@/lib/db/prisma";

export async function GET(req: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ user: null });
  }

  const isHttps =
    req.nextUrl.protocol === "https:" ||
    req.headers.get("x-forwarded-proto") === "https";

  const userSelect = {
    id: true,
    name: true,
    email: true,
    phone: true,
    role: true,
    isActive: true,
    avatarUrl: true,
    ownerProfile: true,
    staffProfile: {
      include: {
        property: {
          select: { id: true, name: true, slug: true },
        },
      },
    },
    tenantProfile: {
      include: {
        currentBed: {
          include: {
            room: {
              include: {
                property: true,
              },
            },
          },
        },
        allocations: {
          where: { isActive: true },
          take: 1,
          include: {
            bed: {
              include: {
                room: {
                  include: {
                    property: true,
                  },
                },
              },
            },
          },
        },
      },
    },
  } as const;

  let user: any = null;
  let dbUnavailable = false;
  try {
    user = await prisma.user.findUnique({
      where: { id: session.userId },
      select: userSelect,
    });
    if (!user && session.email && getDbFailoverStatus().activeRole === "secondary") {
      user = await prisma.user.findUnique({
        where: { email: session.email },
        select: userSelect,
      });
    }
  } catch (err) {
    console.warn("/api/auth/me DB lookup failed transiently, preserving JWT session:", err);
    dbUnavailable = true;
  }

  const isDegradedRead = dbUnavailable || getDbFailoverStatus().activeRole === "secondary";

  if (!user) {
    if (isDegradedRead) {
      return NextResponse.json({
        user: {
          id: session.userId,
          name: session.name,
          email: session.email,
          role: session.role,
          isActive: true,
        },
      });
    }
    const res = NextResponse.json({ user: null });
    res.cookies.set({
      name: TOKEN_COOKIE_NAME,
      value: "",
      httpOnly: true,
      secure: isHttps,
      sameSite: "lax",
      path: "/",
      expires: new Date(0),
    });
    return res;
  }

  if (!user.isActive) {
    const res = NextResponse.json({ user: null });
    res.cookies.set({
      name: TOKEN_COOKIE_NAME,
      value: "",
      httpOnly: true,
      secure: isHttps,
      sameSite: "lax",
      path: "/",
      expires: new Date(0),
    });
    return res;
  }

  if (user.role === "PG_STAFF") {
    const hasStaffProfile = Boolean(user.staffProfile);
    if ((!hasStaffProfile && !isDegradedRead) || (hasStaffProfile && !user.staffProfile.isActive)) {
      const res = NextResponse.json({ user: null });
      res.cookies.set({
        name: TOKEN_COOKIE_NAME,
        value: "",
        httpOnly: true,
        secure: isHttps,
        sameSite: "lax",
        path: "/",
        expires: new Date(0),
      });
      return res;
    }
  }

  return NextResponse.json({ user });
}
