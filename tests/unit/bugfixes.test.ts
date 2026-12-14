import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const {
  mockSession,
  mockAuthUser,
  mockPrisma,
  mockInvalidateCachePrefix,
} = vi.hoisted(() => {
  const sessionFn = vi.fn();
  const authFn = vi.fn();
  const invalidateFn = vi.fn(async () => {});

  const makeModel = () => ({
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    count: vi.fn(),
    groupBy: vi.fn(),
  });

  const txPrisma: any = {
    payment: makeModel(),
    booking: makeModel(),
    bed: makeModel(),
    tenantProfile: makeModel(),
    tenantAllocation: makeModel(),
    rentSchedule: makeModel(),
    invoice: makeModel(),
    auditLog: makeModel(),
    bookingStatusHistory: makeModel(),
    virtualTour: makeModel(),
  };

  const prismaMock: any = {
    ...txPrisma,
    pGProperty: makeModel(),
    ownerProfile: makeModel(),
    review: makeModel(),
    $transaction: vi.fn(async (cb: (tx: any) => Promise<any>) => cb(txPrisma)),
    __tx: txPrisma,
  };

  return {
    mockSession: sessionFn,
    mockAuthUser: authFn,
    mockPrisma: prismaMock,
    mockInvalidateCachePrefix: invalidateFn,
  };
});

vi.mock("@/lib/db/prisma", () => ({
  default: mockPrisma,
  prisma: mockPrisma,
  isDatabaseConnectivityError: () => false,
}));

vi.mock("@/lib/cache/redisCache", () => ({
  getOrComputeCached: vi.fn(async (_key: string, _ttl: number, compute: () => Promise<any>) => ({
    value: await compute(),
    cacheHit: false,
  })),
  invalidateCachePrefix: mockInvalidateCachePrefix,
}));

vi.mock("@/lib/auth/jwt", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/jwt")>();
  return {
    ...actual,
    getServerSession: mockSession,
  };
});

vi.mock("@/lib/auth/rbac", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/rbac")>();
  return {
    ...actual,
    requireAuth: mockAuthUser,
  };
});

vi.mock("@/lib/auth/ownership", () => ({
  canManageProperty: vi.fn(async () => true),
  resolveScopedPropertyAccess: vi.fn(async () => ({
    access: { unrestricted: true, propertyWhere: {} },
  })),
}));

vi.mock("@/lib/rateLimit", () => ({
  enforceRateLimit: vi.fn(async () => null),
}));

vi.mock("@/lib/bookings/bedHoldManager", () => ({
  releaseExpiredBedHolds: vi.fn(async () => ({ releasedCount: 0, expiredBookings: [] })),
}));

import {
  normalizeIndianPhone,
  buildPhoneCandidates,
  createPaymentOrderSchema,
} from "@/lib/validators";
import {
  getRentReminderTemplate,
  getAccountApprovalTemplate,
  getAccountRejectionTemplate,
} from "@/lib/email/mailer";
import { settleSuccessfulPayment } from "@/lib/payments/settlePayment";
import { GET as getProperties } from "@/app/api/properties/route";
import { POST as createPaymentOrder } from "@/app/api/payments/create-order/route";
import { PATCH as patchBooking } from "@/app/api/bookings/route";
import { POST as createVirtualTour } from "@/app/api/virtual-tours/route";
import { BedStatus, BookingStatus, PaymentStatus, Role } from "@/lib/constants";

describe("Regression Suite: Core Process Flows & Bug Fixes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("normalizes Indian phone inputs and builds consistent lookup candidates", () => {
    expect(normalizeIndianPhone("+91 98765-43210")).toBe("+919876543210");
    expect(normalizeIndianPhone("09876543210")).toBe("+919876543210");
    expect(normalizeIndianPhone("9876543210")).toBe("+919876543210");

    const candidates = buildPhoneCandidates("+91 98765-43210");
    expect(candidates).toContain("9876543210");
    expect(candidates).toContain("+919876543210");
    expect(candidates).toContain("919876543210");
  });

  it("validates createPaymentOrderSchema with rentScheduleId", () => {
    const parsed = createPaymentOrderSchema.safeParse({
      rentScheduleId: "rs_123",
      amount: 8500,
      paymentType: "MONTHLY_RENT",
    });
    expect(parsed.success).toBe(true);
  });

  it("escapes HTML and rejects unsafe javascript: links in email templates", () => {
    const reminderHtml = getRentReminderTemplate({
      tenantName: '<script>alert("xss")</script>',
      propertyName: 'Royal & "Elite" PG',
      roomNumber: "101<b>",
      amount: 8000,
      dueDate: "05 Dec 2026",
      status: "DUE_TODAY",
      payUrl: "javascript:alert(1)",
    });

    expect(reminderHtml).not.toContain("<script>");
    expect(reminderHtml).toContain("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;");
    expect(reminderHtml).not.toContain("javascript:alert");
    expect(reminderHtml).toContain('href="#"');

    const approvalHtml = getAccountApprovalTemplate({
      userName: "<img onerror=alert(1)>",
      userEmail: "user@example.com",
      role: Role.PG_OWNER,
      loginUrl: "https://staysphere.in/login",
      propertyName: "<script>evil</script>",
    });
    expect(approvalHtml).not.toContain("<img ");
    expect(approvalHtml).not.toContain("<script>evil");

    const rejectionHtml = getAccountRejectionTemplate({
      userName: "Aarav",
      userEmail: "aarav@example.com",
      rejectionReason: "Invalid <script>doc</script>",
    });
    expect(rejectionHtml).not.toContain("<script>doc");
  });

  it("prevents late payment on EXPIRED booking from confirming stay or stealing an occupied bed", async () => {
    const tx = mockPrisma.__tx;
    tx.payment.updateMany.mockResolvedValue({ count: 1 });
    tx.payment.findUnique.mockResolvedValue({
      id: "pay_late_1",
      amount: 2000,
      bookingId: "book_exp_1",
      invoiceId: null,
      booking: {
        id: "book_exp_1",
        status: "EXPIRED",
        bedId: "bed_1",
        tenantUserId: "user_late",
        checkInDate: new Date("2026-12-01T00:00:00Z"),
        monthlyRent: 8000,
        bed: { id: "bed_1", status: BedStatus.OCCUPIED },
      },
      invoice: null,
    });
    tx.bookingStatusHistory.create.mockResolvedValue({});
    tx.auditLog.create.mockResolvedValue({});

    const outcome = await settleSuccessfulPayment({
      paymentId: "pay_late_1",
      utr: "UTR123456",
      signatureTag: "webhook",
      changedBy: "SYSTEM",
    });

    expect(outcome.settled).toBe(true);
    expect(outcome.refundRequired).toBe(true);
    expect(outcome.booking).toBeNull();
    expect(tx.booking.update).not.toHaveBeenCalled();
    expect(tx.bed.update).not.toHaveBeenCalled();
    expect(tx.tenantProfile.update).not.toHaveBeenCalled();
    expect(tx.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: "PAYMENT_REQUIRES_REFUND" }),
      })
    );
  });

  it("marks linked RentSchedule PAID and invalidates caches when invoice payment settles", async () => {
    const tx = mockPrisma.__tx;
    tx.payment.updateMany.mockResolvedValue({ count: 1 });
    tx.payment.findUnique.mockResolvedValue({
      id: "pay_rent_1",
      amount: 9200,
      bookingId: null,
      invoiceId: "inv_rent_1",
      booking: null,
      invoice: { id: "inv_rent_1", rentScheduleId: "rs_1" },
    });
    tx.invoice.update.mockResolvedValue({ id: "inv_rent_1", rentScheduleId: "rs_1", isPaid: true });
    tx.rentSchedule.update.mockResolvedValue({ id: "rs_1", status: "PAID" });

    const outcome = await settleSuccessfulPayment({
      paymentId: "pay_rent_1",
      utr: "UTR999999",
      signatureTag: "verify",
      changedBy: "user_1",
    });

    expect(outcome.settled).toBe(true);
    expect(outcome.refundRequired).toBe(false);
    expect(tx.rentSchedule.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "rs_1" },
        data: expect.objectContaining({ status: "PAID" }),
      })
    );
    expect(mockInvalidateCachePrefix).toHaveBeenCalledWith("property:detail:");
    expect(mockInvalidateCachePrefix).toHaveBeenCalledWith("owner:overview:");
  });

  it("serves public approved listings to logged-in owners on homepage and owner listings only on scope=mine", async () => {
    mockSession.mockResolvedValue({
      userId: "owner_u1",
      role: Role.PG_OWNER,
      email: "owner@staysphere.in",
      name: "Owner",
    });
    mockPrisma.pGProperty.count.mockResolvedValue(0);
    mockPrisma.pGProperty.findMany.mockResolvedValue([]);

    // Without scope=mine: public homepage query must require APPROVED & isPublished
    const publicReq = new NextRequest("http://localhost:3000/api/properties");
    await getProperties(publicReq);
    expect(mockPrisma.pGProperty.count).toHaveBeenCalledWith({
      where: expect.objectContaining({
        isPublished: true,
        verificationStatus: "APPROVED",
      }),
    });

    // With scope=mine: owner with no profile receives empty list without leaking other owners' properties
    mockPrisma.ownerProfile.findUnique.mockResolvedValue(null);
    const mineNoProfileReq = new NextRequest("http://localhost:3000/api/properties?scope=mine");
    const mineNoProfileRes = await getProperties(mineNoProfileReq);
    const mineNoProfileBody = await mineNoProfileRes.json();
    expect(mineNoProfileRes.status).toBe(200);
    expect(mineNoProfileBody.properties).toEqual([]);
  });

  it("blocks payment order creation on EXPIRED bookings and supports rentScheduleId orders", async () => {
    mockAuthUser.mockResolvedValue({
      user: {
        userId: "tenant_u1",
        email: "tenant@staysphere.in",
        name: "Tenant",
        role: Role.CUSTOMER_TENANT,
      },
    });

    mockPrisma.booking.findUnique.mockResolvedValue({
      id: "book_exp",
      tenantUserId: "tenant_u1",
      status: "EXPIRED",
      bookingAmount: 2000,
    });

    const expReq = new NextRequest("http://localhost:3000/api/payments/create-order", {
      method: "POST",
      body: JSON.stringify({
        bookingId: "book_exp",
        amount: 2000,
        paymentType: "BOOKING_ADVANCE",
      }),
    });
    const expRes = await createPaymentOrder(expReq);
    expect(expRes.status).toBe(400);

    // Valid rentScheduleId without prior invoice creates an unpaid invoice using DB totalPayable
    mockPrisma.rentSchedule.findUnique.mockResolvedValue({
      id: "rs_due_1",
      status: "DUE",
      amount: 8500,
      totalPayable: 9100,
      tenantProfile: { id: "tp_1", userId: "tenant_u1" },
      invoices: [],
    });
    mockPrisma.invoice.create.mockResolvedValue({ id: "inv_new_1", totalAmount: 9100 });
    mockPrisma.payment.findFirst.mockResolvedValue(null);
    mockPrisma.payment.create.mockResolvedValue({ id: "pay_new_1" });

    const rentReq = new NextRequest("http://localhost:3000/api/payments/create-order", {
      method: "POST",
      body: JSON.stringify({
        rentScheduleId: "rs_due_1",
        amount: 100, // client tampered amount — server must enforce ₹9,100
        paymentType: "MONTHLY_RENT",
      }),
    });
    const rentRes = await createPaymentOrder(rentReq);
    expect(rentRes.status).toBe(200);
    const rentData = await rentRes.json();
    expect(rentData.amount).toBe(9100);
    expect(rentData.invoiceId).toBe("inv_new_1");
  });

  it("clears tenantProfile.currentBedId and frees bed on booking cancellation", async () => {
    mockAuthUser.mockResolvedValue({
      user: {
        userId: "tenant_u1",
        email: "tenant@staysphere.in",
        name: "Tenant",
        role: Role.CUSTOMER_TENANT,
      },
    });
    mockPrisma.booking.findUnique.mockResolvedValue({
      id: "book_1",
      propertyId: "prop_1",
      bedId: "bed_1",
      tenantUserId: "tenant_u1",
      status: BookingStatus.AWAITING_PAYMENT,
    });
    const tx = mockPrisma.__tx;
    tx.booking.update.mockResolvedValue({ id: "book_1", status: BookingStatus.CANCELLED });
    tx.tenantAllocation.updateMany.mockResolvedValue({ count: 1 });
    tx.tenantProfile.updateMany.mockResolvedValue({ count: 1 });
    tx.tenantAllocation.findFirst.mockResolvedValue(null);
    tx.bed.update.mockResolvedValue({ id: "bed_1", status: BedStatus.AVAILABLE });
    tx.bookingStatusHistory.create.mockResolvedValue({});
    tx.auditLog.create.mockResolvedValue({});

    const req = new NextRequest("http://localhost:3000/api/bookings", {
      method: "PATCH",
      body: JSON.stringify({ bookingId: "book_1", status: "CANCELLED" }),
    });
    const res = await patchBooking(req);
    expect(res.status).toBe(200);
    expect(tx.tenantProfile.updateMany).toHaveBeenCalledWith({
      where: { userId: "tenant_u1", currentBedId: "bed_1" },
      data: { currentBedId: null },
    });
    expect(tx.bed.update).toHaveBeenCalledWith({
      where: { id: "bed_1" },
      data: { status: BedStatus.AVAILABLE },
    });
  });

  it("serializes array hotspotsJson into JSON string in POST /api/virtual-tours", async () => {
    mockAuthUser.mockResolvedValue({
      user: {
        userId: "owner_u1",
        email: "owner@staysphere.in",
        name: "Owner",
        role: Role.PG_OWNER,
      },
    });
    mockPrisma.pGProperty.findUnique.mockResolvedValue({
      id: "prop_1",
      slug: "royal-pg",
      owner: { userId: "owner_u1" },
    });
    mockPrisma.virtualTour.create.mockResolvedValue({ id: "vt_1" });

    const req = new NextRequest("http://localhost:3000/api/virtual-tours", {
      method: "POST",
      body: JSON.stringify({
        propertyId: "prop_1",
        title: "Lobby 360",
        assetType: "PANORAMA_360",
        assetUrl: "https://cdn.staysphere.in/pano.webp",
        hotspotsJson: [{ yaw: 10, pitch: 5, label: "Balcony" }],
      }),
    });
    const res = await createVirtualTour(req);
    expect(res.status).toBe(201);
    expect(mockPrisma.virtualTour.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          hotspotsJson: JSON.stringify([{ yaw: 10, pitch: 5, label: "Balcony" }]),
        }),
      })
    );
  });
});
