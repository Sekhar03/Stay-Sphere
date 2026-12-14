export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from "next/server";
import { verifyCronOrAdminAuth } from "@/lib/auth/rbac";
import { executeMediaCleanup } from "@/lib/media/cleanup";

export async function POST(req: NextRequest) {
  try {
    const authError = await verifyCronOrAdminAuth(req);
    if (authError) return authError;

    const result = await executeMediaCleanup();
    return NextResponse.json(result);
  } catch (error: any) {
    console.error("Media cleanup error:", error);
    return NextResponse.json(
      { error: "Failed to execute media cleanup" },
      { status: 500 }
    );
  }
}
