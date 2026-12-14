export const dynamic = 'force-dynamic';
import { NextResponse } from "next/server";
import prisma from "@/lib/db/prisma";
import { requireAuth } from "@/lib/auth/rbac";
import { Role, PropertyVerificationStatus, PaymentStatus } from "@/lib/constants";
import { getOrComputeCached } from "@/lib/cache/redisCache";

export async function GET() {
  try {
    const auth = await requireAuth([Role.SUPER_ADMIN]);
    if ("errorResponse" in auth) return auth.errorResponse;

    const { value: payload } = await getOrComputeCached("admin:stats:summary", 30, async () => {
      // Consolidated groupBy queries reduce 12 separate count calls down to 9
      const [
        userGroups,
        propertyGroups,
        bedGroups,
        totalVisits,
        totalBookings,
        totalActiveTenants,
        openTickets,
        paymentsSummary,
        recentAuditLogs,
        pendingOwnerKyc,
        pendingTenantKyc,
        pendingAccountApprovals,
      ] = await Promise.all([
        prisma.user.groupBy({ by: ["role"], _count: { id: true } }),
        prisma.pGProperty.groupBy({ by: ["verificationStatus"], _count: { id: true } }),
        prisma.bed.groupBy({ by: ["status"], _count: { id: true } }),
        prisma.propertyVisit.count(),
        prisma.booking.count(),
        prisma.tenantAllocation.count({ where: { isActive: true } }),
        prisma.maintenanceRequest.count({ where: { status: { in: ["OPEN", "IN_PROGRESS"] } } }),
        prisma.payment.aggregate({
          where: { status: PaymentStatus.SUCCESS },
          _sum: { amount: true },
          _count: { id: true },
        }),
        prisma.auditLog.findMany({
          take: 10,
          orderBy: { createdAt: "desc" },
          include: { user: { select: { name: true, email: true } } },
        }),
        prisma.ownerProfile.count({ where: { isKycVerified: false } }),
        prisma.tenantProfile.count({ where: { isKycVerified: false } }),
        prisma.user.count({ where: { isActive: false } }),
      ]);

      let totalUsers = 0;
      let totalOwners = 0;
      for (const g of userGroups) {
        if (g.role === Role.CUSTOMER_TENANT) totalUsers = g._count.id;
        else if (g.role === Role.PG_OWNER) totalOwners = g._count.id;
      }

      let totalProperties = 0;
      let pendingApprovals = 0;
      for (const g of propertyGroups) {
        totalProperties += g._count.id;
        if (g.verificationStatus === PropertyVerificationStatus.PENDING_VERIFICATION) {
          pendingApprovals = g._count.id;
        }
      }

      let totalBeds = 0;
      let occupiedBeds = 0;
      for (const g of bedGroups) {
        totalBeds += g._count.id;
        if (g.status === "OCCUPIED") occupiedBeds = g._count.id;
      }

      const occupancyRate = totalBeds > 0 ? Math.round((occupiedBeds / totalBeds) * 100) : 0;

      return {
        analytics: {
          totalUsers,
          totalOwners,
          totalProperties,
          pendingApprovals,
          pendingOwnerKyc,
          pendingTenantKyc,
          pendingAccountApprovals,
          totalVisits,
          totalBookings,
          totalActiveTenants,
          totalBeds,
          occupiedBeds,
          occupancyRate,
          openTickets,
          totalTransactions: paymentsSummary._count.id || 0,
          totalRevenue: Number(paymentsSummary._sum.amount || 0),
        },
        recentAuditLogs,
      };
    });

    return NextResponse.json(payload);
  } catch (error) {
    console.error("Admin stats error:", error);
    return NextResponse.json({ error: "Failed to fetch platform analytics" }, { status: 500 });
  }
}
