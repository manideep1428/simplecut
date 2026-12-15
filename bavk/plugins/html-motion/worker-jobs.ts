import { createHash, randomUUID } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getWorkerObjectStore, type WorkerObjectStore } from "../../storage/worker-uploads";
import { renderHtmlMotion, type HtmlMotionRecipe } from "./renderer";

export type LayerClaim = {
  kind: "studio-layer";
  key: string;
  attempt: string;
  recipe: HtmlMotionRecipe;
};

export type LayerDispatcher = {
  createBatch(instances: { id: string; params: LayerClaim }[]): Promise<unknown>;
};

type Status = {
  attempt: string;
  status: "rendering" | "ready" | "failed";
  atlas?: Awaited<ReturnType<typeof renderHtmlMotion>>;
  error?: string;
};

// Derive the namespace only after the caller has verified project ownership.
export function layerKey(owner: string, project: string, layer: string) {
  return "_studio/" + createHash("sha256").update(JSON.stringify([owner, project, layer])).digest("hex");
}

export async function readLayerStatus(store: WorkerObjectStore, key: string, attempt: string) {
  const object = await store.get(key + "/" + attempt + ".json");
  return object?.json<Status>();
}

export async function queueLayer(store: WorkerObjectStore, dispatcher: LayerDispatcher, claim: LayerClaim) {
  const { key, attempt } = claim;
  const existing = await readLayerStatus(store, key, attempt);
  if (existing) return existing;
  const id = "layer-" + createHash("sha256").update(key + "/" + attempt).digest("hex");
  // A lost POST response can be retried with the same workflow ID.
  await dispatcher.createBatch([{ id, params: claim }]);
  await store.put(key + "/latest", JSON.stringify(attempt));
  return { attempt, status: "queued" };
}

export async function renderLayerAttempt(claim: LayerClaim, render = renderHtmlMotion) {
  const store = getWorkerObjectStore();
  if (!store) throw new Error("Studio layer storage is unavailable.");
  const { key, attempt, recipe } = claim;
  const existing = await readLayerStatus(store, key, attempt);
  if (existing?.status === "ready" || existing?.status === "failed") return;
  const base = key + "/" + attempt;
  const write = async (status: Status) => {
    await store.put(base + ".json", JSON.stringify(status), { httpMetadata: { contentType: "application/json" } });
  };
  await write({ attempt, status: "rendering" });
  const destination = join(tmpdir(), "studio-" + randomUUID() + ".png");
  try {
    let atlas;
    let bytes;
    try {
      atlas = await render(recipe, destination);
      bytes = await readFile(destination);
      if (!bytes.length) throw new Error("The animation renderer returned an empty file.");
    } catch {
      await write({ attempt, status: "failed", error: "Animation rendering failed. Retry this layer." });
      return;
    }
    // Let the workflow retry transient object-store failures.
    await store.put(base + ".png", bytes, { httpMetadata: { contentType: "image/png" } });
    await write({ attempt, status: "ready", atlas });
  } finally {
    await rm(destination, { force: true });
  }
}
