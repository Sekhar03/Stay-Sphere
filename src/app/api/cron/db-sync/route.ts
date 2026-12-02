export const dynamic = "force-dynamic";
/**
 * /api/cron/db-sync
 *
 * Conditional DB-to-DB copy/reconciliation job.
 * Inspects primary vs secondary table counts and latest update timestamps first:
 *   - If ANY update/insert/delete happened in primary DB → copies changed rows to secondary.
 *   - If NO update happened in primary DB → does nothing (skips all copy writes).
 *
 * Protected by CRON_SECRET or SUPER_ADMIN session.
 */
import { NextRequest, NextResponse } from "next/server";
import { verifyCronOrAdminAuth } from "@/lib/auth/rbac";
import { runConditionalDbSync } from "@/lib/db/sync";

async function handleSync(req: NextRequest) {
  const authError = await verifyCronOrAdminAuth(req);
  if (authError) return authError;

  const result = await runConditionalDbSync();

  console.info(
    "[DB Sync]",
    JSON.stringify({
      at: result.syncedAt,
      changed: result.changed,
      copyJobRan: result.copyJobRan,
      totalDrift: result.totalDrift,
      totalCopied: result.totalCopied,
      totalDeleted: result.totalDeleted,
      skipped: result.skipped,
    })
  );

  return NextResponse.json(result, { status: result.ok ? 200 : 500 });
}

export async function GET(req: NextRequest) {
  return handleSync(req);
}

export async function POST(req: NextRequest) {
  return handleSync(req);
}
