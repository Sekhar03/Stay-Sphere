export const dynamic = "force-dynamic";
/**
 * GET /api/admin/seed?secret=SEED_SECRET
 *
 * One-time production seed — creates demo properties only if DB is empty.
 * Protected by SEED_SECRET env var. Set it in Vercel project settings.
 *
 * Usage: curl "https://your-app.vercel.app/api/admin/seed?secret=YOUR_SECRET"
 */
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db/prisma";
import bcrypt from "bcryptjs";
import { timingSafeSecretMatch } from "@/lib/auth/rbac";
import { enforceRateLimit } from "@/lib/rateLimit";

export async function GET(req: NextRequest) {
  const rateLimited = await enforceRateLimit(req, "admin:seed", 5, 60);
  if (rateLimited) return rateLimited;

  const secret = req.nextUrl.searchParams.get("secret") || req.headers.get("x-seed-secret");
  const expected = process.env.SEED_SECRET;

  if (!expected || !timingSafeSecretMatch(secret, expected)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const existing = await prisma.pGProperty.count();
  if (existing > 0) {
    return NextResponse.json({
      message: `Database already has ${existing} properties — skipped.`,
      seeded: false,
    });
  }

  try {
    // Platform settings
    await prisma.platformSettings.upsert({
      where: { id: "global" },
      update: {},
      create: {
        id: "global",
        platformFeePercent: 2.5,
        gstPercentage: 18.0,
        supportEmail: "support@staysphere.in",
        supportPhone: "+91 674 2568800",
        enableEmailAlerts: true,
      },
    });

    // Amenities
    const amenityDefs = [
      { name: "High-Speed Wi-Fi (300 Mbps)", code: "WIFI", iconName: "Wifi", category: "UTILITY" },
      { name: "Split AC", code: "AC", iconName: "AirVent", category: "COMFORT" },
      { name: "3 Meals / Day", code: "MEALS", iconName: "Utensils", category: "COMFORT" },
      { name: "24/7 Power Backup", code: "POWER_BACKUP", iconName: "Zap", category: "UTILITY" },
      { name: "CCTV & Security", code: "CCTV", iconName: "ShieldCheck", category: "SAFETY" },
      { name: "Laundry", code: "LAUNDRY", iconName: "Shirt", category: "UTILITY" },
      { name: "RO Water", code: "RO_WATER", iconName: "Droplets", category: "UTILITY" },
      { name: "Daily Housekeeping", code: "HOUSEKEEPING", iconName: "Sparkles", category: "UTILITY" },
      { name: "Study Desk", code: "STUDY_DESK", iconName: "BookOpen", category: "COMFORT" },
      { name: "Parking", code: "PARKING", iconName: "Car", category: "UTILITY" },
    ];
    const amenityMap = new Map<string, string>();
    for (const a of amenityDefs) {
      const rec = await prisma.amenity.upsert({
        where: { code: a.code },
        update: { name: a.name },
        create: a,
      });
      amenityMap.set(a.code, rec.id);
    }

    // Admin user
    const adminHash = await bcrypt.hash("AdminStaySphere2026!#", 12);
    await prisma.user.upsert({
      where: { email: "admin@staysphere.in" },
      update: {},
      create: {
        email: "admin@staysphere.in",
        phone: "+919999999999",
        name: "Super Administrator",
        passwordHash: adminHash,
        role: "SUPER_ADMIN",
        isActive: true,
        emailVerified: new Date(),
      },
    });

    // Owner
    const demoHash = await bcrypt.hash("StaySphere@2026!", 12);
    const ownerUser = await prisma.user.upsert({
      where: { email: "owner@staysphere.in" },
      update: {},
      create: {
        email: "owner@staysphere.in",
        phone: "+919861000001",
        name: "Debashis Mohanty",
        passwordHash: demoHash,
        role: "PG_OWNER",
        isActive: true,
        emailVerified: new Date(),
      },
    });
    const ownerProfile = await prisma.ownerProfile.upsert({
      where: { userId: ownerUser.id },
      update: {},
      create: {
        userId: ownerUser.id,
        companyName: "StaySphere Coliving",
        panNumber: "ABCDE1234F",
        isKycVerified: true,
      },
    });

    // Properties
    const propDefs = [
      {
        name: "StaySphere Royal Palms – Patia",
        slug: "staysphere-royal-palms-patia",
        description: "Premium co-living steps from KIIT University and Infosys. Fully furnished, 3 meals, 300 Mbps Wi-Fi.",
        propertyType: "PG",
        genderPreference: "BOYS",
        foodOption: "THREE_MEALS",
        startingRent: 8500,
        depositMonths: 2,
        city: "Bhubaneswar",
        locality: "Patia",
        area: "KIIT Square",
        addressLine1: "Plot 42, KIIT Road",
        pincode: "751024",
        lat: 20.3523, lng: 85.8198,
        amenities: ["WIFI", "AC", "MEALS", "POWER_BACKUP", "CCTV", "LAUNDRY", "RO_WATER"],
        sharingType: "DOUBLE", rent: 8500, deposit: 17000,
      },
      {
        name: "StaySphere Executive Living – Chandrasekharpur",
        slug: "staysphere-executive-living-chandrasekharpur",
        description: "Modern PG in the IT corridor. Close to Infocity. AC rooms, home-cooked meals.",
        propertyType: "PG",
        genderPreference: "BOYS",
        foodOption: "THREE_MEALS",
        startingRent: 7500,
        depositMonths: 2,
        city: "Bhubaneswar",
        locality: "Chandrasekharpur",
        area: "CRP Square",
        addressLine1: "N6-45, CRP Square",
        pincode: "751016",
        lat: 20.3074, lng: 85.8183,
        amenities: ["WIFI", "AC", "MEALS", "POWER_BACKUP", "CCTV", "STUDY_DESK"],
        sharingType: "SINGLE", rent: 10500, deposit: 21000,
      },
      {
        name: "StaySphere Orchid Heights – Nayapalli",
        slug: "staysphere-orchid-heights-nayapalli",
        description: "Comfortable girls-only PG near State Museum. Safe locality, 24/7 security.",
        propertyType: "HOSTEL",
        genderPreference: "GIRLS",
        foodOption: "THREE_MEALS",
        startingRent: 6500,
        depositMonths: 1,
        city: "Bhubaneswar",
        locality: "Nayapalli",
        area: "Unit 4",
        addressLine1: "60B, Nayapalli Colony",
        pincode: "751012",
        lat: 20.2805, lng: 85.8245,
        amenities: ["WIFI", "MEALS", "POWER_BACKUP", "CCTV", "RO_WATER", "HOUSEKEEPING"],
        sharingType: "TRIPLE", rent: 6500, deposit: 6500,
      },
      {
        name: "StaySphere Sunrise Suites – Saheed Nagar",
        slug: "staysphere-sunrise-suites-saheed-nagar",
        description: "Prime PG in Saheed Nagar near banks & malls. Attached bath, AC, 24/7 power.",
        propertyType: "PG",
        genderPreference: "COED",
        foodOption: "TWO_MEALS",
        startingRent: 9000,
        depositMonths: 2,
        city: "Bhubaneswar",
        locality: "Saheed Nagar",
        area: "Saheed Nagar",
        addressLine1: "101 Saheed Nagar",
        pincode: "751007",
        lat: 20.2995, lng: 85.8460,
        amenities: ["WIFI", "AC", "MEALS", "POWER_BACKUP", "CCTV", "PARKING"],
        sharingType: "DOUBLE", rent: 9000, deposit: 18000,
      },
      {
        name: "StaySphere Greenview – IRC Village",
        slug: "staysphere-greenview-irc-village",
        description: "Upscale girls PG in IRC Village. Walking distance to Capital Hospital.",
        propertyType: "PG",
        genderPreference: "GIRLS",
        foodOption: "THREE_MEALS",
        startingRent: 11000,
        depositMonths: 2,
        city: "Bhubaneswar",
        locality: "IRC Village",
        area: "IRC Village",
        addressLine1: "Plot 7, IRC Village",
        pincode: "751015",
        lat: 20.2928, lng: 85.8185,
        amenities: ["WIFI", "AC", "MEALS", "POWER_BACKUP", "CCTV", "LAUNDRY", "RO_WATER", "STUDY_DESK"],
        sharingType: "SINGLE", rent: 11000, deposit: 22000,
      },
    ];

    const created: string[] = [];
    for (const p of propDefs) {
      const pg = await prisma.pGProperty.create({
        data: {
          ownerId: ownerProfile.id,
          name: p.name,
          slug: p.slug,
          description: p.description,
          propertyType: p.propertyType as any,
          genderPreference: p.genderPreference as any,
          foodOption: p.foodOption as any,
          startingRent: p.startingRent,
          securityDeposit: p.deposit,
          isPublished: true,
          verificationStatus: "APPROVED",
          address: {
            create: {
              addressLine1: p.addressLine1,
              city: p.city,
              locality: p.locality,
              area: p.area,
              pincode: p.pincode,
              state: "Odisha",
              latitude: p.lat,
              longitude: p.lng,
            },
          },
        },
      });
      for (const code of p.amenities) {
        const aid = amenityMap.get(code);
        if (aid) await prisma.propertyAmenity.create({ data: { propertyId: pg.id, amenityId: aid } });
      }
      const room = await prisma.room.create({
        data: {
          propertyId: pg.id,
          roomNumber: "101",
          floorNumber: 1,
          sharingType: p.sharingType as any,
          monthlyRent: p.rent,
          securityDeposit: p.deposit,
          isActive: true,
        },
      });
      for (let i = 1; i <= 4; i++) {
        await prisma.bed.create({ data: { roomId: room.id, bedNumber: `B${i}`, status: "AVAILABLE" } });
      }
      created.push(pg.name);
    }

    return NextResponse.json({
      seeded: true,
      propertiesCreated: created.length,
      properties: created,
      adminEmail: "admin@staysphere.in",
      ownerEmail: "owner@staysphere.in",
    });
  } catch (err: any) {
    console.error("Seed error:", err);
    return NextResponse.json({ error: "Seed failed" }, { status: 500 });
  }
}
