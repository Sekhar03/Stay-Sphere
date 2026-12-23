export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db/prisma";
import { requireAuth } from "@/lib/auth/rbac";
import { Role } from "@/lib/constants";

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ paymentId: string }> }
) {
  try {
    const auth = await requireAuth();
    if ("errorResponse" in auth) return auth.errorResponse;

    const { paymentId } = await params;

    const payment = await prisma.payment.findUnique({
      where: { id: paymentId },
      include: {
        booking: {
          include: {
            tenantUser: { select: { id: true, name: true, email: true, phone: true } },
            property: {
              include: {
                address: true,
                owner: { select: { userId: true, companyName: true, gstNumber: true } },
              },
            },
            room: true,
            bed: true,
          },
        },
        invoice: {
          include: {
            tenantProfile: {
              include: {
                user: { select: { id: true, name: true, email: true, phone: true } },
                allocations: {
                  orderBy: [{ isActive: "desc" }, { createdAt: "desc" }],
                  take: 1,
                  include: {
                    bed: {
                      include: {
                        room: {
                          include: {
                            property: {
                              include: {
                                address: true,
                                owner: {
                                  select: { userId: true, companyName: true, gstNumber: true },
                                },
                              },
                            },
                          },
                        },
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

    if (!payment) {
      return NextResponse.json({ error: "Payment receipt not found" }, { status: 404 });
    }

    const activeAlloc = payment.invoice?.tenantProfile?.allocations?.[0] ?? null;
    const tenantUser =
      payment.booking?.tenantUser ?? payment.invoice?.tenantProfile?.user ?? null;
    const property =
      payment.booking?.property ?? activeAlloc?.bed?.room?.property ?? null;

    const isSuperAdmin = auth.user.role === Role.SUPER_ADMIN;
    const isTenantOwner = tenantUser?.id === auth.user.userId;
    const isPropertyOwner = property?.owner?.userId === auth.user.userId;

    if (!isSuperAdmin && !isTenantOwner && !isPropertyOwner) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const roomLabel =
      payment.booking?.room?.roomNumber ?? activeAlloc?.bed?.room?.roomNumber ?? "—";
    const bedLabel =
      payment.booking?.bed?.bedNumber ?? activeAlloc?.bed?.bedNumber ?? "—";

    const invoiceNo = payment.invoice?.invoiceNumber || payment.receiptNumber;
    const paidDate = new Date(payment.createdAt).toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
    const subtotal = payment.invoice?.amount ?? payment.amount;
    const tax = payment.invoice?.taxAmount ?? 0;
    const total = payment.invoice?.totalAmount ?? payment.amount;

    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>StaySphere Receipt ${escapeHtml(invoiceNo)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f8fafc; color: #0f172a; margin: 0; padding: 24px; }
    .card { max-width: 720px; margin: 0 auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 32px; box-shadow: 0 4px 20px rgba(15,23,42,0.06); }
    .row { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; }
    .brand { font-size: 20px; font-weight: 800; color: #0071e3; letter-spacing: -0.02em; }
    .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 11px; font-weight: 700; background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; }
    .muted { color: #64748b; font-size: 12px; }
    hr { border: 0; border-top: 1px solid #e2e8f0; margin: 20px 0; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 13px; }
    th, td { text-align: left; padding: 10px 8px; border-bottom: 1px solid #f1f5f9; }
    th { color: #475569; font-weight: 700; font-size: 11px; text-transform: uppercase; }
    .right { text-align: right; }
    .total { font-size: 16px; font-weight: 800; color: #0f172a; }
    .actions { margin-top: 24px; display: flex; justify-content: flex-end; gap: 10px; }
    .btn { padding: 10px 18px; border-radius: 10px; border: 0; background: #0f172a; color: #fff; font-weight: 600; font-size: 13px; cursor: pointer; }
    @media print { body { background: #fff; padding: 0; } .card { box-shadow: none; border: 0; } .actions { display: none; } }
  </style>
</head>
<body>
  <div class="card">
    <div class="row">
      <div>
        <div class="brand">StaySphere</div>
        <div class="muted">Official Payment Receipt &amp; Tax Summary</div>
      </div>
      <div class="right">
        <span class="badge">${escapeHtml(payment.status)}</span>
        <div style="margin-top:6px;font-weight:700;font-size:13px;">${escapeHtml(invoiceNo)}</div>
        <div class="muted">Date: ${escapeHtml(paidDate)}</div>
      </div>
    </div>
    <hr />
    <div class="row">
      <div>
        <div class="muted">Billed To</div>
        <div style="font-weight:700;margin-top:2px;">${escapeHtml(tenantUser?.name || "Resident")}</div>
        <div class="muted">${escapeHtml(tenantUser?.email || "")}</div>
        <div class="muted">${escapeHtml(tenantUser?.phone || "")}</div>
      </div>
      <div class="right">
        <div class="muted">Property</div>
        <div style="font-weight:700;margin-top:2px;">${escapeHtml(property?.name || "StaySphere PG")}</div>
        <div class="muted">${escapeHtml(property?.address?.locality || "")}${property?.address?.city ? `, ${escapeHtml(property.address.city)}` : ""}</div>
        <div class="muted">Room ${escapeHtml(roomLabel)} · Bed ${escapeHtml(bedLabel)}</div>
        ${property?.owner?.gstNumber ? `<div class="muted">GSTIN: ${escapeHtml(property.owner.gstNumber)}</div>` : ""}
      </div>
    </div>
    <hr />
    <table>
      <thead>
        <tr>
          <th>Description</th>
          <th>Method</th>
          <th>Reference</th>
          <th class="right">Amount (${escapeHtml(payment.currency)})</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>${escapeHtml(payment.paymentType.replace(/_/g, " "))}</td>
          <td>${escapeHtml(payment.paymentMethod)}</td>
          <td>${escapeHtml(payment.razorpayPaymentId || payment.razorpayOrderId || payment.receiptNumber)}</td>
          <td class="right">₹${subtotal.toLocaleString("en-IN")}</td>
        </tr>
        ${tax > 0 ? `<tr><td colspan="3" class="right muted">Taxes</td><td class="right">₹${tax.toLocaleString("en-IN")}</td></tr>` : ""}
        <tr>
          <td colspan="3" class="right total">Total Paid</td>
          <td class="right total">₹${total.toLocaleString("en-IN")}</td>
        </tr>
      </tbody>
    </table>
    <div class="actions">
      <button class="btn" onclick="window.print()">Print / Save PDF</button>
    </div>
  </div>
</body>
</html>`;

    return new NextResponse(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("Invoice generation error:", error);
    return NextResponse.json({ error: "Failed to generate receipt" }, { status: 500 });
  }
}
