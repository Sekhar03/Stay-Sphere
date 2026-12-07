export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from "next/server";
import { releaseExpiredBedHolds } from "@/lib/bookings/bedHoldManager";
import { verifyCronOrAdminAuth } from "@/lib/auth/rbac";

export async function GET(req: NextRequest) {
  const authError = await verifyCronOrAdminAuth(req);
  if (authError) return authError;

  try {
    const result = await releaseExpiredBedHolds({ force: true });
    return NextResponse.json({
      success: true,
      releasedCount: result.releasedCount,
      expiredBookings: result.expiredBookings,
      timestamp: new Date().toISOString(),
    });
  } catch (error: any) {
    console.error("Cron expire-holds error:", error);
    return NextResponse.json(
      { error: "Failed to expire holds" },
      { status: 500 }
    );
  }
}
