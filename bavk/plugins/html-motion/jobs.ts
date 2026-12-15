import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { createFileResponse, fileExists, scheduleBackgroundTask } from "../../runtime-io";
import { assertProjectAccess, getRequestUserContext } from "../../auth-context";
import { getWorkerObjectStore } from "../../storage/worker-uploads";
import { layerKey, queueLayer, readLayerStatus, type LayerDispatcher } from "./worker-jobs";
import { htmlMotionRecipe, listHtmlMotionTemplates, renderHtmlMotion, type HtmlMotionRecipe } from "./renderer";

const jobRequest = z.object({ attempt: z.string().uuid(), recipe: htmlMotionRecipe });
const routeId = z.string().regex(/^[A-Za-z0-9_-]{1,120}$/);
const QUEUE_CONCURRENCY = 2;

interface StudioLayerJob {
  attempt: string;
  status: "queued" | "rendering" | "ready" | "failed";
  recipe: HtmlMotionRecipe;
  ownerId?: string;
  atlas?: Awaited<ReturnType<typeof renderHtmlMotion>>;
  error?: string;
}

export function createStudioLayerRoutes({
  root,
  render = renderHtmlMotion,
}: {
  root: string;
  render?: typeof renderHtmlMotion;
}) {
  const routes = new Hono();
  const queue: string[] = [];
  const pending = new Set<string>();
  let running = 0;

  function read(path: string): StudioLayerJob | undefined {
    return existsSync(path) ? JSON.parse(readFileSync(path, "utf-8")) : undefined;
  }

  function write(path: string, job: StudioLayerJob) {
    const temporary = path + "." + randomUUID();
    writeFileSync(temporary, JSON.stringify(job));
    renameSync(temporary, path);
  }

  function atlasPath(path: string, attempt: string) {
    return path + "." + attempt + ".png";
  }

  function pump() {
    while (running < QUEUE_CONCURRENCY && queue.length > 0) {
      const path = queue.shift()!;
      running += 1;
      void (async () => {
        const job = read(path);
        if (!job) return;
        write(path, { ...job, status: "rendering", error: undefined });
        try {
          const atlas = await render(job.recipe, atlasPath(path, job.attempt));
          write(path, { ...job, status: "ready", atlas, error: undefined });
        } catch (error) {
          const message = error instanceof Error ? error.message : "Rendering failed.";
          write(path, { ...job, status: "failed", error: message.slice(0, 500) });
        }
      })().catch((error) => console.error("[studio-layers] Could not update render job:", error))
        .finally(() => {
          running -= 1;
          pending.delete(path);
          pump();
        });
    }
  }

  function enqueue(path: string, contextLike?: unknown) {
    if (pending.has(path)) return;
    pending.add(path);
    queue.push(path);
    const runPromise = (async () => {
      pump();
    })();
    if (contextLike) {
      scheduleBackgroundTask(contextLike, runPromise);
    }
  }

  async function access(c: Context, projectId: string, layerId: string) {
    if (!routeId.safeParse(projectId).success || !routeId.safeParse(layerId).success) {
      return { response: c.json({ error: "Invalid project or layer ID." }, 400) } as const;
    }
    const ownerId = getRequestUserContext(c).userId;
    if (process.env.BAVK_INTERNAL_SECRET?.trim() && !ownerId) {
      return { response: c.json({ error: "Authentication required." }, 401) } as const;
    }
    const allowed = await assertProjectAccess({ projectId, userId: ownerId });
    if (!allowed.ok) return { response: c.json({ error: allowed.error }, 403) } as const;
    const directory = join(root, createHash("sha256").update(projectId).digest("hex"));
    const path = join(directory, layerId + ".json");
    const job = read(path);
    if (job?.ownerId && job.ownerId !== ownerId) {
      return { response: c.json({ error: "Layer not found." }, 404) } as const;
    }
    const store = getWorkerObjectStore();
    const remote = store && ownerId ? { store, key: layerKey(ownerId, projectId, layerId) } : undefined;
    return { directory, path, job, ownerId, remote } as const;
  }

  routes.get("/templates", (c) => c.json({ templates: listHtmlMotionTemplates() }));

  routes.post("/:projectId/:layerId", async (c) => {
    const { projectId, layerId } = c.req.param();
    const body = jobRequest.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: body.error.issues[0]?.message }, 400);
    const resolved = await access(c, projectId, layerId);
    if (resolved.response) return resolved.response;
    const { job, directory, path, ownerId, remote } = resolved;
    if (remote) {
      const dispatcher = (c.executionCtx.exports as { EditWorkflow: LayerDispatcher }).EditWorkflow;
      const status = await queueLayer(remote.store, dispatcher, { kind: "studio-layer", key: remote.key, ...body.data });
      return c.json(status, 202);
    }
    if (job?.attempt === body.data.attempt) {
      if (job.status === "queued" || job.status === "rendering") enqueue(path, c);
      return c.json({ attempt: job.attempt, status: job.status }, 202);
    }
    if (job && (job.status === "queued" || job.status === "rendering" || pending.has(path))) {
      enqueue(path, c);
      return c.json({ error: "This layer is already rendering." }, 409);
    }
    mkdirSync(directory, { recursive: true });
    write(path, { ...body.data, ownerId, status: "queued" });
    enqueue(path, c);
    return c.json({ attempt: body.data.attempt, status: "queued" }, 202);
  });

  routes.get("/:projectId/:layerId", async (c) => {
    const { projectId, layerId } = c.req.param();
    const resolved = await access(c, projectId, layerId);
    if (resolved.response) return resolved.response;
    if (resolved.remote) {
      const { store, key } = resolved.remote;
      const attempt = c.req.query("attempt") ?? await (await store.get(key + "/latest"))?.json<string>();
      if (!z.string().uuid().safeParse(attempt).success || !attempt) return c.notFound();
      const status = await readLayerStatus(store, key, attempt);
      c.header("Cache-Control", "no-store");
      return status ? c.json(status) : c.notFound();
    }
    const { job, path } = resolved;
    if (!job) return c.json({ error: "Layer not found." }, 404);
    if (job.status === "queued" || job.status === "rendering") enqueue(path, c);
    c.header("Cache-Control", "no-store");
    return c.json({ attempt: job.attempt, status: job.status, atlas: job.atlas, error: job.error });
  });

  routes.get("/:projectId/:layerId/assets/:attempt", async (c) => {
    const { projectId, layerId, attempt } = c.req.param();
    if (!z.string().uuid().safeParse(attempt).success) return c.notFound();
    const resolved = await access(c, projectId, layerId);
    if (resolved.response) return resolved.response;
    if (resolved.remote) {
      const { store, key } = resolved.remote;
      const object = await store.get(key + "/" + attempt + ".png");
      if (!object) return c.notFound();
      return new Response(object.body, { headers: {
        "Content-Type": "image/png", "Cache-Control": "private, max-age=86400, immutable",
      } });
    }
    if (!resolved.job) return c.notFound();
    const pngPath = atlasPath(resolved.path, attempt);
    if (!(await fileExists(pngPath))) return c.notFound();
    return createFileResponse(pngPath, {
      mimeType: "image/png",
      headers: { "Cache-Control": "private, max-age=86400, immutable" },
    });
  });

  return routes;
}
