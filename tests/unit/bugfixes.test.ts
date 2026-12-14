import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const {
  mockSession,
  mockAuthUser,
  mockPrisma,
  mockInvalidateCachePrefix,
  mockFailoverStatus,
  mockSaveFileBuffer,
  mockReadFileBuffer,
} = vi.hoisted(() => {
  const sessionFn = vi.fn();
  const authFn = vi.fn();
  const invalidateFn = vi.fn(async () => {});
  const failoverFn = vi.fn(() => ({ activeRole: "primary" }));
  const saveBufFn = vi.fn();
  const readBufFn = vi.fn();

  const makeModel = () => ({
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    findUniqueOrThrow: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    createMany: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    deleteMany: vi.fn(),
    count: vi.fn(),
    groupBy: vi.fn(),
  });

  const txPrisma: any = {
    user: makeModel(),
    ownerProfile: makeModel(),
    staffProfile: makeModel(),
    media: makeModel(),
    notification: makeModel(),
    emailLog: makeModel(),
    pGProperty: makeModel(),
    room: makeModel(),
    amenity: makeModel(),
    propertyMedia: makeModel(),
    propertyAmenity: makeModel(),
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
    review: makeModel(),
    $transaction: vi.fn(async (cb: (tx: any) => Promise<any>) => cb(txPrisma)),
    __tx: txPrisma,
  };

  return {
    mockSession: sessionFn,
    mockAuthUser: authFn,
    mockPrisma: prismaMock,
    mockInvalidateCachePrefix: invalidateFn,
    mockFailoverStatus: failoverFn,
    mockSaveFileBuffer: saveBufFn,
    mockReadFileBuffer: readBufFn,
  };
});

vi.mock("@/lib/db/prisma", () => ({
  default: mockPrisma,
  prisma: mockPrisma,
  isDatabaseConnectivityError: () => false,
  getDbFailoverStatus: mockFailoverStatus,
}));

vi.mock("@/lib/media/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/media/storage")>();
  return {
    ...actual,
    saveFileBuffer: mockSaveFileBuffer,
    readFileBuffer: mockReadFileBuffer,
  };
});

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
  validateGovernmentIdNumber,
} from "@/lib/validators";
import {
  getRentReminderTemplate,
  getAccountApprovalTemplate,
  getAccountRejectionTemplate,
} from "@/lib/email/mailer";
import { settleSuccessfulPayment } from "@/lib/payments/settlePayment";
import {
  GET as getProperties,
  POST as createPropertyHandler,
} from "@/app/api/properties/route";
import { PATCH as patchPropertyHandler } from "@/app/api/properties/[id]/route";
import { POST as verifyPropertyHandler } from "@/app/api/admin/properties/[id]/verify/route";
import { POST as createPaymentOrder } from "@/app/api/payments/create-order/route";
import { PATCH as patchBooking } from "@/app/api/bookings/route";
import { hashPassword } from "@/lib/auth/jwt";
import { POST as loginHandler } from "@/app/api/auth/login/route";
import { GET as meHandler } from "@/app/api/auth/me/route";
import { POST as registerHandler } from "@/app/api/auth/register/route";
import { GET as getAdminKycHandler } from "@/app/api/admin/kyc/route";
import {
  POST as createAdminUserHandler,
  PATCH as patchAdminUserHandler,
} from "@/app/api/admin/users/route";
import { POST as uploadMediaHandler } from "@/app/api/media/upload/route";
import { GET as getMediaFileHandler } from "@/app/api/media/file/[id]/route";
import { POST as createVirtualTour } from "@/app/api/virtual-tours/route";
import { BedStatus, BookingStatus, PaymentStatus, Role } from "@/lib/constants";

describe("Regression Suite: Core Process Flows & Bug Fixes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFailoverStatus.mockReturnValue({ activeRole: "primary" });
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

  describe("Failover-Safe Auth & Media Upload/Serving", () => {
    it("preserves valid JWT session in requireAuth during secondary failover when staffProfile/user lags, but rejects on primary or explicit deactivation", async () => {
      const { requireAuth } = await vi.importActual<typeof import("@/lib/auth/rbac")>("@/lib/auth/rbac");

      mockSession.mockResolvedValue({
        userId: "staff_u1",
        email: "manager@staysphere.in",
        name: "Vikram Manager",
        role: Role.PG_STAFF,
        ownerId: "owner_1",
        staffRole: "PROPERTY_MANAGER",
        permissions: ["MANAGE_BEDS"],
      });

      // Secondary failover with missing staffProfile row (lagging replica)
      mockFailoverStatus.mockReturnValue({ activeRole: "secondary" });
      mockPrisma.user.findUnique.mockResolvedValue({
        id: "staff_u1",
        role: Role.PG_STAFF,
        isActive: true,
        email: "manager@staysphere.in",
        name: "Vikram Manager",
        ownerProfile: null,
        staffProfile: null,
      });

      const secRes = await requireAuth([Role.PG_STAFF]);
      expect("user" in secRes).toBe(true);
      if ("user" in secRes) {
        expect(secRes.user.ownerId).toBe("owner_1");
        expect(secRes.user.permissions).toEqual(["MANAGE_BEDS"]);
      }

      // Secondary failover with un-replicated user row altogether
      mockPrisma.user.findUnique.mockResolvedValue(null);
      const secMissingUser = await requireAuth([Role.PG_STAFF]);
      expect("user" in secMissingUser).toBe(true);

      // Explicitly deactivated account STILL rejected even on secondary
      mockPrisma.user.findUnique.mockResolvedValue({
        id: "staff_u1",
        role: Role.PG_STAFF,
        isActive: false,
        email: "manager@staysphere.in",
        name: "Vikram Manager",
        ownerProfile: null,
        staffProfile: null,
      });
      const secDeactivated = await requireAuth([Role.PG_STAFF]);
      expect("errorResponse" in secDeactivated).toBe(true);
      if ("errorResponse" in secDeactivated) {
        expect(secDeactivated.errorResponse.status).toBe(401);
      }

      // Primary DB with missing staffProfile is rejected (403)
      mockFailoverStatus.mockReturnValue({ activeRole: "primary" });
      mockPrisma.user.findUnique.mockResolvedValue({
        id: "staff_u1",
        role: Role.PG_STAFF,
        isActive: true,
        email: "manager@staysphere.in",
        name: "Vikram Manager",
        ownerProfile: null,
        staffProfile: null,
      });
      const primNoStaff = await requireAuth([Role.PG_STAFF]);
      expect("errorResponse" in primNoStaff).toBe(true);
      if ("errorResponse" in primNoStaff) {
        expect(primNoStaff.errorResponse.status).toBe(403);
      }
    });

    it("does not clear staysphere_token cookie in GET /api/auth/me during secondary failover lag", async () => {
      mockSession.mockResolvedValue({
        userId: "owner_u1",
        email: "owner1@staysphere.in",
        name: "Owner One",
        role: Role.PG_OWNER,
        ownerId: "owner_1",
      });
      mockFailoverStatus.mockReturnValue({ activeRole: "secondary" });
      mockPrisma.user.findUnique.mockResolvedValue(null);

      const req = new NextRequest("http://localhost:3000/api/auth/me");
      const res = await meHandler(req);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.user?.email).toBe("owner1@staysphere.in");
      expect(res.cookies.get("staysphere_token")).toBeUndefined();
    });

    it("rejects PG_STAFF login without active staffProfile (403) and respects HTTP vs HTTPS for Secure cookie flag", async () => {
      const passwordHash = await hashPassword("Pass@2026");

      // Missing staffProfile for PG_STAFF -> 403
      mockPrisma.user.findFirst.mockResolvedValue({
        id: "staff_u1",
        email: "manager@staysphere.in",
        name: "Manager",
        role: Role.PG_STAFF,
        isActive: true,
        passwordHash,
        ownerProfile: null,
        tenantProfile: null,
        staffProfile: null,
      });

      const blockedReq = new NextRequest("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "manager@staysphere.in", password: "Pass@2026" }),
      });
      const blockedRes = await loginHandler(blockedReq);
      expect(blockedRes.status).toBe(403);

      // Valid owner login over HTTP -> cookie secure=false
      mockPrisma.user.findFirst.mockResolvedValue({
        id: "owner_u1",
        email: "owner1@staysphere.in",
        name: "Owner One",
        role: Role.PG_OWNER,
        isActive: true,
        passwordHash,
        ownerProfile: { id: "owner_1", businessName: "StaySphere Homes", verificationStatus: "APPROVED" },
        tenantProfile: null,
        staffProfile: null,
      });

      const httpReq = new NextRequest("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "owner1@staysphere.in", password: "Pass@2026" }),
      });
      const httpRes = await loginHandler(httpReq);
      expect(httpRes.status).toBe(200);
      const httpCookie = httpRes.cookies.get("staysphere_token");
      expect(httpCookie?.value).toBeTruthy();
      expect(httpCookie?.secure).toBe(false);

      // Valid owner login behind HTTPS proxy -> cookie secure=true
      const httpsReq = new NextRequest("http://staysphere.vercel.app/api/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-proto": "https",
        },
        body: JSON.stringify({ email: "owner1@staysphere.in", password: "Pass@2026" }),
      });
      const httpsRes = await loginHandler(httpsReq);
      expect(httpsRes.status).toBe(200);
      expect(httpsRes.cookies.get("staysphere_token")?.secure).toBe(true);
    });

    it("infers PDF MIME via magic bytes and persists inline DB fallback on EROFS in POST /api/media/upload", async () => {
      mockSession.mockResolvedValue(null);
      mockSaveFileBuffer.mockRejectedValue(
        Object.assign(new Error("EROFS: read-only file system"), { code: "EROFS" })
      );
      mockPrisma.media.create.mockResolvedValue({ id: "doc_test" });

      const pdfBytes = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n", "ascii");
      const formData = new FormData();
      const file = new File([pdfBytes], "aadhaar.pdf", { type: "" });
      formData.append("file", file);
      formData.append("purpose", "KYC");

      const req = new NextRequest("http://localhost:3000/api/media/upload", {
        method: "POST",
        body: formData,
      });
      const res = await uploadMediaHandler(req);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.mimeType).toBe("application/pdf");
      expect(data.url).toMatch(/^\/api\/media\/file\/doc_/);
      expect(mockPrisma.media.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            ownerUserId: "anonymous",
            visibility: "PRIVATE",
            variants: expect.stringContaining(pdfBytes.toString("base64")),
          }),
        })
      );
    });

    it("serves inline base64 media and enforces RBAC on non-anonymous PRIVATE files in GET /api/media/file/[id]", async () => {
      const pdfBytes = Buffer.from("%PDF-1.4\nhello\n", "ascii");

      // 1. Pre-signup anonymous KYC upload is readable
      mockPrisma.media.findUnique.mockResolvedValue({
        id: "doc_anon",
        ownerUserId: "anonymous",
        status: "READY",
        deletedAt: null,
        storageKey: "uploads/documents/anonymous/doc_anon.pdf",
        visibility: "PRIVATE",
        variants: JSON.stringify({
          inlineFile: {
            mimeType: "application/pdf",
            filename: "aadhaar.pdf",
            base64: pdfBytes.toString("base64"),
          },
        }),
      });

      const anonRes = await getMediaFileHandler(
        new NextRequest("http://localhost:3000/api/media/file/doc_anon"),
        { params: Promise.resolve({ id: "doc_anon" }) }
      );
      expect(anonRes.status).toBe(200);
      expect(anonRes.headers.get("Content-Type")).toBe("application/pdf");
      expect(anonRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
      const servedBuf = Buffer.from(await anonRes.arrayBuffer());
      expect(servedBuf.equals(pdfBytes)).toBe(true);

      // 2. Non-anonymous PRIVATE upload blocks unauthenticated and other tenants
      mockPrisma.media.findUnique.mockResolvedValue({
        id: "doc_priv",
        ownerUserId: "tenant_u1",
        status: "READY",
        deletedAt: null,
        storageKey: "uploads/documents/tenant_u1/doc_priv.pdf",
        visibility: "PRIVATE",
        variants: JSON.stringify({
          inlineFile: { mimeType: "application/pdf", base64: pdfBytes.toString("base64") },
        }),
      });

      mockSession.mockResolvedValue(null);
      const unauthRes = await getMediaFileHandler(
        new NextRequest("http://localhost:3000/api/media/file/doc_priv"),
        { params: Promise.resolve({ id: "doc_priv" }) }
      );
      expect(unauthRes.status).toBe(401);

      mockSession.mockResolvedValue({
        userId: "tenant_other",
        email: "other@staysphere.in",
        name: "Other",
        role: Role.CUSTOMER_TENANT,
      });
      const forbiddenRes = await getMediaFileHandler(
        new NextRequest("http://localhost:3000/api/media/file/doc_priv"),
        { params: Promise.resolve({ id: "doc_priv" }) }
      );
      expect(forbiddenRes.status).toBe(403);

      mockSession.mockResolvedValue({
        userId: "tenant_u1",
        email: "t1@staysphere.in",
        name: "Tenant One",
        role: Role.CUSTOMER_TENANT,
      });
      const ownerRes = await getMediaFileHandler(
        new NextRequest("http://localhost:3000/api/media/file/doc_priv"),
        { params: Promise.resolve({ id: "doc_priv" }) }
      );
      expect(ownerRes.status).toBe(200);
    });
  });

  describe("Tenant Full Registration, Admin KYC Queue & Create User Flows", () => {
    it("validates Government ID numbers accurately per ID type", () => {
      expect(validateGovernmentIdNumber("Aadhaar Card", "1234 5678 9012")).toBeNull();
      expect(validateGovernmentIdNumber("Aadhaar Card", "12345")).toContain("12-digit");
      expect(validateGovernmentIdNumber("PAN Card", "ABCDE1234F")).toBeNull();
      expect(validateGovernmentIdNumber("PAN Card", "INVALID123")).toContain("PAN");
      expect(validateGovernmentIdNumber("Passport", "Z1234567")).toBeNull();
    });

    it("rejects incomplete fullProfile tenant registration and persists all details + admin notification on valid submit", async () => {
      mockPrisma.user.findFirst.mockResolvedValue(null);

      // Missing permanent address / guardian / ID doc when fullProfile: true -> 400
      const badReq = new NextRequest("http://localhost:3000/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullProfile: true,
          role: "CUSTOMER_TENANT",
          name: "Priya Nair",
          email: "priya@staysphere.in",
          phone: "9876543210",
          password: "Password@2026",
          idProofType: "Aadhaar Card",
          idProofNumber: "1234 5678 9012",
          tcAccepted: true,
        }),
      });
      const badRes = await registerHandler(badReq);
      expect(badRes.status).toBe(400);

      // Complete structured tenant submission -> 201 + notifies admin + claims anonymous doc media
      const tx = mockPrisma.__tx;
      tx.user.create.mockResolvedValue({
        id: "tenant_u99",
        name: "Priya Nair",
        email: "priya@staysphere.in",
        role: Role.CUSTOMER_TENANT,
        isActive: false,
      });
      tx.tenantProfile.create.mockResolvedValue({ id: "tp_99" });
      tx.media.updateMany.mockResolvedValue({ count: 1 });
      tx.user.findMany.mockResolvedValue([{ id: "admin_1" }]);
      tx.notification.createMany.mockResolvedValue({ count: 1 });
      tx.auditLog.create.mockResolvedValue({});

      const okReq = new NextRequest("http://localhost:3000/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullProfile: true,
          role: "CUSTOMER_TENANT",
          name: "Priya Nair",
          email: "priya@staysphere.in",
          phone: "9876543210",
          password: "Password@2026",
          dateOfBirth: "2001-05-14",
          gender: "FEMALE",
          occupation: "WORKING_PROFESSIONAL",
          organizationName: "Infosys Bengaluru",
          addressLine1: "42 MG Road, Shivaji Nagar",
          addressLine2: "Near Central Mall",
          city: "Pune",
          state: "Maharashtra",
          pincode: "411001",
          emergencyContactName: "Ramesh Nair",
          emergencyRelation: "PARENT",
          emergencyContact: "9437111222",
          foodPreference: "VEG",
          idProofType: "Aadhaar Card",
          idProofNumber: "1234 5678 9012",
          idProofDocumentUrl: "/api/media/file/doc_aadhaar_99",
          photoUrl: "/api/media/file/doc_photo_99",
          tcAccepted: true,
        }),
      });
      const okRes = await registerHandler(okReq);
      expect(okRes.status).toBe(201);
      expect(tx.tenantProfile.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            userId: "tenant_u99",
            addressLine1: "42 MG Road, Shivaji Nagar",
            city: "Pune",
            state: "Maharashtra",
            pincode: "411001",
            emergencyContactName: "Ramesh Nair",
            occupation: "WORKING_PROFESSIONAL",
            organizationName: "Infosys Bengaluru",
            kycStatus: "PENDING",
            isKycVerified: false,
          }),
        })
      );
      expect(tx.media.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ["doc_aadhaar_99", "doc_photo_99"] }, ownerUserId: "anonymous" },
        data: { ownerUserId: "tenant_u99" },
      });
      expect(tx.notification.createMany).toHaveBeenCalled();
    });

    it("surfaces tenant address/guardian fields and auto-backfills pending tenants in GET /api/admin/kyc", async () => {
      mockAuthUser.mockResolvedValue({
        user: { userId: "admin_1", email: "admin@staysphere.in", name: "Admin", role: Role.SUPER_ADMIN },
      });
      mockPrisma.user.findMany
        .mockResolvedValueOnce([]) // missing owners
        .mockResolvedValueOnce([{ id: "tenant_missing_prof" }]); // missing pending tenant profile
      mockPrisma.tenantProfile.create.mockResolvedValue({ id: "tp_backfill" });
      mockPrisma.ownerProfile.findMany.mockResolvedValue([]);
      mockPrisma.tenantProfile.findMany.mockResolvedValue([
        {
          id: "tp_1",
          userId: "u_t1",
          isKycVerified: false,
          kycStatus: "PENDING",
          dateOfBirth: new Date("2000-01-01"),
          gender: "MALE",
          occupation: "STUDENT",
          organizationName: "NIT Surathkal",
          addressLine1: "12 Beach Road",
          addressLine2: null,
          city: "Mangalore",
          state: "Karnataka",
          pincode: "575025",
          emergencyContactName: "Suresh",
          emergencyRelation: "PARENT",
          emergencyContact: "+919876500001",
          foodPreference: "VEG",
          preferredMoveInDate: null,
          photoUrl: null,
          idProofType: "Aadhaar Card",
          idProofNumber: "111122223333",
          idProofDocumentUrl: "/api/media/file/doc_1",
          tcAcceptedAt: new Date(),
          tcVersion: "v1.0-2026",
          rejectionReason: null,
          user: { id: "u_t1", name: "Arjun", email: "arjun@example.com", phone: "+919876500000", isActive: false, createdAt: new Date() },
          currentBed: null,
          allocations: [],
          createdAt: new Date(),
        },
      ]);

      const res = await getAdminKycHandler(new NextRequest("http://localhost:3000/api/admin/kyc?type=ALL&status=ALL"));
      expect(res.status).toBe(200);
      expect(mockPrisma.tenantProfile.create).toHaveBeenCalledWith({
        data: { userId: "tenant_missing_prof", isKycVerified: false, kycStatus: "PENDING" },
      });
      const json = await res.json();
      expect(json.summary.pendingTenants).toBe(1);
      expect(json.tenants[0].city).toBe("Mangalore");
      expect(json.tenants[0].emergencyContactName).toBe("Suresh");
    });

    it("activates user and approves pending KYC atomically in PATCH /api/admin/users and creates complete tenant on behalf of user in POST /api/admin/users", async () => {
      mockAuthUser.mockResolvedValue({
        user: { userId: "admin_1", email: "admin@staysphere.in", name: "Admin", role: Role.SUPER_ADMIN },
      });

      // 1. Approve & activate via PATCH /api/admin/users
      mockPrisma.user.findUnique.mockResolvedValue({
        id: "u_pending",
        isActive: false,
        role: Role.CUSTOMER_TENANT,
        name: "Arjun",
        ownerProfile: null,
        tenantProfile: { id: "tp_1", isKycVerified: false, kycStatus: "PENDING" },
      });
      const tx = mockPrisma.__tx;
      tx.ownerProfile.updateMany.mockResolvedValue({ count: 0 });
      tx.tenantProfile.updateMany.mockResolvedValue({ count: 1 });
      tx.user.update.mockResolvedValue({
        id: "u_pending",
        name: "Arjun",
        email: "arjun@example.com",
        role: Role.CUSTOMER_TENANT,
        isActive: true,
      });
      mockPrisma.notification.create.mockResolvedValue({});
      mockPrisma.auditLog.create.mockResolvedValue({});

      const patchRes = await patchAdminUserHandler(
        new NextRequest("http://localhost:3000/api/admin/users", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId: "u_pending", isActive: true, approveKyc: true }),
        })
      );
      expect(patchRes.status).toBe(200);
      expect(tx.tenantProfile.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId: "u_pending" },
          data: expect.objectContaining({ isKycVerified: true, kycStatus: "APPROVED" }),
        })
      );

      // 2. Admin Create User on behalf of resident via POST /api/admin/users
      mockPrisma.user.findFirst.mockResolvedValue(null);
      tx.user.create.mockResolvedValue({
        id: "u_admin_created",
        name: "Kiran Verma",
        email: "kiran@example.com",
        phone: "+919988776655",
        role: Role.CUSTOMER_TENANT,
        isActive: true,
        createdAt: new Date(),
      });
      tx.tenantProfile.create.mockResolvedValue({ id: "tp_admin" });
      tx.media.updateMany.mockResolvedValue({ count: 1 });

      const createRes = await createAdminUserHandler(
        new NextRequest("http://localhost:3000/api/admin/users", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: "Kiran Verma",
            email: "kiran@example.com",
            phone: "9988776655",
            password: "StayPassword@2026",
            role: "CUSTOMER_TENANT",
            activateImmediately: true,
            verifyKycImmediately: true,
            sendCredentialsEmail: false,
            addressLine1: "88 Civil Lines",
            city: "Jaipur",
            state: "Rajasthan",
            pincode: "302006",
            emergencyContactName: "Mohan Verma",
            emergencyRelation: "PARENT",
            emergencyContact: "9829012345",
            occupation: "STUDENT",
            organizationName: "MNIT Jaipur",
            idProofType: "Aadhaar Card",
            idProofNumber: "555566667777",
            idProofDocumentUrl: "/api/media/file/doc_kiran",
          }),
        })
      );
      expect(createRes.status).toBe(201);
      const createdJson = await createRes.json();
      expect(createdJson.success).toBe(true);
      expect(tx.tenantProfile.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            userId: "u_admin_created",
            city: "Jaipur",
            pincode: "302006",
            isKycVerified: true,
            kycStatus: "APPROVED",
          }),
        })
      );
    });
  });

  describe("Regression Suite: Property Rooms, AC, Visibility & Approval Pipeline", () => {
    it("creates property + rooms + beds + AC atomically via POST /api/properties and notifies admins", async () => {
      mockAuthUser.mockResolvedValue({
        user: { userId: "owner_u1", email: "owner@staysphere.in", name: "Vikram Host", role: Role.PG_OWNER },
      });
      mockPrisma.ownerProfile.findUnique.mockResolvedValue({ id: "op_1", userId: "owner_u1", isKycVerified: true });
      mockPrisma.amenity.findMany.mockResolvedValue([{ id: "am_wifi" }]);

      const tx = mockPrisma.__tx;
      tx.pGProperty.create.mockResolvedValue({ id: "prop_new_1" });
      tx.room.create
        .mockResolvedValueOnce({ id: "rm_101" })
        .mockResolvedValueOnce({ id: "rm_102" });
      tx.bed.createMany.mockResolvedValue({ count: 2 });
      tx.pGProperty.findUniqueOrThrow.mockResolvedValue({
        id: "prop_new_1",
        slug: "emerald-stay-abc",
        name: "Emerald Stay",
        verificationStatus: "PENDING_VERIFICATION",
        isPublished: false,
        startingRent: 8000,
        rooms: [
          { id: "rm_101", roomNumber: "101", hasAirCondition: true, beds: [{ bedNumber: "A" }, { bedNumber: "B" }] },
          { id: "rm_102", roomNumber: "102", hasAirCondition: false, beds: [{ bedNumber: "A" }, { bedNumber: "B" }, { bedNumber: "C" }] },
        ],
      });
      mockPrisma.user.findMany.mockResolvedValue([{ id: "admin_1" }]);
      mockPrisma.notification.createMany.mockResolvedValue({ count: 2 });

      const req = new NextRequest("http://localhost:3000/api/properties", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Emerald Stay",
          description: "Comfortable student PG with AC and non-AC double and triple sharing rooms.",
          propertyType: "PG",
          genderPreference: "COED",
          foodOption: "THREE_MEALS",
          menuItems: { breakfast: ["Idli", "Poha"] },
          startingRent: 10000,
          securityDeposit: 15000,
          address: {
            addressLine1: "42 Indiranagar 100ft Rd",
            locality: "Indiranagar",
            city: "Bangalore",
            state: "Karnataka",
            pincode: "560038",
            latitude: 12.9716,
            longitude: 77.6412,
          },
          amenityIds: ["am_wifi"],
          images: ["https://cdn.example.com/pg-cover.jpg"],
          rooms: [
            {
              roomNumber: "101",
              floorNumber: 1,
              sharingType: "DOUBLE",
              bedCount: 2,
              monthlyRent: 9500,
              securityDeposit: 15000,
              hasAttachedBath: true,
              hasBalcony: false,
              hasAirCondition: true,
            },
            {
              roomNumber: "102",
              floorNumber: 1,
              sharingType: "TRIPLE",
              bedCount: 3,
              monthlyRent: 8000,
              securityDeposit: 12000,
              hasAttachedBath: false,
              hasBalcony: true,
              hasAirCondition: false,
            },
          ],
        }),
      });

      const res = await createPropertyHandler(req);
      expect(res.status).toBe(201);
      const body = await res.json();
      expect(body.approvalRequired).toBe(true);
      expect(tx.pGProperty.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            startingRent: 8000,
            isPublished: false,
            verificationStatus: "PENDING_VERIFICATION",
          }),
        })
      );
      expect(tx.room.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ roomNumber: "101", hasAirCondition: true, hasAttachedBath: true }),
        })
      );
      expect(tx.room.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ roomNumber: "102", hasAirCondition: false, hasBalcony: true }),
        })
      );
      expect(tx.bed.createMany).toHaveBeenCalledTimes(2);
      expect(mockPrisma.notification.createMany).toHaveBeenCalled();
    });

    it("rejects duplicate room numbers cleanly in POST /api/properties", async () => {
      mockAuthUser.mockResolvedValue({
        user: { userId: "owner_u1", email: "owner@staysphere.in", name: "Vikram Host", role: Role.PG_OWNER },
      });
      mockPrisma.ownerProfile.findUnique.mockResolvedValue({ id: "op_1", userId: "owner_u1" });

      const req = new NextRequest("http://localhost:3000/api/properties", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Duplicate Room Stay",
          description: "Testing duplicate room number detection across configured rooms.",
          genderPreference: "BOYS",
          startingRent: 8500,
          securityDeposit: 12000,
          address: {
            addressLine1: "12 MG Road",
            locality: "Koramangala",
            city: "Bangalore",
            state: "Karnataka",
            pincode: "560034",
            latitude: 12.9352,
            longitude: 77.6245,
          },
          images: ["https://cdn.example.com/pg.jpg"],
          rooms: [
            { roomNumber: "101", floorNumber: 1, sharingType: "DOUBLE", bedCount: 2, monthlyRent: 8500 },
            { roomNumber: "101", floorNumber: 1, sharingType: "SINGLE", bedCount: 1, monthlyRent: 11000 },
          ],
        }),
      });

      const res = await createPropertyHandler(req);
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("Duplicate room number");
    });

    it("filters public properties by hasAirCondition + sharing without exposing unapproved properties", async () => {
      mockSession.mockResolvedValue(null);
      mockPrisma.pGProperty.count.mockResolvedValue(0);
      mockPrisma.pGProperty.findMany.mockResolvedValue([]);

      const req = new NextRequest(
        "http://localhost:3000/api/properties?city=Bangalore&sharing=DOUBLE&hasAirCondition=true&hasAttachedBath=true"
      );
      const res = await getProperties(req);
      expect(res.status).toBe(200);
      expect(mockPrisma.pGProperty.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            isPublished: true,
            verificationStatus: "APPROVED",
            rooms: {
              some: {
                isActive: true,
                sharingType: "DOUBLE",
                hasAirCondition: true,
                hasAttachedBath: true,
              },
            },
          }),
        })
      );
    });

    it("allows owner to resubmit rejected property via PATCH and sends owner notification on Admin verify", async () => {
      // 1. Owner edits & resubmits rejected property
      mockAuthUser.mockResolvedValue({
        user: { userId: "owner_u1", email: "owner@staysphere.in", name: "Vikram Host", role: Role.PG_OWNER },
      });
      mockPrisma.pGProperty.findUnique
        .mockResolvedValueOnce({
          id: "prop_1",
          slug: "emerald-stay",
          name: "Emerald Stay",
          verificationStatus: "REJECTED",
          owner: { userId: "owner_u1" },
        })
        .mockResolvedValueOnce({
          id: "prop_1",
          name: "Emerald Stay Updated",
          verificationStatus: "PENDING_VERIFICATION",
          isPublished: false,
        });
      const tx = mockPrisma.__tx;
      tx.pGProperty.update.mockResolvedValue({ id: "prop_1" });
      mockPrisma.user.findMany.mockResolvedValue([{ id: "admin_1" }]);
      mockPrisma.notification.createMany.mockResolvedValue({ count: 1 });

      const patchRes = await patchPropertyHandler(
        new NextRequest("http://localhost:3000/api/properties/prop_1", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: "Emerald Stay Updated",
            description: "Updated property listing details with verified floor photos and room inventory.",
            resubmit: true,
          }),
        }),
        { params: Promise.resolve({ id: "prop_1" }) }
      );
      expect(patchRes.status).toBe(200);
      expect(tx.pGProperty.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            verificationStatus: "PENDING_VERIFICATION",
            isPublished: false,
            rejectionReason: null,
          }),
        })
      );

      // 2. Super Admin approves property -> publishes & notifies owner
      mockAuthUser.mockResolvedValue({
        user: { userId: "admin_1", email: "admin@staysphere.in", name: "Admin", role: Role.SUPER_ADMIN },
      });
      mockPrisma.pGProperty.findUnique.mockResolvedValue({
        id: "prop_1",
        slug: "emerald-stay",
        name: "Emerald Stay Updated",
        owner: { userId: "owner_u1" },
      });
      mockPrisma.pGProperty.update.mockResolvedValue({
        id: "prop_1",
        verificationStatus: "APPROVED",
        isPublished: true,
      });
      mockPrisma.auditLog.create.mockResolvedValue({});
      mockPrisma.notification.create.mockResolvedValue({});

      const verifyRes = await verifyPropertyHandler(
        new NextRequest("http://localhost:3000/api/admin/properties/prop_1/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "APPROVE" }),
        }),
        { params: Promise.resolve({ id: "prop_1" }) }
      );
      expect(verifyRes.status).toBe(200);
      expect(mockPrisma.notification.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            userId: "owner_u1",
            title: "Property Approved & Live!",
          }),
        })
      );
    });
  });
});
