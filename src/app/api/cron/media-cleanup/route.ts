export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from "next/server";
import { verifyCronOrAdminAuth } from "@/lib/auth/rbac";

export async function GET(req: NextRequest) {
  const authError = await verifyCronOrAdminAuth(req);
  if (authError) return authError;

  try {
    const res = await fetch(`${process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"}/api/media/cleanup`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-cron-secret": process.env.CRON_SECRET ?? "",
      },
    });

    const data = await res.json();

    return NextResponse.json({
      success: true,
      timestamp: new Date().toISOString(),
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
