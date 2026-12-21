import "dotenv/config";
import fs from "fs/promises";
import path from "path";
import crypto from "crypto";
import prisma from "../src/lib/db/prisma";
import {
  saveFileBuffer,
  isEc2RemoteConfigured,
  getPublicUrl,
} from "../src/lib/media/storage";

const DRY_RUN = process.argv.includes("--dry-run");

const MIME_MAP: Record<string, string> = {
  webp: "image/webp",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  heic: "image/heic",
  heif: "image/heif",
  pdf: "application/pdf",
};

function guessMime(filePath: string): string {
  const ext = filePath.split(".").pop()?.toLowerCase() || "";
  return MIME_MAP[ext] || "application/octet-stream";
}

async function readLocalFileIfExists(relativePath: string): Promise<Buffer | null> {
  const clean = relativePath.replace(/^\/+/, "");
  const candidates = [
    path.join(process.cwd(), "public", clean),
    path.join(process.cwd(), "public", "uploads", clean.replace(/^public\//, "").replace(/^uploads\//, "")),
    path.join(process.cwd(), "public", "uploads", clean),
  ];
  for (const candidate of candidates) {
    try {
      return await fs.readFile(candidate);
    } catch {
      // try next
    }
  }
  return null;
}

async function main() {
  if (!isEc2RemoteConfigured()) {
    console.error("FATAL: EC2_STORAGE_URL and EC2_STORAGE_TOKEN must be configured in .env");
    process.exit(1);
  }

  console.log(`[EC2 Migration] Mode: ${DRY_RUN ? "DRY RUN" : "LIVE"} -> ${process.env.EC2_STORAGE_URL}`);

  let migratedCount = 0;

  // 1. Migrate Media table rows (DB-inline base64 or local disk files)
  const mediaRows = await prisma.media.findMany({ where: { deletedAt: null } });
  console.log(`[EC2 Migration] Found ${mediaRows.length} Media rows.`);

  for (const row of mediaRows) {
    let parsedVariants: Record<string, any> | null = null;
    if (row.variants) {
      try {
        parsedVariants = JSON.parse(row.variants);
      } catch {
        parsedVariants = null;
      }
    }

    let updated = false;
    let newUrl = row.url;

    // 1a. Inline file base64
    if (parsedVariants?.inlineFile?.base64) {
      const buf = Buffer.from(parsedVariants.inlineFile.base64, "base64");
      const mime = parsedVariants.inlineFile.mimeType || guessMime(row.storageKey);
      console.log(`  [Media ${row.id}] Migrating inlineFile (${buf.length} bytes) -> ${row.storageKey}`);
      if (!DRY_RUN) {
        const saved = await saveFileBuffer(row.storageKey, buf, mime);
        newUrl = row.visibility === "PUBLIC" ? saved.url : `/api/media/file/${row.id}`;
        parsedVariants.inlineFile = {
          key: row.storageKey,
          mimeType: mime,
          filename: parsedVariants.inlineFile.filename,
        };
        updated = true;
      }
      migratedCount++;
    }

    // 1b. Inline raw base64
    if (parsedVariants?.inlineRaw?.base64) {
      const buf = Buffer.from(parsedVariants.inlineRaw.base64, "base64");
      const mime = parsedVariants.inlineRaw.mimeType || guessMime(row.storageKey);
      console.log(`  [Media ${row.id}] Migrating inlineRaw (${buf.length} bytes) -> ${row.storageKey}`);
      if (!DRY_RUN) {
        await saveFileBuffer(row.storageKey, buf, mime);
        delete parsedVariants.inlineRaw;
        updated = true;
      }
      migratedCount++;
    }

    // 1c. Variant entries (thumb, medium, large, preview)
    if (parsedVariants) {
      for (const [vName, vObj] of Object.entries(parsedVariants)) {
        if (vName === "inlineFile" || vName === "inlineRaw" || !vObj || typeof vObj !== "object") continue;
        const vKey = vObj.key || row.storageKey;
        if (vObj.base64) {
          const buf = Buffer.from(vObj.base64, "base64");
          const mime = vObj.mimeType || guessMime(vKey);
          console.log(`  [Media ${row.id}:${vName}] Migrating inline variant (${buf.length} bytes) -> ${vKey}`);
          if (!DRY_RUN) {
            const saved = await saveFileBuffer(vKey, buf, mime);
            parsedVariants[vName] = {
              key: saved.key,
              url: row.visibility === "PUBLIC" ? saved.url : `/api/media/file/${row.id}?variant=${encodeURIComponent(vName)}`,
              width: vObj.width,
              height: vObj.height,
              bytes: vObj.bytes || buf.length,
            };
            updated = true;
          }
          migratedCount++;
        } else if (vKey && vKey !== "pending") {
          const localBuf = await readLocalFileIfExists(vKey);
          if (localBuf) {
            console.log(`  [Media ${row.id}:${vName}] Uploading local file -> ${vKey}`);
            if (!DRY_RUN) {
              const saved = await saveFileBuffer(vKey, localBuf, guessMime(vKey));
              parsedVariants[vName].url =
                row.visibility === "PUBLIC" ? saved.url : `/api/media/file/${row.id}?variant=${encodeURIComponent(vName)}`;
              updated = true;
            }
            migratedCount++;
          }
        }
      }
    }

    // 1d. Primary storageKey on local disk
    if (row.storageKey && row.storageKey !== "pending" && !updated) {
      const localBuf = await readLocalFileIfExists(row.storageKey);
      if (localBuf) {
        console.log(`  [Media ${row.id}] Uploading local storageKey (${localBuf.length} bytes) -> ${row.storageKey}`);
        if (!DRY_RUN) {
          const saved = await saveFileBuffer(row.storageKey, localBuf, guessMime(row.storageKey));
          newUrl = row.visibility === "PUBLIC" ? saved.url : `/api/media/file/${row.id}`;
          updated = true;
        }
        migratedCount++;
      }
    }

    if (updated && !DRY_RUN) {
      const primaryVariantUrl =
        parsedVariants?.medium?.url ||
        parsedVariants?.large?.url ||
        parsedVariants?.preview?.url ||
        parsedVariants?.thumb?.url;

      await prisma.media.update({
        where: { id: row.id },
        data: {
          url: primaryVariantUrl || newUrl,
          variants: parsedVariants ? JSON.stringify(parsedVariants) : row.variants,
        },
      });
    }
  }

  // 2. Migrate PropertyMedia (local URLs OR external http(s) URLs not yet on EC2)
  const propMedia = await prisma.propertyMedia.findMany();
  console.log(`[EC2 Migration] Found ${propMedia.length} PropertyMedia rows.`);
  for (const pm of propMedia) {
    console.log(`  [PM ${pm.id}] url=${pm.url}`);
    if (pm.url.startsWith("/api/media/")) continue;
    let buf: Buffer | null = null;
    let ext = pm.url.split("?")[0].split(".").pop()?.toLowerCase() || "webp";
    if (!["webp", "jpg", "jpeg", "png", "heic", "heif"].includes(ext)) ext = "jpg";

    if (pm.url.startsWith("/uploads/") || pm.url.startsWith("/images/")) {
      buf = await readLocalFileIfExists(pm.url);
    } else if (pm.url.startsWith("http://") || pm.url.startsWith("https://")) {
      if (!DRY_RUN) {
        const res = await fetch(pm.url, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
        if (res?.ok) {
          const ct = res.headers.get("content-type") || "";
          if (ct.includes("webp")) ext = "webp";
          else if (ct.includes("png")) ext = "png";
          else if (ct.includes("jpeg") || ct.includes("jpg")) ext = "jpg";
          buf = Buffer.from(await res.arrayBuffer());
        }
      } else {
        console.log(`    -> Would download external image and save to EC2 + Media table`);
        migratedCount++;
        continue;
      }
    }

    if (buf) {
      const hash = crypto.createHash("sha256").update(buf).digest("hex");
      const mediaId = `med_pm_${pm.id.slice(-12)}`;
      const key = `public/properties/${pm.propertyId}/${mediaId}-${hash.slice(0, 8)}.${ext}`;
      console.log(`    -> Saving (${buf.length} bytes) to EC2 key: ${key}`);
      if (!DRY_RUN) {
        const saved = await saveFileBuffer(key, buf, guessMime(key));
        await prisma.media.upsert({
          where: { id: mediaId },
          update: { storageKey: key, url: saved.url, sha256: hash, bytes: buf.length, status: "READY" },
          create: {
            id: mediaId,
            ownerUserId: "system",
            propertyId: pm.propertyId,
            purpose: "PROPERTY_PHOTO",
            visibility: "PUBLIC",
            status: "READY",
            storageKey: key,
            url: saved.url,
            sha256: hash,
            bytes: buf.length,
          },
        });
        await prisma.propertyMedia.update({
          where: { id: pm.id },
          data: { url: saved.url },
        });
      }
      migratedCount++;
    }
  }

  // 3. Migrate VirtualTour
  const tours = await prisma.virtualTour.findMany();
  console.log(`[EC2 Migration] Found ${tours.length} VirtualTour rows.`);
  for (const vt of tours) {
    console.log(`  [VT ${vt.id}] assetUrl=${vt.assetUrl}`);
    if (vt.assetUrl.startsWith("/api/media/")) continue;
    let buf: Buffer | null = null;
    let ext = vt.assetUrl.split("?")[0].split(".").pop()?.toLowerCase() || "jpg";
    if (!["webp", "jpg", "jpeg", "png", "heic", "heif"].includes(ext)) ext = "jpg";

    if (vt.assetUrl.startsWith("/uploads/") || vt.assetUrl.startsWith("/images/")) {
      buf = await readLocalFileIfExists(vt.assetUrl);
    } else if (vt.assetUrl.startsWith("http://") || vt.assetUrl.startsWith("https://")) {
      if (!DRY_RUN) {
        const res = await fetch(vt.assetUrl, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
        if (res?.ok) {
          const ct = res.headers.get("content-type") || "";
          if (ct.includes("webp")) ext = "webp";
          else if (ct.includes("png")) ext = "png";
          else if (ct.includes("jpeg") || ct.includes("jpg")) ext = "jpg";
          buf = Buffer.from(await res.arrayBuffer());
        }
      } else {
        console.log(`    -> Would download external panorama and save to EC2 + Media table`);
        migratedCount++;
        continue;
      }
    }

    if (buf) {
      const hash = crypto.createHash("sha256").update(buf).digest("hex");
      const mediaId = `med_vt_${vt.id.slice(-12)}`;
      const key = `public/properties/${vt.propertyId}/tour-${mediaId}-${hash.slice(0, 8)}.${ext}`;
      console.log(`    -> Saving (${buf.length} bytes) to EC2 key: ${key}`);
      if (!DRY_RUN) {
        const saved = await saveFileBuffer(key, buf, guessMime(key));
        await prisma.media.upsert({
          where: { id: mediaId },
          update: { storageKey: key, url: saved.url, sha256: hash, bytes: buf.length, status: "READY" },
          create: {
            id: mediaId,
            ownerUserId: "system",
            propertyId: vt.propertyId,
            purpose: "PANORAMA",
            visibility: "PUBLIC",
            status: "READY",
            storageKey: key,
            url: saved.url,
            sha256: hash,
            bytes: buf.length,
          },
        });
        await prisma.virtualTour.update({
          where: { id: vt.id },
          data: { assetUrl: saved.url },
        });
      }
      migratedCount++;
    }
  }

  // 4. Migrate local static hero image & any orphaned local uploads in public/uploads
  const heroPath = path.join(process.cwd(), "public", "images", "hero-poster.jpg");
  try {
    const heroBuf = await fs.readFile(heroPath);
    const heroKey = "public/assets/hero-poster.jpg";
    console.log(`  [Static Asset] public/images/hero-poster.jpg (${heroBuf.length} bytes) -> ${heroKey}`);
    if (!DRY_RUN) {
      await saveFileBuffer(heroKey, heroBuf, "image/jpeg");
    }
    migratedCount++;
  } catch {
    // ignore if absent
  }

  // 5. Migrate any remaining files in public/uploads/ not already tracked
  const uploadsDir = path.join(process.cwd(), "public", "uploads");
  async function walkUploads(dir: string) {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walkUploads(full);
      } else if (entry.isFile()) {
        const rel = path.relative(uploadsDir, full).replace(/\\/g, "/");
        const buf = await fs.readFile(full);
        const targetKey = rel.startsWith("uploads/") || rel.startsWith("private/") ? rel : `public/${rel}`;
        console.log(`  [Local Upload] public/uploads/${rel} (${buf.length} bytes) -> ${targetKey}`);
        if (!DRY_RUN) {
          await saveFileBuffer(targetKey, buf, guessMime(targetKey));
        }
        migratedCount++;
      }
    }
  }
  await walkUploads(uploadsDir);

  // 6. Summary of Owner/Tenant/User document URLs
  const owners = await prisma.ownerProfile.findMany({ where: { kycDocUrl: { not: null } }, select: { id: true, userId: true, kycDocUrl: true } });
  const tenants = await prisma.tenantProfile.findMany({ where: { OR: [{ idProofDocumentUrl: { not: null } }, { photoUrl: { not: null } }] }, select: { id: true, userId: true, idProofDocumentUrl: true, photoUrl: true } });
  const users = await prisma.user.findMany({ where: { avatarUrl: { not: null } }, select: { id: true, avatarUrl: true } });

  console.log(`[EC2 Migration] Owner KYC docs: ${owners.length}, Tenant docs: ${tenants.length}, User avatars: ${users.length}`);
  if (tenants.length > 0) console.log("  Tenant docs:", tenants);
  if (owners.length > 0) console.log("  Owner docs:", owners);
  console.log(`[EC2 Migration] Total items ${DRY_RUN ? "to migrate" : "migrated"}: ${migratedCount}`);

  await prisma.$disconnect();
}

main().catch((err) => {
  console.error("[EC2 Migration] Failed:", err);
  process.exit(1);
});
