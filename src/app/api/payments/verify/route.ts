export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db/prisma";
import { requireAuth } from "@/lib/auth/rbac";
import { canManageProperty } from "@/lib/auth/ownership";
import { getUpiOrder } from "@/lib/payments/upi-gateway";
import { BedStatus, BookingStatus, PaymentStatus, Role } from "@/lib/constants";
import { sendEmail, getBookingConfirmationTemplate } from "@/lib/email/mailer";
import { format } from "date-fns";
import { enforceRateLimit } from "@/lib/rateLimit";
import { settleSuccessfulPayment } from "@/lib/payments/settlePayment";

export async function POST(req: NextRequest) {
  try {
    const rateLimited = await enforceRateLimit(req, "payments:verify", 20, 60);
    if (rateLimited) return rateLimited;

    const auth = await requireAuth();
    if ("errorResponse" in auth) return auth.errorResponse;

    const body = await req.json();
    const { upiOrderReference, bookingId, invoiceId, utr: userEnteredUtr } = body;

    if (!upiOrderReference || typeof upiOrderReference !== "string") {
      return NextResponse.json({ error: "upiOrderReference is required" }, { status: 400 });
    }

    // Check payment record and authorization BEFORE calling gateway or mutating state
    const existingPayment = await prisma.payment.findUnique({
      where: { razorpayOrderId: upiOrderReference },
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
            tenantProfile: { select: { userId: true } },
          },
        },
      },
    });

    if (!existingPayment) {
      return NextResponse.json({ error: "Payment record not found" }, { status: 404 });
    }

    const isOwnerOrAdmin =
      auth.user.role === Role.SUPER_ADMIN ||
      (existingPayment.booking?.propertyId
        ? await canManageProperty(auth.user, existingPayment.booking.propertyId)
        : false);
    const isPaymentOwner =
      existingPayment.booking?.tenantUserId === auth.user.userId ||
      existingPayment.invoice?.tenantProfile?.userId === auth.user.userId;

    if (!isPaymentOwner && !isOwnerOrAdmin) {
      return NextResponse.json({ error: "Forbidden: Not authorized for this payment" }, { status: 403 });
    }

    // Verify payment status with UPI gateway (mynkdev-21/upi-gateway GET /api/v1/orders/{orderNo})
    const { status, utr: gatewayUtr } = await getUpiOrder(upiOrderReference);
    const finalUtr = gatewayUtr || userEnteredUtr || `upi_txn_${Date.now()}`;

    if (status !== "paid") {
      // Record failure if the gateway marked it failed or expired
      if (status === "failed" || status === "expired") {
        await prisma.payment.updateMany({
          where: { razorpayOrderId: upiOrderReference },
          data: {
            status: PaymentStatus.FAILED,
            failureReason: `UPI Gateway returned ${status} status`,
          },
        });
        return NextResponse.json(
          { error: `Payment ${status} on UPI Gateway.`, status },
          { status: 400 }
        );
      }

      if (status === "review") {
        return NextResponse.json(
          {
            success: false,
            status: "review",
            message:
              "Payment is under manual UTR review. Property manager will confirm within 24 hours.",
          },
          { status: 200 }
        );
      }

      // pending
      return NextResponse.json(
        {
          error: "Payment not detected yet. Please complete the UPI transaction and try again.",
          status: "pending",
        },
        { status: 402 }
      );
    }

    if (existingPayment.status === PaymentStatus.SUCCESS) {
      return NextResponse.json({
        success: true,
        message: "Payment already verified and finalized.",
        result: {
          payment: existingPayment,
          booking: existingPayment.booking,
          invoice: existingPayment.invoice,
        },
      });
    }

    // Atomic & idempotent transaction to settle payment, activate tenant allocation & finalize booking
    const settledResult = await settleSuccessfulPayment({
      paymentId: existingPayment.id,
      utr: finalUtr,
      signatureTag: "upi-gateway-verified",
      changedBy: auth.user.userId,
      remarks: `Payment captured via UPI Gateway (UTR: ${finalUtr})`,
    });

    const result = {
      payment: settledResult.payment,
      ...(settledResult.booking ? { booking: settledResult.booking } : {}),
      ...(settledResult.invoice ? { invoice: settledResult.invoice } : {}),
    };

    if (settledResult.refundRequired) {
      return NextResponse.json(
        {
          success: false,
          status: "refund_required",
          refundRequired: true,
          error:
            "Payment was captured, but your bed hold had expired or the bed is no longer available. Our team has flagged this transaction for immediate refund/reallocation.",
          result,
        },
        { status: 409 }
      );
    }

    // Send confirmation email asynchronously
    if (settledResult.settled && settledResult.payment && settledResult.booking) {
      const b = settledResult.booking;
      const html = getBookingConfirmationTemplate({
        tenantName: b.tenantUser.name,
        propertyName: b.property.name,
        bookingRef: b.bookingReference,
        checkInDate: format(new Date(b.checkInDate), "dd MMMM yyyy"),
        amountPaid: Number(settledResult.payment.amount),
        roomDetails: `Room ${b.room.roomNumber} (${b.bed?.bedNumber || "Assigned"})`,
      });

      sendEmail({
        to: b.tenantUser.email,
        subject: `Booking Confirmed: ${b.property.name} (${b.bookingReference})`,
        html,
        template: "BOOKING_CONFIRMED",
      }).catch(console.error);
    }

    return NextResponse.json({
      success: true,
      message: "Payment successfully verified and booking finalized.",
      result,
    });
  } catch (error: any) {
    if (error?.errors) {
      return NextResponse.json({ error: error.errors[0]?.message || "Validation error" }, { status: 400 });
    }
    console.error("Payment verification error:", error);
    return NextResponse.json({ error: "Failed to verify payment" }, { status: 500 });
  }
}
