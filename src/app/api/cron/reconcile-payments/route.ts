export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from "next/server";
import { reconcilePendingPayments } from "@/lib/payments/reconcile";
import { verifyCronOrAdminAuth } from "@/lib/auth/rbac";

export async function GET(req: NextRequest) {
  const authError = await verifyCronOrAdminAuth(req);
  if (authError) return authError;

  try {
    const summary = await reconcilePendingPayments();
    return NextResponse.json({
      success: true,
      summary,
      timestamp: new Date().toISOString(),
    });
  } catch (error: any) {
    console.error("Cron reconcile-payments error:", error);
    return NextResponse.json(
      { error: "Failed to reconcile payments" },
      { status: 500 }
    );
  }
}
