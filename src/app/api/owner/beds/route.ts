export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db/prisma";
import { requireAuth } from "@/lib/auth/rbac";
import { resolveScopedPropertyAccess } from "@/lib/auth/ownership";
import { Role } from "@/lib/constants";

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth([Role.PG_OWNER, Role.PG_STAFF, Role.SUPER_ADMIN]);
    if ("errorResponse" in auth) return auth.errorResponse;

    const scope = await resolveScopedPropertyAccess(auth.user);
    if ("errorResponse" in scope) {
      return NextResponse.json({
        beds: [],
        stats: { total: 0, occupied: 0, vacant: 0, notice: 0, potentialLoss: 0 },
      });
    }
    const propertyFilter = scope.access.propertyWhere as any;

    let properties = await prisma.pGProperty.findMany({
      where: propertyFilter,
      include: {
        rooms: {
          include: {
            beds: {
              include: {
                currentTenant: {
                  include: {
                    user: { select: { id: true, name: true, phone: true, email: true } },
                  },
                },
                allocations: {
                  where: { isActive: true },
                  take: 1,
                  include: {
                    tenantProfile: {
                      include: {
                        user: { select: { id: true, name: true, phone: true, email: true } },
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

    // If no properties match specific filter, fallback only for Super Admin
    if (properties.length === 0 && auth.user.role === Role.SUPER_ADMIN) {
      properties = await prisma.pGProperty.findMany({
        include: {
          rooms: {
            include: {
              beds: {
                include: {
                  currentTenant: {
                    include: {
                      user: { select: { id: true, name: true, phone: true, email: true } },
                    },
                  },
                  allocations: {
                    where: { isActive: true },
                    take: 1,
                    include: {
                      tenantProfile: {
                        include: {
                          user: { select: { id: true, name: true, phone: true, email: true } },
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
    }

    const allBeds: any[] = [];
    let occupiedCount = 0;
    let vacantCount = 0;
    let noticeCount = 0;
    let potentialLoss = 0;

    for (const prop of properties) {
      for (const room of prop.rooms) {
        for (const bed of room.beds) {
          const activeAlloc = bed.allocations?.[0];
          const tenant = activeAlloc?.tenantProfile?.user || bed.currentTenant?.user;
          const status = bed.status || "AVAILABLE";

          if (status === "OCCUPIED") occupiedCount++;
          else if (status === "NOTICE") noticeCount++;
          else {
            vacantCount++;
            potentialLoss += Number(room.monthlyRent || 0);
          }

          allBeds.push({
            id: bed.id,
            bedNumber: bed.bedNumber,
            code: bed.bedNumber,
            roomNumber: room.roomNumber,
            roomId: room.id,
            propertyName: prop.name,
            propertyId: prop.id,
            monthlyRent: activeAlloc?.monthlyRent ?? room.monthlyRent,
            securityDeposit: Number(room.securityDeposit ?? 0),
            status: status === "OCCUPIED" ? "occupied" : status === "NOTICE" ? "notice" : "vacant",
            rawStatus: status,
            tenantName: tenant?.name || null,
            tenantPhone: tenant?.phone || null,
            tenantEmail: tenant?.email || null,
            allocationId: activeAlloc?.id || null,
            checkInDate: activeAlloc?.checkInDate || null,
            checkOutDate: activeAlloc?.checkOutDate || null,
          });
        }
      }
    }

    return NextResponse.json({
      beds: allBeds,
      stats: {
        total: allBeds.length,
        occupied: occupiedCount,
        vacant: vacantCount,
        notice: noticeCount,
        potentialLoss,
      },
    });
  } catch (error) {
    console.error("Fetch beds error:", error);
    return NextResponse.json({ error: "Failed to fetch beds matrix" }, { status: 500 });
  }
}
