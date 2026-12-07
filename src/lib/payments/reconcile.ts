import prisma from "@/lib/db/prisma";
import { getUpiOrder } from "@/lib/payments/upi-gateway";
import { PaymentStatus } from "@/lib/constants";
import { settleSuccessfulPayment } from "@/lib/payments/settlePayment";

/**
 * 5-Minute Payment Reconciliation Worker
 * Scans oldest pending payments first (FIFO avoids starvation when >50 exist)
 * and processes gateway checks in bounded concurrency batches of 5.
 */
export async function reconcilePendingPayments(): Promise<{
  scanned: number;
  confirmed: number;
  failed: number;
  stillPending: number;
}> {
  const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000);

  const pendingPayments = await prisma.payment.findMany({
    where: {
      status: PaymentStatus.PENDING,
      createdAt: { lte: tenMinutesAgo },
      razorpayOrderId: { not: null },
    },
    select: {
      id: true,
      razorpayOrderId: true,
    },
    orderBy: { createdAt: "asc" },
    take: 50,
  });

  const result = {
    scanned: pendingPayments.length,
    confirmed: 0,
    failed: 0,
    stillPending: 0,
  };

  if (pendingPayments.length === 0) return result;

  const CONCURRENCY = 5;
  for (let i = 0; i < pendingPayments.length; i += CONCURRENCY) {
    const batch = pendingPayments.slice(i, i + CONCURRENCY);
    await Promise.allSettled(
      batch.map(async (payment) => {
        if (!payment.razorpayOrderId) return;
        try {
          const { status, utr } = await getUpiOrder(payment.razorpayOrderId);

          if (status === "paid") {
            const settled = await settleSuccessfulPayment({
              paymentId: payment.id,
              utr: utr || `recon_${Date.now()}`,
              signatureTag: "reconciliation-verified",
              changedBy: "SYSTEM_RECONCILE",
              remarks: `Payment reconciled via UPI Gateway (UTR: ${utr || "N/A"})`,
            });
            if (settled.settled) {
              result.confirmed++;
            }
          } else if (status === "failed" || status === "expired") {
            await prisma.payment.updateMany({
              where: { id: payment.id, status: PaymentStatus.PENDING },
              data: {
                status: PaymentStatus.FAILED,
                failureReason: `Reconciliation detected gateway status: ${status}`,
              },
            });
            result.failed++;
          } else {
            result.stillPending++;
          }
        } catch (err) {
          console.error(
            `[Reconciliation] Failed to check status for order ${payment.razorpayOrderId}:`,
            err
          );
        }
      })
    );
  }

  return result;
}
