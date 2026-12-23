import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const { mockAuthUser, mockPrisma } = vi.hoisted(() => {
  const authFn = vi.fn();
  const makeModel = () => ({
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    delete: vi.fn(),
    count: vi.fn(),
  });
  const prismaObj: any = {
    room: makeModel(),
    pGProperty: makeModel(),
    tenantAllocation: makeModel(),
    booking: makeModel(),
    virtualTour: makeModel(),
    notification: makeModel(),
    payment: makeModel(),
    $transaction: vi.fn(async (cb: any) => cb(prismaObj)),
  };
  return { mockAuthUser: authFn, mockPrisma: prismaObj };
});

vi.mock("@/lib/db/prisma", () => ({ default: mockPrisma }));
vi.mock("@/lib/auth/rbac", () => ({
  requireAuth: async (allowedRoles?: string[]) => {
    const user = mockAuthUser();
    if (!user) {
      return {
        errorResponse: new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 }),
      };
    }
    if (allowedRoles && !allowedRoles.includes(user.role)) {
      return {
        errorResponse: new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 }),
      };
    }
    return { user };
  },
}));
vi.mock("@/lib/cache/redisCache", () => ({
  invalidateCachePrefix: vi.fn(async () => {}),
  getCached: vi.fn(async () => null),
  setCached: vi.fn(async () => {}),
}));

import { updateRoomSchema, updateVirtualTourSchema } from "@/lib/validators";
import { DELETE as deleteRoom } from "@/app/api/rooms/[id]/route";
import { PATCH as patchTour } from "@/app/api/virtual-tours/[id]/route";
import { GET as getNotifications, PATCH as patchNotifications } from "@/app/api/notifications/route";
import { GET as getInvoiceHtml } from "@/app/api/invoices/[paymentId]/route";
import { solveOptimalRoute } from "@/lib/maps/routing";

describe("Recent Enhancements Suite", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("validates updateRoomSchema and updateVirtualTourSchema safely", () => {
    expect(updateRoomSchema.safeParse({ monthlyRent: 9500, hasAirCondition: true }).success).toBe(true);
    expect(updateRoomSchema.safeParse({ monthlyRent: -500 }).success).toBe(false);

    expect(
      updateVirtualTourSchema.safeParse({
        title: "Room 101 Tour",
        assetUrl: "https://cdn.staysphere.in/tour.jpg",
      }).success
    ).toBe(true);
    expect(
      updateVirtualTourSchema.safeParse({
        assetUrl: "javascript:alert(1)",
      }).success
    ).toBe(false);
  });

  it("blocks DELETE /api/rooms/[id] with 409 when room has active tenant allocations", async () => {
    mockAuthUser.mockReturnValue({ userId: "owner-u1", role: "PG_OWNER" });
    mockPrisma.room.findUnique.mockResolvedValue({
      id: "room-1",
      propertyId: "prop-1",
      property: { slug: "prop-1", owner: { userId: "owner-u1" } },
      beds: [{ id: "bed-1" }],
    });
    mockPrisma.tenantAllocation.count.mockResolvedValue(1);
    mockPrisma.booking.count.mockResolvedValue(0);

    const req = new NextRequest("http://localhost/api/rooms/room-1", { method: "DELETE" });
    const res = await deleteRoom(req, { params: Promise.resolve({ id: "room-1" }) });
    expect(res.status).toBe(409);
    expect(mockPrisma.room.delete).not.toHaveBeenCalled();
  });

  it("enforces property ownership on PATCH /api/virtual-tours/[id] and serializes hotspots", async () => {
    mockPrisma.virtualTour.findUnique.mockResolvedValue({
      id: "tour-1",
      propertyId: "prop-1",
      property: { slug: "prop-1", owner: { userId: "owner-u1" } },
    });

    // Non-owner rejected
    mockAuthUser.mockReturnValue({ userId: "other-owner", role: "PG_OWNER" });
    const forbiddenReq = new NextRequest("http://localhost/api/virtual-tours/tour-1", {
      method: "PATCH",
      body: JSON.stringify({ title: "Hijacked" }),
    });
    const forbiddenRes = await patchTour(forbiddenReq, {
      params: Promise.resolve({ id: "tour-1" }),
    });
    expect(forbiddenRes.status).toBe(403);

    // Owner succeeds
    mockAuthUser.mockReturnValue({ userId: "owner-u1", role: "PG_OWNER" });
    mockPrisma.virtualTour.update.mockResolvedValue({
      id: "tour-1",
      hotspotsJson: JSON.stringify([{ yaw: 10, pitch: 5, text: "Balcony" }]),
    });
    const okReq = new NextRequest("http://localhost/api/virtual-tours/tour-1", {
      method: "PATCH",
      body: JSON.stringify({ hotspotsJson: [{ yaw: 10, pitch: 5, text: "Balcony" }] }),
    });
    const okRes = await patchTour(okReq, { params: Promise.resolve({ id: "tour-1" }) });
    expect(okRes.status).toBe(200);
  });

  it("fetches and marks notifications as read in /api/notifications", async () => {
    mockAuthUser.mockReturnValue({ userId: "user-1", role: "CUSTOMER_TENANT" });
    mockPrisma.notification.findMany.mockResolvedValue([
      { id: "n1", title: "Rent Due", message: "Due on 5th", isRead: false },
    ]);
    mockPrisma.notification.count.mockResolvedValueOnce(1).mockResolvedValueOnce(0);

    const getRes = await getNotifications();
    const getBody = await getRes.json();
    expect(getRes.status).toBe(200);
    expect(getBody.unreadCount).toBe(1);

    const patchReq = new NextRequest("http://localhost/api/notifications", {
      method: "PATCH",
      body: JSON.stringify({ markAll: true }),
    });
    const patchRes = await patchNotifications(patchReq);
    const patchBody = await patchRes.json();
    expect(patchRes.status).toBe(200);
    expect(patchBody.unreadCount).toBe(0);
    expect(mockPrisma.notification.updateMany).toHaveBeenCalled();
  });

  it("enforces RBAC and escapes HTML in GET /api/invoices/[paymentId]", async () => {
    mockPrisma.payment.findUnique.mockResolvedValue({
      id: "pay-1",
      receiptNumber: "RCPT-001",
      paymentType: "MONTHLY_RENT",
      paymentMethod: "UPI_GATEWAY",
      amount: 9000,
      currency: "INR",
      status: "SUCCESS",
      razorpayPaymentId: "pay_123",
      razorpayOrderId: "order_123",
      createdAt: new Date("2026-12-01T00:00:00Z"),
      booking: {
        tenantUser: { id: "tenant-1", name: "<script>alert(1)</script>", email: "t@test.in", phone: "9999999999" },
        property: {
          name: "StaySphere Hub",
          address: { locality: "Patia", city: "Bhubaneswar" },
          owner: { userId: "owner-1", companyName: "StaySphere", gstNumber: null },
        },
        room: { roomNumber: "101" },
        bed: { bedNumber: "A" },
      },
      invoice: null,
    });

    // Unrelated tenant blocked
    mockAuthUser.mockReturnValue({ userId: "tenant-2", role: "CUSTOMER_TENANT" });
    const req1 = new NextRequest("http://localhost/api/invoices/pay-1");
    const res1 = await getInvoiceHtml(req1, { params: Promise.resolve({ paymentId: "pay-1" }) });
    expect(res1.status).toBe(403);

    // Owning tenant receives escaped HTML
    mockAuthUser.mockReturnValue({ userId: "tenant-1", role: "CUSTOMER_TENANT" });
    const req2 = new NextRequest("http://localhost/api/invoices/pay-1");
    const res2 = await getInvoiceHtml(req2, { params: Promise.resolve({ paymentId: "pay-1" }) });
    expect(res2.status).toBe(200);
    const html = await res2.text();
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("computes road route with polyline in solveOptimalRoute", async () => {
    const res = await solveOptimalRoute(20.354, 85.818, 20.296, 85.824, "driving", {
      skipExternalNetwork: true,
    });
    expect(res.distanceKm).toBeGreaterThan(0);
    expect(res.durationMinutes).toBeGreaterThan(0);
    expect(res.polyline.length).toBeGreaterThanOrEqual(2);
  });
});
