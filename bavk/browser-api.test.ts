import { expect, test, spyOn } from "bun:test";
import { ConvexHttpClient } from "convex/browser";
import * as convex from "./convex-client";
import { app } from "./index";

// Public API contract formerly exposed by the 43 Next.js proxy handlers.
// Catch-all routes use the concrete paths registered by Hono.
const browserRoutes = {
  "/api/audio/openverse/search": "GET",
  "/api/audio/openverse/stream": "GET",
  "/api/audio/openverse/waveform/:id": "GET",
  "/api/captions/ai-actions": "POST",
  "/api/captions/ass": "POST",
  "/api/captions/transcribe": "POST",
  "/api/convex/projects": "GET POST",
  "/api/convex/projects/:projectId": "GET DELETE",
  "/api/convex/media": "GET POST",
  "/api/convex/jobs": "GET",
  "/api/studio/layers/templates": "GET",
  "/api/studio/layers/:projectId/:layerId/assets/:attempt": "GET",
  "/api/download/:type/:filename": "GET",
  "/api/effects/ai-actions": "POST",
  "/api/effects/plan": "POST",
  "/api/effects/registry": "GET",
  "/api/gemini/caption": "POST",
  "/api/gemini/chat": "POST",
  "/api/gemini/edit-jobs/:jobId": "GET",
  "/api/gemini/edit-jobs/:jobId/stop": "POST",
  "/api/gemini/edit-jobs/latest": "GET",
  "/api/gemini/edit-jobs/project/:projectId": "GET",
  "/api/gemini/edit-jobs/start": "POST",
  "/api/gemini/edit": "POST",
  "/api/gemini/files/content": "GET",
  "/api/gemini/files": "POST GET DELETE",
  "/api/gemini/transform": "POST",
  "/api/gemini/workflow": "POST GET",
  "/api/health": "GET",
  "/api/media/cdn/*": "GET",
  "/api/media/jobs/:jobId": "GET",
  "/api/media/process": "POST",
  "/api/media/project/:projectId": "DELETE",
  "/api/media/proxy-720p": "POST",
  "/api/media/upload-chunk": "PUT",
  "/api/media/upload-complete": "POST",
  "/api/media/upload-init": "POST",
  "/api/media/upload-register": "POST",
  "/api/onboarding/analyze-style": "POST",
  "/api/onboarding/jobs/:jobId": "GET",
  "/api/onboarding/jobs/latest": "GET",
  "/api/onboarding/jobs/start": "POST",
  "/api/onboarding/upload-chunk": "PUT",
  "/api/onboarding/upload-complete": "POST",
  "/api/onboarding/upload-init": "POST",
  "/api/stream/:type/:filename": "GET",
  "/api/studio/layers/:projectId/:layerId": "GET POST",
  "/api/upload": "POST",
};

test("Hono implements all previous browser API paths and methods", () => {
  const registered = app.routes.map(({ method, path }) => method + " " + path);
  for (const [path, methods] of Object.entries(browserRoutes)) {
    for (const method of methods.split(" ")) expect(registered).toContain(method + " " + path);
  }
});

test("private browser routes reject requests that only assert an identity", async () => {
  for (const [path, methods] of Object.entries(browserRoutes)) {
    if (path.startsWith("/api/audio/openverse/") || path === "/api/health" || path === "/api/effects/registry") continue;
    const url = path.replace(/:\w+|\*/g, "example");
    for (const method of methods.split(" ")) {
      const res = await app.request(url, { method, headers: { "X-WorkOS-User-Id": "unverified" } });
      expect(res.status).toBe(401);
    }
  }
});

test("direct browser requests validate WorkOS bearer tokens with Convex", async () => {
  const client = new ConvexHttpClient("https://example.convex.cloud");
  const query = spyOn(client, "query").mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ authId: "viewer", email: "viewer@example.com" });
  const scoped = spyOn(convex, "getBavkConvexClientForUser").mockReturnValue(client);
  try {
    const read = (token: string) => app.request("/api/gemini/workflow", {
      headers: { Authorization: "Bearer " + token },
    });
    expect((await read("invalid")).status).toBe(401);
    const response = await read("verified");
    expect(response.status).toBe(200);
    expect(scoped).toHaveBeenCalledWith("verified");
    expect(query).toHaveBeenCalledTimes(2);
    expect(await response.json()).toMatchObject({ success: true });
  } finally {
    scoped.mockRestore();
    query.mockRestore();
  }
});

test("CORS allows authenticated uploads from SimpleCut, without trusting internal identity headers", async () => {
  const original = process.env.FRONTEND_URL;
  process.env.FRONTEND_URL = "https://editor.example.com";
  try {
    const preflight = (origin: string) => app.request("/api/media/upload-chunk", {
      method: "OPTIONS",
      headers: { Origin: origin, "Access-Control-Request-Method": "PUT",
        "Access-Control-Request-Headers": "authorization,x-upload-id,x-chunk-index" },
    });
    const allowed = await preflight(process.env.FRONTEND_URL);
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get("access-control-allow-origin")).toBe(process.env.FRONTEND_URL);
    const names = allowed.headers.get("access-control-allow-headers")?.toLowerCase();
    expect(names).toContain("authorization");
    expect(names).toContain("x-chunk-index");
    expect(names).not.toContain("internal-secret");
    expect(names).not.toContain("x-workos");
    const blocked = await preflight("https://unrelated.example.org");
    expect(blocked.headers.get("access-control-allow-origin")).toBeNull();
  } finally {
    if (original === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = original;
  }
});
