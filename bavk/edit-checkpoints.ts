import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { getUploadRoot, isWorkersRuntime } from "./runtime-io";
import { getWorkerObjectStore } from "./storage/worker-uploads";

export type CheckpointState = Record<string, unknown>;

/** Finished work for one tool step of a chat turn, shared by every attempt at that turn. */
export interface StepCheckpoint {
  load(): Promise<CheckpointState>;
  save(values: CheckpointState): Promise<void>;
}

// Retry keeps the turn's user message, so its ID names the work to resume.
export function turnResumeKey(ownerId: string, projectId: string, userMessageId: string) {
  return JSON.stringify([ownerId, projectId, userMessageId]);
}

export function stepCheckpoint(turnKey: string, step: string): StepCheckpoint {
  const key = "_checkpoints/" + createHash("sha256").update(JSON.stringify([turnKey, step])).digest("hex") + ".json";
  let state: CheckpointState | undefined;
  return {
    async load() {
      state ??= await readState(key).catch((error) => {
        console.warn("[checkpoints] Could not read saved progress:", describe(error));
        return undefined;
      }) ?? {};
      return state;
    },
    // Saved progress only shortens a later attempt, so a failed save never fails the edit.
    async save(values) {
      state = { ...state, ...values };
      await writeState(key, JSON.stringify(state)).catch((error) =>
        console.warn("[checkpoints] Could not save progress:", describe(error)));
    },
  };
}

// A Worker's disk lasts one invocation, so it keeps checkpoints in object storage.
async function readState(key: string): Promise<CheckpointState | undefined> {
  let value: unknown;
  if (isWorkersRuntime()) {
    const object = await getWorkerObjectStore()?.get(key);
    if (!object) return undefined;
    value = await object.json();
  } else {
    try {
      value = JSON.parse(await readFile(join(getUploadRoot(), key), "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }
  return value && typeof value === "object" && !Array.isArray(value) ? value as CheckpointState : undefined;
}

async function writeState(key: string, body: string) {
  if (isWorkersRuntime()) {
    const store = getWorkerObjectStore();
    if (!store) throw new Error("Object storage is unavailable.");
    await store.put(key, body, { httpMetadata: { contentType: "application/json" } });
    return;
  }
  const path = join(getUploadRoot(), key);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, body);
}

function describe(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
