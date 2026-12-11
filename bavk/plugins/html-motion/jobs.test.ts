import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStudioLayerRoutes } from "./jobs";
import { ATLAS } from "./renderer";

test("Studio layer render is idempotent, survives a reload, and supports a layer-only retry", async () => {
  const root = mkdtempSync(join(tmpdir(), "studio-layer-jobs-"));
  let calls = 0;
  const render = async (_recipe: unknown, destination: string) => {
    calls += 1;
    if (calls === 1) throw new Error("Temporary worker failure");
    await Bun.write(destination, Uint8Array.of(9, 8, 7));
    return { ...ATLAS, frames: 12 };
  };
  const request = (attempt: string) => new Request("http://localhost/project/layer", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ attempt, recipe: { template: "paris", duration: 1 } }),
  });
  try {
    const routes = createStudioLayerRoutes({ root, render });
    const first = randomUUID();
    expect((await routes.fetch(request(first))).status).toBe(202);
    const failed = await routes.request("/project/layer");
    expect(await failed.json()).toMatchObject({ attempt: first, status: "failed" });
    expect((await routes.fetch(request(first))).status).toBe(202);
    expect(calls).toBe(1);

    const second = randomUUID();
    expect((await routes.fetch(request(second))).status).toBe(202);
    for (let attempt = 0; attempt < 20; attempt++) {
      const status = await routes.request("/project/layer");
      if ((await status.json() as { status: string }).status === "ready") break;
      await Bun.sleep(10);
    }
    const restarted = createStudioLayerRoutes({ root, render });
    const ready = await restarted.request("/project/layer");
    expect(await ready.json()).toMatchObject({ attempt: second, status: "ready", atlas: { frames: 12 } });
    const asset = await restarted.request("/project/layer/assets/" + second);
    expect(new Uint8Array(await asset.arrayBuffer())).toEqual(Uint8Array.of(9, 8, 7));
    expect((await restarted.request("/another-project/layer")).status).toBe(404);
    expect(calls).toBe(2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
