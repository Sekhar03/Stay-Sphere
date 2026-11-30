// check-db-props.cjs - corrected model name
const { PrismaClient } = require("@prisma/client");
const db = new PrismaClient();

async function main() {
  const total = await db.pGProperty.count();
  const approved = await db.pGProperty.count({
    where: { isPublished: true, verificationStatus: "APPROVED" },
  });
  const pending = await db.pGProperty.count({ where: { verificationStatus: "PENDING" } });
  const notPublished = await db.pGProperty.count({ where: { isPublished: false } });

  console.log("=== Neon DB PROPERTY STATUS ===");
  console.log("Total pGProperty rows:", total);
  console.log("APPROVED + published (shown on home):", approved);
  console.log("PENDING verification:", pending);
  console.log("Not published (isPublished=false):", notPublished);

  if (approved === 0 && total > 0) {
    const samples = await db.pGProperty.findMany({
      take: 5,
      select: { id: true, name: true, verificationStatus: true, isPublished: true },
    });
    console.log("\nSample rows:", JSON.stringify(samples, null, 2));
  }

  if (total === 0) {
    console.log("\n⚠️  Database is completely empty — needs seeding!");
  }
}

main().catch(console.error).finally(async () => { await db["$disconnect"](); });
