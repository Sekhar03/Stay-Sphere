export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from "next/server";
import { verifyCronOrAdminAuth } from "@/lib/auth/rbac";
import { executeMediaCleanup } from "@/lib/media/cleanup";

export async function GET(req: NextRequest) {
  const authError = await verifyCronOrAdminAuth(req);
  if (authError) return authError;

  try {
    const data = await executeMediaCleanup();

    return NextResponse.json({
      success: true,
      timestamp: data.timestamp,
      cleanup: data,
    });
  } catch (error: any) {
    console.error("Cron media-cleanup error:", error);
    return NextResponse.json(
      { error: "Media cleanup failed" },
      { status: 500 }
    );
  }
}
