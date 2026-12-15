import { expect, test, spyOn } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStudioLayerRoutes } from "./jobs";
import * as convex from "../../convex-client";
import { ATLAS } from "./renderer";
import { withWorkerBindings } from "../../runtime-io";
import { renderLayerAttempt, type LayerClaim } from "./worker-jobs";

test("a Worker reload reads the authorized animation from object storage and a replay never renders twice", async () => {
  const objects = new Map<string, Uint8Array>();
  const store = {
    async put(key: string, data: string | Uint8Array) {
      objects.set(key, typeof data === "string" ? new TextEncoder().encode(data) : data);
      return {};
    },
    async get(key: string) {
      const bytes = objects.get(key);
      if (!bytes) return null;
      return { body: new Response(bytes).body, json: () => new Response(bytes).json() };
    },
  };
  const root = mkdtempSync(join(tmpdir(), "studio-worker-"));
  const owner = spyOn(convex, "convexGetProjectOwner").mockResolvedValue("studio-owner");
  const old = process.env.BAVK_INTERNAL_SECRET;
  process.env.BAVK_INTERNAL_SECRET = "studio-worker-test";
  const headers = { "x-bavk-internal-secret": "studio-worker-test", "x-workos-user-id": "studio-owner", "content-type": "application/json" };
  const attempt = randomUUID();
  const scheduled = new Map<string, LayerClaim>();
  const ctx = { exports: { EditWorkflow: {
    async createBatch(entries: { id: string; params: LayerClaim }[]) {
      for (const { id, params } of entries) scheduled.set(id, params);
    },
  } } };
  const worker = <T>(run: () => T) => withWorkerBindings({ MEDIA_BUCKET: store }, run);
  const send = () => worker(() => createStudioLayerRoutes({ root }).fetch(new Request("http://local/project/layer", {
    method: "POST", headers, body: JSON.stringify({ attempt, recipe: { template: "paris", duration: 1 } }),
  }), {}, ctx as never));
  try {
    expect((await send()).status).toBe(202);
    expect((await send()).status).toBe(202);
    expect(scheduled.size).toBe(1);
    const claim = [...scheduled.values()][0]!;
    let renders = 0;
    const render = async (_: unknown, path: string) => {
      renders++;
      await Bun.write(path, Uint8Array.of(8, 7, 6));
      return { ...ATLAS, frames: 12 };
    };
    await worker(() => renderLayerAttempt(claim, render));
    await worker(() => renderLayerAttempt(claim, render));
    expect(renders).toBe(1);
    const read = (path: string) => worker(() => createStudioLayerRoutes({ root }).request(path, { headers }));
    expect(await (await read("/project/layer?attempt=" + attempt)).json()).toMatchObject({ attempt, status: "ready" });
    const asset = await read("/project/layer/assets/" + attempt);
    expect(new Uint8Array(await asset.arrayBuffer())).toEqual(Uint8Array.of(8, 7, 6));
    expect((await read("/other/layer/assets/" + attempt)).status).toBe(404);
    for (const missing of [true, false]) {
      const broken = { ...claim, attempt: randomUUID() };
      await worker(() => renderLayerAttempt(broken, async (_, destination) => {
        if (!missing) await Bun.write(destination, new Uint8Array());
        return { ...ATLAS, frames: 12 };
      }));
      expect(await (await read("/project/layer?attempt=" + broken.attempt)).json()).toMatchObject({
        attempt: broken.attempt, status: "failed",
      });
    }
    owner.mockResolvedValue("different-owner");
    expect((await read("/project/layer/assets/" + attempt)).status).toBe(403);
  } finally {
    owner.mockRestore();
    if (old === undefined) delete process.env.BAVK_INTERNAL_SECRET;
    else process.env.BAVK_INTERNAL_SECRET = old;
    rmSync(root, { recursive: true, force: true });
  }
});

test("Studio layer render is idempotent, survives a reload, and supports a layer-only retry", async () => {
  const root = mkdtempSync(join(tmpdir(), "studio-layer-jobs-"));
  const oldSecret = process.env.BAVK_INTERNAL_SECRET;
  process.env.BAVK_INTERNAL_SECRET = "studio-test-proxy";
  const headers = { "x-bavk-internal-secret": "studio-test-proxy", "x-workos-user-id": "studio-user" };
  const owner = spyOn(convex, "convexGetProjectOwner").mockResolvedValue("studio-user");
  let calls = 0;
  const render = async (_recipe: unknown, destination: string) => {
    calls += 1;
    if (calls === 1) throw new Error("Temporary worker failure");
    await Bun.write(destination, Uint8Array.of(9, 8, 7));
    return { ...ATLAS, frames: 12 };
  };
  const request = (attempt: string) => new Request("http://localhost/project/layer", {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ attempt, recipe: { template: "paris", duration: 1 } }),
  });
  try {
    const routes = createStudioLayerRoutes({ root, render });
    const first = randomUUID();
    expect((await routes.fetch(request(first))).status).toBe(202);
    const failed = await routes.request("/project/layer", { headers });
    expect(await failed.json()).toMatchObject({ attempt: first, status: "failed" });
    expect((await routes.fetch(request(first))).status).toBe(202);
    expect(calls).toBe(1);

    const second = randomUUID();
    expect((await routes.fetch(request(second))).status).toBe(202);
    for (let attempt = 0; attempt < 20; attempt++) {
      const status = await routes.request("/project/layer", { headers });
      if ((await status.json() as { status: string }).status === "ready") break;
      await Bun.sleep(10);
    }
    const restarted = createStudioLayerRoutes({ root, render });
    const ready = await restarted.request("/project/layer", { headers });
    expect(await ready.json()).toMatchObject({ attempt: second, status: "ready", atlas: { frames: 12 } });
    const asset = await restarted.request("/project/layer/assets/" + second, { headers });
    expect(new Uint8Array(await asset.arrayBuffer())).toEqual(Uint8Array.of(9, 8, 7));
    expect((await restarted.request("/another-project/layer", { headers })).status).toBe(404);
    expect(calls).toBe(2);
  } finally {
    owner.mockRestore();
    if (oldSecret === undefined) delete process.env.BAVK_INTERNAL_SECRET;
    else process.env.BAVK_INTERNAL_SECRET = oldSecret;
    rmSync(root, { recursive: true, force: true });
  }
});
