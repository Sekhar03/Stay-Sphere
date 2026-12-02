export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from "next/server";
import { dispatchOutboxBatch } from "@/lib/queue/outbox";
import { verifyCronOrAdminAuth } from "@/lib/auth/rbac";

export async function GET(req: NextRequest) {
  const authError = await verifyCronOrAdminAuth(req);
  if (authError) return authError;

  try {
    const result = await dispatchOutboxBatch(50);
    return NextResponse.json({
      success: true,
      dispatched: result.dispatched,
      failed: result.failed,
      timestamp: new Date().toISOString(),
    });
  } catch (error: any) {
    console.error("Cron dispatch-outbox error:", error);
    return NextResponse.json(
      { error: "Failed to dispatch outbox batch" },
      { status: 500 }
    );
  }
}
