import { existsSync, readdirSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getStorageProvider } from "../storage/provider";

async function main() {
  const storage = getStorageProvider();
  console.log(`[purge] Active storage provider: ${storage.name}`);

  const cloudResult = await storage.purgeAllObjects("");
  console.log(
    `[purge] Purged ${cloudResult.deletedCount} object(s) from ${storage.name} storage.`,
  );

  const uploadsRoot = join(process.cwd(), "uploads");
  let localFilesRemoved = 0;
  if (existsSync(uploadsRoot)) {
    for (const entry of readdirSync(uploadsRoot)) {
      const fullPath = join(uploadsRoot, entry);
      if (entry === "metadata.json") {
        writeFileSync(fullPath, "[]\n", "utf-8");
        continue;
      }
      rmSync(fullPath, { recursive: true, force: true });
      localFilesRemoved++;
    }
  }
  mkdirSync(join(uploadsRoot, "video"), { recursive: true });
  mkdirSync(join(uploadsRoot, "audio"), { recursive: true });
  writeFileSync(join(uploadsRoot, "metadata.json"), "[]\n", "utf-8");

  console.log(
    `[purge] Cleaned local uploads directory (${localFilesRemoved} entries reset, metadata.json cleared).`,
  );
}

main().catch((err) => {
  console.error("[purge] Failed:", err);
  process.exit(1);
});
