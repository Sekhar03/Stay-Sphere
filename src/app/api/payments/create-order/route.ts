export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db/prisma";
import { requireAuth } from "@/lib/auth/rbac";
import { createPaymentOrderSchema } from "@/lib/validators";
import { createUpiOrder } from "@/lib/payments/upi-gateway";
import { BedStatus, BookingStatus, PaymentStatus, PaymentType, Role } from "@/lib/constants";
import { enforceRateLimit } from "@/lib/rateLimit";
import { generateSecureReference } from "@/lib/billing/split";
import { releaseExpiredBedHolds } from "@/lib/bookings/bedHoldManager";

export async function POST(req: NextRequest) {
  try {
    const rateLimited = await enforceRateLimit(req, "payments:create-order", 20, 60);
    if (rateLimited) return rateLimited;

    const auth = await requireAuth();
    if ("errorResponse" in auth) return auth.errorResponse;

    const body = await req.json();
    const data = createPaymentOrderSchema.parse(body);

    const clientOrderId = generateSecureReference(`RCPT-${Date.now()}`, 4);
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
    const redirectUrl = `${appUrl}/dashboard?payment=done`;

    // customer_mobile: passed from client or fallback
    const customerMobile = data.customerMobile || "9999999999";

    if (
      !data.bookingId &&
      !data.invoiceId &&
      !data.rentScheduleId &&
      data.paymentType !== PaymentType.SECURITY_DEPOSIT &&
      auth.user.role !== Role.SUPER_ADMIN
    ) {
      return NextResponse.json(
        { error: "A valid bookingId, invoiceId, or rentScheduleId is required to initiate payment." },
        { status: 400 }
      );
    }

    // Fulfill Step 14: Enforce payment amount & ownership strictly from server DB records
    let verifiedAmount = Number(data.amount);
    let resolvedBookingId = data.bookingId;
    let resolvedInvoiceId = data.invoiceId;

    if (!data.bookingId && !data.invoiceId && !data.rentScheduleId && data.paymentType === PaymentType.SECURITY_DEPOSIT) {
      const tenantProfile = await prisma.tenantProfile.findUnique({
        where: { userId: auth.user.userId },
        include: {
          currentBed: { include: { room: { include: { property: true } } } },
          allocations: {
            where: { isActive: true },
            orderBy: { checkInDate: "desc" },
            take: 1,
            include: { bed: { include: { room: { include: { property: true } } } } },
          },
        },
      });
      const activeRoom = tenantProfile?.currentBed?.room || tenantProfile?.allocations?.[0]?.bed?.room;
      const activeProperty = activeRoom?.property;
      const depositDue = Number(activeRoom?.securityDeposit ?? activeProperty?.securityDeposit ?? 0);

      if (!tenantProfile || depositDue <= 0) {
        return NextResponse.json(
          { error: "No active stay or pending security deposit found for your account." },
          { status: 400 }
        );
      }

      const invoiceNumber = generateSecureReference(`DEP-${new Date().getUTCFullYear()}`, 4);
      const depositInvoice = await prisma.invoice.create({
        data: {
          invoiceNumber,
          tenantProfileId: tenantProfile.id,
          amount: depositDue,
          taxAmount: 0,
          totalAmount: depositDue,
          isPaid: false,
        },
      });
      resolvedInvoiceId = depositInvoice.id;
      verifiedAmount = depositDue;
    }

    if (data.bookingId) {
      const booking = await prisma.booking.findUnique({
        where: { id: data.bookingId },
        include: { room: true },
      });
      if (!booking) {
        return NextResponse.json({ error: "Booking not found" }, { status: 404 });
      }
      if (booking.tenantUserId !== auth.user.userId && auth.user.role !== Role.SUPER_ADMIN) {
        return NextResponse.json({ error: "Forbidden: Not your booking" }, { status: 403 });
      }

      if (["EXPIRED", "CANCELLED", "REJECTED", "NO_SHOW", "COMPLETED"].includes(booking.status)) {
        return NextResponse.json(
          { error: `Cannot pay for a booking that is ${booking.status.toLowerCase()}.` },
          { status: 400 }
        );
      }

      if (
        data.paymentType === PaymentType.BOOKING_ADVANCE &&
        (booking.status === BookingStatus.CONFIRMED || booking.status === "CHECKED_IN")
      ) {
        return NextResponse.json(
          { error: "Booking token advance has already been confirmed for this booking." },
          { status: 400 }
        );
      }

      if (
        booking.status === BookingStatus.AWAITING_PAYMENT &&
        booking.lockExpiresAt &&
        booking.lockExpiresAt <= new Date()
      ) {
        await releaseExpiredBedHolds({ force: true });
        return NextResponse.json(
          { error: "Your 15-minute bed reservation hold has expired. Please start a fresh booking." },
          { status: 409 }
        );
      }

      if (data.paymentType === PaymentType.BOOKING_ADVANCE) {
        verifiedAmount = Number(booking.bookingAmount || 2000);
      } else if (data.paymentType === PaymentType.SECURITY_DEPOSIT) {
        verifiedAmount = Number(booking.securityDeposit || booking.room?.securityDeposit || booking.totalPayableNow);
      } else {
        verifiedAmount = Number(booking.totalPayableNow || booking.monthlyRent);
      }
    } else if (data.invoiceId) {
      const invoice = await prisma.invoice.findUnique({
        where: { id: data.invoiceId },
        include: { tenantProfile: { select: { userId: true } } },
      });
      if (!invoice) {
        return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
      }
      if (invoice.tenantProfile.userId !== auth.user.userId && auth.user.role !== Role.SUPER_ADMIN) {
        return NextResponse.json({ error: "Forbidden: Not your invoice" }, { status: 403 });
      }
      if (invoice.isPaid) {
        return NextResponse.json({ error: "This invoice is already paid." }, { status: 400 });
      }
      verifiedAmount = Number(invoice.totalAmount);
    } else if (data.rentScheduleId) {
      const schedule = await prisma.rentSchedule.findUnique({
        where: { id: data.rentScheduleId },
        include: {
          tenantProfile: { select: { id: true, userId: true } },
          invoices: {
            where: { isPaid: false },
            orderBy: { createdAt: "desc" },
            take: 1,
          },
        },
      });
      if (!schedule) {
        return NextResponse.json({ error: "Rent schedule not found" }, { status: 404 });
      }
      if (schedule.tenantProfile.userId !== auth.user.userId && auth.user.role !== Role.SUPER_ADMIN) {
        return NextResponse.json({ error: "Forbidden: Not your rent schedule" }, { status: 403 });
      }
      if (schedule.status === "PAID" || schedule.status === "WAIVED") {
        return NextResponse.json({ error: "This rent schedule is already settled." }, { status: 400 });
      }

      const scheduleDue = Number(schedule.totalPayable || schedule.amount || 0);
      if (scheduleDue <= 0) {
        return NextResponse.json({ error: "Rent schedule has no pending balance." }, { status: 400 });
      }

      let invoice = schedule.invoices?.[0];
      if (!invoice || Number(invoice.totalAmount) !== scheduleDue) {
        const invoiceNumber = generateSecureReference(`INV-${new Date().getUTCFullYear()}`, 4);
        invoice = await prisma.invoice.create({
          data: {
            invoiceNumber,
            tenantProfileId: schedule.tenantProfile.id,
            rentScheduleId: schedule.id,
            amount: scheduleDue,
            taxAmount: 0,
            totalAmount: scheduleDue,
            isPaid: false,
          },
        });
      }

      resolvedInvoiceId = invoice.id;
      verifiedAmount = scheduleDue;
    }

    // Reuse an unexpired PENDING order (< 10 min old) for the same booking/invoice to avoid duplicate orders
    if (resolvedBookingId || resolvedInvoiceId) {
      const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000);
      const existingPending = await prisma.payment.findFirst({
        where: {
          bookingId: resolvedBookingId || undefined,
          invoiceId: resolvedInvoiceId || undefined,
          paymentType: data.paymentType as PaymentType,
          status: PaymentStatus.PENDING,
          amount: verifiedAmount,
          createdAt: { gte: tenMinutesAgo },
        },
        orderBy: { createdAt: "desc" },
      });

      if (existingPending?.razorpayOrderId) {
        return NextResponse.json({
          orderId: existingPending.razorpayOrderId,
          clientOrderId: existingPending.receiptNumber,
          paymentUrl: `${process.env.UPI_GATEWAY_URL || "http://localhost:8000"}/pay/${existingPending.razorpayOrderId}`,
          upiIntent: null,
          amount: Number(existingPending.amount),
          currency: "INR",
          receiptNumber: existingPending.receiptNumber,
          paymentId: existingPending.id,
          invoiceId: resolvedInvoiceId,
          reused: true,
        });
      }
    }

    // Create order with UPI Gateway (mypkdev-21/upi-gateway API)
    const order = await createUpiOrder({
      amount: verifiedAmount,
      clientOrderId,
      customerName: auth.user.name || "StaySphere Tenant",
      customerEmail: auth.user.email || undefined,
      customerMobile,
      note: `${data.paymentType.replace(/_/g, " ")} - StaySphere`,
      redirectUrl,
    });

    // Save pending payment record in DB
    const payment = await prisma.payment.create({
      data: {
        bookingId: resolvedBookingId,
        invoiceId: resolvedInvoiceId,
        paymentType: data.paymentType as PaymentType,
        amount: verifiedAmount,
        currency: "INR",
        razorpayOrderId: order.orderId, // stores UPI gateway order_id reference
        paymentMethod: "UPI_GATEWAY",
        status: PaymentStatus.PENDING,
        receiptNumber: clientOrderId,
      },
    });

    return NextResponse.json({
      orderId: order.orderId,
      clientOrderId: order.clientOrderId,
      paymentUrl: order.paymentUrl,
      upiIntent: order.upiIntent,
      amount: verifiedAmount,
      currency: "INR",
      receiptNumber: clientOrderId,
      paymentId: payment.id,
      invoiceId: resolvedInvoiceId,
    });
  } catch (error: any) {
    if (error?.errors) {
      return NextResponse.json({ error: error.errors[0]?.message || "Validation error" }, { status: 400 });
    }
    console.error("Create payment order error:", error);
    return NextResponse.json({ error: "Failed to initiate payment order" }, { status: 500 });
  }
}
