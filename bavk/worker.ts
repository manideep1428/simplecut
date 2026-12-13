/**
 * Cloudflare Workers entrypoint for `bavk` (Hono Media & AI Backend).
 */
import { app } from "./index";
import { withWorkerBindings } from "./runtime-io";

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
    try {
      return await withWorkerBindings(env, () => app.fetch(request, env, ctx as never));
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
