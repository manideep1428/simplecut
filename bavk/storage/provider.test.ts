import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  buildMediaStorageKeys,
  LocalStorageProvider,
} from "./provider";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Per-user Bunny / Storage scoping", () => {
  test("buildMediaStorageKeys prefixes objects with users/{userId}/projects/{projectId}/media/{mediaId}", () => {
    const keys = buildMediaStorageKeys({
      userId: "user_01ABC:dev@example.com",
      projectId: "proj_123",
      mediaId: "med_456",
      filename: "hero clip.mp4",
    });

    expect(keys.userId).toBe("user_01ABC_dev_example_com");
    expect(keys.projectPrefix).toBe("users/user_01ABC_dev_example_com/projects/proj_123");
    expect(keys.originalKey).toBe(
      "users/user_01ABC_dev_example_com/projects/proj_123/media/med_456/original/hero_clip.mp4",
    );
    expect(keys.proxy480Key).toBe(
      "users/user_01ABC_dev_example_com/projects/proj_123/media/med_456/proxy_480p.mp4",
    );
    expect(keys.audioKey).toBe(
      "users/user_01ABC_dev_example_com/projects/proj_123/media/med_456/audio_16k.mp3",
    );
  });

  test("LocalStorageProvider isolates and deletes project files per user", async () => {
    const root = join(process.cwd(), `.tmp-storage-test-${Date.now()}`);
    tempDirs.push(root);
    mkdirSync(root, { recursive: true });

    const provider = new LocalStorageProvider(root);
    const aliceKeys = buildMediaStorageKeys({
      userId: "user_alice",
      projectId: "shared_name",
      mediaId: "m1",
      filename: "clip.mp4",
    });
    const bobKeys = buildMediaStorageKeys({
      userId: "user_bob",
      projectId: "shared_name",
      mediaId: "m1",
      filename: "clip.mp4",
    });

    await provider.putBuffer({
      key: aliceKeys.originalKey,
      data: new Uint8Array([1, 2, 3]),
      contentType: "video/mp4",
    });
    await provider.putBuffer({
      key: aliceKeys.proxy480Key,
      data: new Uint8Array([4, 5]),
      contentType: "video/mp4",
    });
    await provider.putBuffer({
      key: bobKeys.originalKey,
      data: new Uint8Array([6, 7, 8]),
      contentType: "video/mp4",
    });

    expect(await provider.objectExists(aliceKeys.originalKey)).toBe(true);
    expect(await provider.objectExists(bobKeys.originalKey)).toBe(true);

    // Deleting Alice's project must leave Bob's files intact
    const removed = await provider.deleteProjectAllFiles("shared_name", "user_alice");
    expect(removed.deletedKeys.length).toBe(2);
    expect(await provider.objectExists(aliceKeys.originalKey)).toBe(false);
    expect(await provider.objectExists(aliceKeys.proxy480Key)).toBe(false);
    expect(await provider.objectExists(bobKeys.originalKey)).toBe(true);

    const purged = await provider.purgeAllObjects("");
    expect(purged.deletedCount).toBe(1);
    expect(await provider.objectExists(bobKeys.originalKey)).toBe(false);
  });
});
