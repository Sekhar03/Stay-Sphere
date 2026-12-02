export const dynamic = 'force-dynamic';
import { NextResponse } from "next/server";
import { getServerSession, TOKEN_COOKIE_NAME } from "@/lib/auth/jwt";
import prisma from "@/lib/db/prisma";

export async function GET() {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ user: null });
  }

  const user = await prisma.user.findUnique({
    where: { id: session.userId },
    select: {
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
    },
  });

  if (!user || !user.isActive) {
    const res = NextResponse.json({ user: null });
    res.cookies.set({
      name: TOKEN_COOKIE_NAME,
      value: "",
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      expires: new Date(0),
    });
    return res;
  }

  if (user.role === "PG_STAFF" && (!user.staffProfile || !user.staffProfile.isActive)) {
    const res = NextResponse.json({ user: null });
    res.cookies.set({
      name: TOKEN_COOKIE_NAME,
      value: "",
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      expires: new Date(0),
    });
    return res;
  }

  return NextResponse.json({ user });
}
