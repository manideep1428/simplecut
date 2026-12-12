/**
 * Cloudflare Workers entrypoint for `bavk` (Hono Media & AI Backend).
 */
import { app } from "./index";
import { syncWorkerEnvToProcess } from "./runtime-io";

type ExecutionContextLike = {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException?: () => void;
};

export default {
  async fetch(
    request: Request,
    env: Record<string, unknown>,
    ctx: ExecutionContextLike
  ): Promise<Response> {
    syncWorkerEnvToProcess(env);
    try {
      return await app.fetch(request, env as Record<string, unknown>, ctx as never);
    } catch (err) {
      console.error(
        JSON.stringify({
          level: "error",
          event: "worker_fetch_unhandled",
          path: new URL(request.url).pathname,
          method: request.method,
          error: err instanceof Error ? err.message : String(err),
        })
      );
      return Response.json(
        { error: "Internal backend error." },
        { status: 500 }
      );
    }
  },
};
