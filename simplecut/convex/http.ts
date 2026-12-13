import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { api } from "./_generated/api";
import { authKit } from "./auth";

const http = httpRouter();

// Register WorkOS AuthKit webhooks (/workos/webhook) & actions (/workos/action)
authKit.registerRoutes(http);

http.route({
  path: "/health",
  method: "GET",
  handler: httpAction(async (ctx) => {
    const status = await ctx.runQuery(api.backend.health, {});
    return new Response(JSON.stringify(status), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }),
});

http.route({
  path: "/bavk/projects",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    if (!await ctx.auth.getUserIdentity()) return new Response(null, { status: 401 });
    const projects = await ctx.runQuery(api.projects.list, {});
    return new Response(JSON.stringify({ projects }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }),
});

http.route({
  path: "/bavk/media-records",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    if (!await ctx.auth.getUserIdentity()) return new Response(null, { status: 401 });
    const url = new URL(request.url);
    const projectId = url.searchParams.get("projectId") || undefined;
    const ownerId = url.searchParams.get("ownerId") || undefined;
    const records = await ctx.runQuery(api.backend.listMediaRecords, {
      ...(projectId ? { projectId } : {}),
      ...(ownerId ? { ownerId } : {}),
    });
    return new Response(JSON.stringify({ ok: true, records }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }),
});

http.route({
  path: "/bavk/media-records",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    if (!await ctx.auth.getUserIdentity()) return new Response(null, { status: 401 });
    const body = await request.json();
    const id = await ctx.runMutation(api.backend.upsertMediaRecord, body);
    return new Response(JSON.stringify({ ok: true, id }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }),
});

http.route({
  path: "/bavk/media-jobs",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    if (!await ctx.auth.getUserIdentity()) return new Response(null, { status: 401 });
    const body = await request.json();
    const id = await ctx.runMutation(api.backend.upsertMediaJob, body);
    return new Response(JSON.stringify({ ok: true, id }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }),
});

http.route({
  path: "/bavk/transform-jobs",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    if (!await ctx.auth.getUserIdentity()) return new Response(null, { status: 401 });
    const body = await request.json();
    const id = await ctx.runMutation(api.backend.upsertTransformJob, body);
    return new Response(JSON.stringify({ ok: true, id }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }),
});

export default http;
