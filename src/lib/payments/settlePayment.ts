import prisma from "@/lib/db/prisma";
import { BedStatus, BookingStatus, PaymentStatus } from "@/lib/constants";
import { generateSecureReference } from "@/lib/billing/split";

export interface SettlePaymentParams {
  paymentId: string;
  utr: string;
  signatureTag: string;
  changedBy: string;
  remarks?: string;
}

/**
 * Atomically and idempotently settles a successful payment inside a DB transaction.
 * Safe against concurrent webhook, verify, and cron reconciliation runs via CAS updateMany.
 */
export async function settleSuccessfulPayment({
  paymentId,
  utr,
  signatureTag,
  changedBy,
  remarks,
}: SettlePaymentParams) {
  return prisma.$transaction(async (tx) => {
    const claimed = await tx.payment.updateMany({
      where: {
        id: paymentId,
        status: { not: PaymentStatus.SUCCESS },
      },
      data: {
        razorpayPaymentId: utr,
        razorpaySignature: signatureTag,
        status: PaymentStatus.SUCCESS,
      },
    });

    const payment = await tx.payment.findUnique({
      where: { id: paymentId },
      include: {
        booking: {
          include: {
            bed: true,
            room: true,
            property: true,
            tenantUser: { select: { id: true, name: true, email: true, phone: true } },
          },
        },
        invoice: {
          include: {
            rentSchedule: true,
          },
        },
      },
    });

    if (!payment || claimed.count === 0) {
      return {
        settled: false,
        payment,
        booking: payment?.booking ?? null,
        invoice: payment?.invoice ?? null,
      };
    }

    let settledBooking = payment.booking ?? null;
    let settledInvoice = payment.invoice ?? null;

    if (payment.bookingId && payment.booking) {
      settledBooking = await tx.booking.update({
        where: { id: payment.bookingId },
        data: {
          status: BookingStatus.CONFIRMED,
          statusHistory: {
            create: {
              fromStatus: payment.booking.status,
              toStatus: BookingStatus.CONFIRMED,
              changedBy,
              remarks: remarks || `Payment captured via UPI Gateway (UTR: ${utr})`,
            },
          },
        },
        include: {
          bed: true,
          room: true,
          property: true,
          tenantUser: { select: { id: true, name: true, email: true, phone: true } },
        },
      });

      if (settledBooking.bedId) {
        const bedClaim = await tx.bed.updateMany({
          where: {
            id: settledBooking.bedId,
            status: { in: [BedStatus.AVAILABLE, BedStatus.RESERVED] },
          },
          data: { status: BedStatus.OCCUPIED },
        });

        if (bedClaim.count === 0) {
          await tx.bed.update({
            where: { id: settledBooking.bedId },
            data: { status: BedStatus.OCCUPIED },
          });
        }

        let tenantProfile = await tx.tenantProfile.findUnique({
          where: { userId: settledBooking.tenantUserId },
        });

        if (!tenantProfile) {
          tenantProfile = await tx.tenantProfile.create({
            data: { userId: settledBooking.tenantUserId },
          });
        }

        await tx.tenantProfile.update({
          where: { id: tenantProfile.id },
          data: { currentBedId: settledBooking.bedId },
        });

        const existingAlloc = await tx.tenantAllocation.findFirst({
          where: { bookingId: settledBooking.id },
        });

        if (!existingAlloc) {
          await tx.tenantAllocation.create({
            data: {
              tenantProfileId: tenantProfile.id,
              bedId: settledBooking.bedId,
              bookingId: settledBooking.id,
              checkInDate: settledBooking.checkInDate,
              monthlyRent: settledBooking.monthlyRent,
              rentDueDay: 5,
              isActive: true,
            },
          });
        }

        const invoiceNumber = generateSecureReference(`INV-${new Date().getFullYear()}`, 4);
        await tx.invoice.create({
          data: {
            invoiceNumber,
            tenantProfileId: tenantProfile.id,
            amount: payment.amount,
            totalAmount: payment.amount,
            isPaid: true,
          },
        });
      }
    }

    if (payment.invoiceId) {
      settledInvoice = await tx.invoice.update({
        where: { id: payment.invoiceId },
        data: { isPaid: true },
        include: { rentSchedule: true },
      });

      if (settledInvoice.rentScheduleId) {
        await tx.rentSchedule.update({
          where: { id: settledInvoice.rentScheduleId },
          data: {
            status: "PAID",
            paidAt: new Date(),
          },
        });
      }
    }

    return {
      settled: true,
      payment,
      booking: settledBooking,
      invoice: settledInvoice,
    };
  });
}
