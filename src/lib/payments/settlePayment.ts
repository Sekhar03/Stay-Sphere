import prisma from "@/lib/db/prisma";
import { BedStatus, BookingStatus, PaymentStatus } from "@/lib/constants";
import { generateSecureReference } from "@/lib/billing/split";
import { invalidateCachePrefix } from "@/lib/cache/redisCache";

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
  const outcome = await prisma.$transaction(async (tx) => {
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
        refundRequired: false,
        payment,
        booking: payment?.booking ?? null,
        invoice: payment?.invoice ?? null,
      };
    }

    let settledBooking = payment.booking ?? null;
    let settledInvoice = payment.invoice ?? null;
    let refundRequired = false;

    if (payment.bookingId && payment.booking) {
      const ineligibleStatuses = ["EXPIRED", "CANCELLED", "REJECTED", "NO_SHOW", "COMPLETED"];
      if (ineligibleStatuses.includes(payment.booking.status)) {
        refundRequired = true;
        await tx.bookingStatusHistory.create({
          data: {
            bookingId: payment.booking.id,
            fromStatus: payment.booking.status,
            toStatus: payment.booking.status,
            changedBy,
            remarks: `Late payment received (UTR: ${utr}) after booking transitioned to ${payment.booking.status}; manual refund/reallocation required.`,
          },
        });
        await tx.auditLog.create({
          data: {
            userId: payment.booking.tenantUserId,
            action: "PAYMENT_REQUIRES_REFUND",
            entityType: "PAYMENT",
            entityId: payment.id,
            metadata: JSON.stringify({
              bookingId: payment.booking.id,
              bookingStatus: payment.booking.status,
              utr,
              amount: payment.amount,
            }),
          },
        });
      } else {
        let tenantProfile = await tx.tenantProfile.findUnique({
          where: { userId: payment.booking.tenantUserId },
        });

        if (!tenantProfile) {
          tenantProfile = await tx.tenantProfile.create({
            data: { userId: payment.booking.tenantUserId },
          });
        }

        let canConfirmBed = true;
        if (payment.booking.bedId) {
          const alreadyAssignedToThisTenant =
            tenantProfile.currentBedId === payment.booking.bedId &&
            payment.booking.bed?.status === BedStatus.OCCUPIED;

          if (!alreadyAssignedToThisTenant) {
            const bedClaim = await tx.bed.updateMany({
              where: {
                id: payment.booking.bedId,
                status: { in: [BedStatus.AVAILABLE, BedStatus.RESERVED] },
              },
              data: { status: BedStatus.OCCUPIED },
            });
            if (bedClaim.count === 0) {
              canConfirmBed = false;
            }
          }
        }

        if (!canConfirmBed) {
          refundRequired = true;
          await tx.bookingStatusHistory.create({
            data: {
              bookingId: payment.booking.id,
              fromStatus: payment.booking.status,
              toStatus: payment.booking.status,
              changedBy,
              remarks: `Payment captured (UTR: ${utr}) but target bed was already claimed by another resident; flagged for refund/reallocation.`,
            },
          });
          await tx.auditLog.create({
            data: {
              userId: payment.booking.tenantUserId,
              action: "PAYMENT_BED_CONFLICT_REFUND_REQUIRED",
              entityType: "PAYMENT",
              entityId: payment.id,
              metadata: JSON.stringify({
                bookingId: payment.booking.id,
                bedId: payment.booking.bedId,
                utr,
                amount: payment.amount,
              }),
            },
          });
        } else {
          const nextBookingStatus =
            payment.booking.status === "CHECKED_IN" ? "CHECKED_IN" : BookingStatus.CONFIRMED;
          settledBooking = await tx.booking.update({
            where: { id: payment.bookingId },
            data: {
              status: nextBookingStatus,
              ...(nextBookingStatus !== payment.booking.status
                ? {
                    statusHistory: {
                      create: {
                        fromStatus: payment.booking.status,
                        toStatus: nextBookingStatus,
                        changedBy,
                        remarks: remarks || `Payment captured via UPI Gateway (UTR: ${utr})`,
                      },
                    },
                  }
                : {}),
            },
            include: {
              bed: true,
              room: true,
              property: true,
              tenantUser: { select: { id: true, name: true, email: true, phone: true } },
            },
          });

          if (settledBooking.bedId) {
            // Deactivate any previous active allocation on other bookings before assigning new bed
            await tx.tenantAllocation.updateMany({
              where: {
                tenantProfileId: tenantProfile.id,
                isActive: true,
                bookingId: { not: settledBooking.id },
              },
              data: { isActive: false, checkOutDate: new Date() },
            });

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
          }

          // Ensure an upcoming RentSchedule row exists for the move-in month (UTC normalized)
          const checkIn = new Date(settledBooking.checkInDate);
          const billingMonth = new Date(Date.UTC(checkIn.getUTCFullYear(), checkIn.getUTCMonth(), 1));
          const dueDate = new Date(Date.UTC(checkIn.getUTCFullYear(), checkIn.getUTCMonth(), 5));
          const existingSchedule = await tx.rentSchedule.findFirst({
            where: { tenantProfileId: tenantProfile.id, billingMonth },
          });
          if (!existingSchedule) {
            await tx.rentSchedule.create({
              data: {
                tenantProfileId: tenantProfile.id,
                billingMonth,
                dueDate,
                amount: Number(settledBooking.monthlyRent),
                lateFee: 0,
                totalPayable: Number(settledBooking.monthlyRent),
                status: "UPCOMING",
              },
            });
          }

          if (!payment.invoiceId) {
            const invoiceNumber = generateSecureReference(`INV-${new Date().getUTCFullYear()}`, 4);
            settledInvoice = await tx.invoice.create({
              data: {
                invoiceNumber,
                tenantProfileId: tenantProfile.id,
                amount: payment.amount,
                totalAmount: payment.amount,
                isPaid: true,
              },
              include: { rentSchedule: true },
            });
          }
        }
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
      refundRequired,
      payment,
      booking: refundRequired ? null : settledBooking,
      invoice: settledInvoice,
    };
  });

  if (outcome.settled) {
    await Promise.allSettled([
      invalidateCachePrefix("property:detail:"),
      invalidateCachePrefix("properties:list:"),
      invalidateCachePrefix("owner:overview:"),
      invalidateCachePrefix("admin:stats:"),
    ]);
  }

  return outcome;
}
