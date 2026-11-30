import pkg from "@prisma/client";
const { PrismaClient } = pkg;

const db = new PrismaClient();

try {
  const total = await db.property.count();
  const approved = await db.property.count({
    where: { isPublished: true, verificationStatus: "APPROVED" },
  });
  const pending = await db.property.count({
    where: { verificationStatus: "PENDING" },
  });
  const draft = await db.property.count({
    where: { isPublished: false },
  });

  console.log("=== LOCAL DB PROPERTY STATUS ===");
  console.log("Total properties:", total);
  console.log("APPROVED + published (shown on home page):", approved);
  console.log("PENDING verification:", pending);
  console.log("Unpublished (draft):", draft);

  if (approved === 0) {
    console.log("\n⚠️  No approved properties — home page will show empty.");
    if (total > 0) {
      const samples = await db.property.findMany({
        take: 5,
        select: { id: true, name: true, verificationStatus: true, isPublished: true },
      });
      console.log("\nSample rows:", JSON.stringify(samples, null, 2));
    }
  }
} catch (err) {
  console.error("DB error:", err.message);
} finally {
  await db.$disconnect();
}
