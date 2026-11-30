/**
 * prisma/seed-prod.ts
 * Production-safe seed — only runs if the database is empty.
 * Does NOT wipe existing data.
 *
 * Usage (run locally targeting Vercel/prod DATABASE_URL):
 *   DATABASE_URL="postgresql://..." DIRECT_URL="postgresql://..." npx tsx prisma/seed-prod.ts
 *
 * Or add to package.json scripts:
 *   "prisma:seed:prod": "tsx prisma/seed-prod.ts"
 */

import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

async function main() {
  const existingCount = await prisma.pGProperty.count();
  if (existingCount > 0) {
    console.log(
      `✅ Database already has ${existingCount} properties — skipping seed.`
    );
    return;
  }

  console.log("🌱 Empty database detected — running production seed...");

  // ── Platform Settings ──────────────────────────────────────────────────
  await prisma.platformSettings.upsert({
    where: { id: "global" },
    update: { supportEmail: "support@staysphere.in" },
    create: {
      id: "global",
      platformFeePercent: 2.5,
      gstPercentage: 18.0,
      supportEmail: "support@staysphere.in",
      supportPhone: "+91 674 2568800",
      enableEmailAlerts: true,
    },
  });

  // ── Amenities ──────────────────────────────────────────────────────────
  const amenityDefs = [
    { name: "High-Speed Wi-Fi (300 Mbps)", code: "WIFI", iconName: "Wifi", category: "UTILITY" },
    { name: "Split AC", code: "AC", iconName: "AirVent", category: "COMFORT" },
    { name: "3 Meals / Day (Veg)", code: "MEALS", iconName: "Utensils", category: "COMFORT" },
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
      update: { name: a.name, iconName: a.iconName },
      create: a,
    });
    amenityMap.set(a.code, rec.id);
  }

  // ── Shared password ────────────────────────────────────────────────────
  const demoHash = await bcrypt.hash("StaySphere@2026!", 12);
  const adminHash = await bcrypt.hash("AdminStaySphere2026!#", 12);

  // ── Super Admin ────────────────────────────────────────────────────────
  const adminUser = await prisma.user.upsert({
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

  // ── Owner ──────────────────────────────────────────────────────────────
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

  // ── 5 Demo Properties ──────────────────────────────────────────────────
  const properties = [
    {
      name: "StaySphere Royal Palms – Patia (KIIT & Infocity Hub)",
      slug: "staysphere-royal-palms-patia",
      description: "Premium co-living steps from KIIT University and Infosys. Fully furnished, 3 meals, 300 Mbps Wi-Fi.",
      propertyType: "CO_LIVING",
      genderPreference: "BOYS",
      foodOption: "VEG_NONVEG",
      startingRent: 8500,
      depositMonths: 2,
      city: "Bhubaneswar",
      locality: "Patia",
      area: "KIIT Square",
      addressLine1: "Plot 42, KIIT Road",
      pincode: "751024",
      latitude: 20.3523,
      longitude: 85.8198,
      amenityCodes: ["WIFI", "AC", "MEALS", "POWER_BACKUP", "CCTV", "LAUNDRY", "RO_WATER", "HOUSEKEEPING"],
      sharingType: "DOUBLE",
      rent: 8500,
      deposit: 17000,
    },
    {
      name: "StaySphere Executive Living – Chandrasekharpur",
      slug: "staysphere-executive-living-chandrasekharpur",
      description: "Modern PG in the IT corridor. Close to Infocity & Cyberpark. AC rooms, home-cooked meals.",
      propertyType: "PG",
      genderPreference: "BOYS",
      foodOption: "VEG",
      startingRent: 7500,
      depositMonths: 2,
      city: "Bhubaneswar",
      locality: "Chandrasekharpur",
      area: "CRP Square",
      addressLine1: "N6-45, CRP Square",
      pincode: "751016",
      latitude: 20.3074,
      longitude: 85.8183,
      amenityCodes: ["WIFI", "AC", "MEALS", "POWER_BACKUP", "CCTV", "STUDY_DESK"],
      sharingType: "SINGLE",
      rent: 10500,
      deposit: 21000,
    },
    {
      name: "StaySphere Orchid Heights – Nayapalli",
      slug: "staysphere-orchid-heights-nayapalli",
      description: "Comfortable girls-only PG near State Museum & Unit-4. Safe locality, 24/7 security.",
      propertyType: "HOSTEL",
      genderPreference: "GIRLS",
      foodOption: "VEG",
      startingRent: 6500,
      depositMonths: 1,
      city: "Bhubaneswar",
      locality: "Nayapalli",
      area: "Unit 4",
      addressLine1: "60B, Nayapalli Colony",
      pincode: "751012",
      latitude: 20.2805,
      longitude: 85.8245,
      amenityCodes: ["WIFI", "MEALS", "POWER_BACKUP", "CCTV", "RO_WATER", "HOUSEKEEPING"],
      sharingType: "TRIPLE",
      rent: 6500,
      deposit: 6500,
    },
    {
      name: "StaySphere Sunrise Suites – Saheed Nagar",
      slug: "staysphere-sunrise-suites-saheed-nagar",
      description: "Prime location PG in Saheed Nagar near banks & malls. Attached bath, AC, 24/7 power.",
      propertyType: "PG",
      genderPreference: "UNISEX",
      foodOption: "BOTH",
      startingRent: 9000,
      depositMonths: 2,
      city: "Bhubaneswar",
      locality: "Saheed Nagar",
      area: "Saheed Nagar",
      addressLine1: "101 Saheed Nagar, Near Axis Bank",
      pincode: "751007",
      latitude: 20.2995,
      longitude: 85.8460,
      amenityCodes: ["WIFI", "AC", "MEALS", "POWER_BACKUP", "CCTV", "PARKING"],
      sharingType: "DOUBLE",
      rent: 9000,
      deposit: 18000,
    },
    {
      name: "StaySphere Greenview – IRC Village",
      slug: "staysphere-greenview-irc-village",
      description: "Quiet upscale PG in IRC Village. Walking distance to Capital Hospital & secretariat.",
      propertyType: "CO_LIVING",
      genderPreference: "GIRLS",
      foodOption: "VEG",
      startingRent: 11000,
      depositMonths: 2,
      city: "Bhubaneswar",
      locality: "IRC Village",
      area: "IRC Village",
      addressLine1: "Plot 7, IRC Village",
      pincode: "751015",
      latitude: 20.2928,
      longitude: 85.8185,
      amenityCodes: ["WIFI", "AC", "MEALS", "POWER_BACKUP", "CCTV", "LAUNDRY", "RO_WATER", "STUDY_DESK"],
      sharingType: "SINGLE",
      rent: 11000,
      deposit: 22000,
    },
  ];

  for (const prop of properties) {
    const pg = await prisma.pGProperty.create({
      data: {
        ownerId: ownerProfile.id,
        name: prop.name,
        slug: prop.slug,
        description: prop.description,
        propertyType: prop.propertyType as any,
        genderPreference: prop.genderPreference as any,
        foodOption: prop.foodOption as any,
        startingRent: prop.startingRent,
        depositMonths: prop.depositMonths,
        isPublished: true,
        verificationStatus: "APPROVED",
        address: {
          create: {
            addressLine1: prop.addressLine1,
            city: prop.city,
            locality: prop.locality,
            area: prop.area,
            pincode: prop.pincode,
            state: "Odisha",
            country: "India",
            latitude: prop.latitude,
            longitude: prop.longitude,
          },
        },
      },
    });

    // Add amenities
    for (const code of prop.amenityCodes) {
      const amenityId = amenityMap.get(code);
      if (amenityId) {
        await prisma.propertyAmenity.create({
          data: { propertyId: pg.id, amenityId },
        });
      }
    }

    // Add a default room + 4 beds
    const room = await prisma.room.create({
      data: {
        propertyId: pg.id,
        roomNumber: "101",
        floorNumber: 1,
        sharingType: prop.sharingType as any,
        monthlyRent: prop.rent,
        depositAmount: prop.deposit,
        isActive: true,
      },
    });

    for (let i = 1; i <= 4; i++) {
      await prisma.bed.create({
        data: {
          roomId: room.id,
          bedLabel: `Bed ${i}`,
          status: "AVAILABLE",
        },
      });
    }

    console.log(`  ✅ ${pg.name}`);
  }

  console.log(`\n🎉 Production seed complete — ${properties.length} properties created!`);
  console.log("   Admin login : admin@staysphere.in / AdminStaySphere2026!#");
  console.log("   Owner login : owner@staysphere.in / StaySphere@2026!");
}

main()
  .catch((e) => {
    console.error("❌ Seed error:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
