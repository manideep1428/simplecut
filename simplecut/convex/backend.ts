import { v } from "convex/values";
import { requireAuthenticatedUser } from "./auth";
import { mutation, query, type QueryCtx } from "./_generated/server";

export const health = query({
  args: {},
  handler: async (ctx) => {
    const [users, projects, projectData, media, mediaJobs, transformJobs] =
      await Promise.all([
        ctx.db.query("users").collect(),
        ctx.db.query("projects").collect(),
        ctx.db.query("projectData").collect(),
        ctx.db.query("backendMedia").collect(),
        ctx.db.query("mediaJobs").collect(),
        ctx.db.query("transformJobs").collect(),
      ]);

    return {
      ok: true,
      counts: {
        users: users.length,
        projects: projects.length,
        projectData: projectData.length,
        backendMedia: media.length,
        mediaJobs: mediaJobs.length,
        transformJobs: transformJobs.length,
      },
    };
  },
});

async function projectOwner(ctx: QueryCtx, projectId: string) {
  const project = await ctx.db.query("projects")
    .withIndex("by_projectId", (q) => q.eq("projectId", projectId)).unique();
  return project?.ownerId;
}

async function requireMediaOwner(ctx: QueryCtx, projectId?: string) {
  const user = await requireAuthenticatedUser(ctx);
  if (projectId && await projectOwner(ctx, projectId) !== user.userId) {
    throw new Error("Project not found.");
  }
  return user;
}

const editWorker = v.optional(v.object({ jobId: v.string(), workerKey: v.string() }));

async function editWorkerOwner(ctx: QueryCtx, projectId: string | undefined, worker: { jobId: string; workerKey: string }) {
  const job = await ctx.db.query("editJobs").withIndex("by_jobId", q => q.eq("jobId", worker.jobId)).unique();
  if (!projectId || !job || job.workerKey !== worker.workerKey || job.status !== "running" ||
      job.projectId !== projectId || await projectOwner(ctx, projectId) !== job.ownerId) {
    throw new Error("Invalid project worker.");
  }
  return { userId: job.ownerId, email: undefined };
}

async function ownsRow(ctx: QueryCtx, row: { ownerId?: string; projectId?: string }, userId: string) {
  // Older media rows inherit ownership only from a project with a verified owner.
  return (row.ownerId ?? (row.projectId && await projectOwner(ctx, row.projectId))) === userId;
}

export const getProjectOwner = query({
  args: { projectId: v.string() },
  handler: async (ctx, { projectId }) => {
    const { userId } = await requireAuthenticatedUser(ctx);
    return await projectOwner(ctx, projectId) === userId ? userId : null;
  },
});

export const upsertMediaRecord = mutation({
  args: {
    editWorker,
    recordId: v.string(),
    ownerId: v.optional(v.string()),
    ownerEmail: v.optional(v.string()),
    projectId: v.optional(v.string()),
    mediaId: v.optional(v.string()),
    title: v.string(),
    description: v.optional(v.string()),
    mediaType: v.string(),
    filename: v.optional(v.string()),
    mimeType: v.optional(v.string()),
    size: v.optional(v.number()),
    storageProvider: v.optional(v.string()),
    storageKey: v.optional(v.string()),
    cdnUrl: v.optional(v.string()),
    originalUrl: v.optional(v.string()),
    proxyUrl: v.optional(v.string()),
    proxy720Url: v.optional(v.string()),
    audioUrl: v.optional(v.string()),
    streamUrl: v.optional(v.string()),
    downloadUrl: v.optional(v.string()),
    audioFilename: v.optional(v.string()),
    audioStreamUrl: v.optional(v.string()),
    metadataJson: v.optional(v.string()),
    createdAt: v.string(),
    updatedAt: v.string(),
  },
  handler: async (ctx, { editWorker, ...args }) => {
    const user = editWorker ? await editWorkerOwner(ctx, args.projectId, editWorker) : await requireMediaOwner(ctx, args.projectId);
    const payload = { ...args, ownerId: user.userId, ownerEmail: user.email };

    let existing = await ctx.db
      .query("backendMedia")
      .withIndex("by_recordId", (q) => q.eq("recordId", args.recordId))
      .unique();

    if (!existing && args.projectId && args.mediaId) {
      existing = await ctx.db
        .query("backendMedia")
        .withIndex("by_project_media", (q) =>
          q.eq("projectId", args.projectId).eq("mediaId", args.mediaId)
        )
        .order("desc")
        .first();
    }

    if (existing) {
      if (!(await ownsRow(ctx, existing, user.userId))) throw new Error("Record not found.");
      await ctx.db.patch(existing._id, payload);
      return existing._id;
    }
    return await ctx.db.insert("backendMedia", payload);
  },
});

export const getMediaByProjectAndMediaId = query({
  args: {
    projectId: v.string(),
    mediaId: v.string(),
    ownerId: v.optional(v.string()),
  },
  handler: async (ctx, { projectId, mediaId }) => {
    const { userId } = await requireAuthenticatedUser(ctx);
    const match = await ctx.db
      .query("backendMedia")
      .withIndex("by_project_media", (q) =>
        q.eq("projectId", projectId).eq("mediaId", mediaId)
      )
      .order("desc")
      .first();
    if (!match) return null;
    if (!(await ownsRow(ctx, match, userId))) {
      return null;
    }
    return match;
  },
});

export const listMediaRecords = query({
  args: {
    editWorker,
    projectId: v.optional(v.string()),
    ownerId: v.optional(v.string()),
  },
  handler: async (ctx, { projectId, editWorker }) => {
    const { userId } = editWorker ? await editWorkerOwner(ctx, projectId, editWorker) : await requireAuthenticatedUser(ctx);

    if (projectId) {
      const rows = await ctx.db
        .query("backendMedia")
        .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
        .order("desc")
        .collect();
      const legacyOwner = rows.some((row) => !row.ownerId) ? await projectOwner(ctx, projectId) : undefined;
      return rows.filter((row) => (row.ownerId ?? legacyOwner) === userId);
    }

    return await ctx.db
      .query("backendMedia")
      .withIndex("by_ownerId", (q) => q.eq("ownerId", userId))
      .order("desc")
      .collect();
  },
});

export const upsertMediaJob = mutation({
  args: {
    jobId: v.string(),
    ownerId: v.optional(v.string()),
    projectId: v.string(),
    mediaId: v.string(),
    filename: v.string(),
    storageProvider: v.string(),
    originalKey: v.string(),
    originalUrl: v.string(),
    cdnUrl: v.optional(v.string()),
    proxyStatus: v.string(),
    proxyResolution: v.string(),
    proxyKey: v.optional(v.string()),
    proxyUrl: v.optional(v.string()),
    proxy720Status: v.string(),
    proxy720Key: v.optional(v.string()),
    proxy720Url: v.optional(v.string()),
    audioStatus: v.string(),
    audioKey: v.optional(v.string()),
    audioUrl: v.optional(v.string()),
    transcriptionStatus: v.string(),
    transcriptJson: v.optional(v.string()),
    error: v.optional(v.string()),
    createdAt: v.string(),
    updatedAt: v.string(),
  },
  handler: async (ctx, args) => {
    const user = await requireMediaOwner(ctx, args.projectId);
    const payload = { ...args, ownerId: user.userId };

    const existing = await ctx.db
      .query("mediaJobs")
      .withIndex("by_jobId", (q) => q.eq("jobId", args.jobId))
      .unique();

    if (existing) {
      if (!(await ownsRow(ctx, existing, user.userId))) throw new Error("Record not found.");
      await ctx.db.patch(existing._id, payload);
      return existing._id;
    }
    return await ctx.db.insert("mediaJobs", payload);
  },
});

export const getMediaJob = query({
  args: { jobId: v.string(), ownerId: v.optional(v.string()) },
  handler: async (ctx, { jobId }) => {
    const { userId } = await requireAuthenticatedUser(ctx);
    const job = await ctx.db
      .query("mediaJobs")
      .withIndex("by_jobId", (q) => q.eq("jobId", jobId))
      .unique();
    if (!job) return null;
    if (!(await ownsRow(ctx, job, userId))) {
      return null;
    }
    return job;
  },
});

export const findMediaJobByMedia = query({
  args: {
    projectId: v.string(),
    mediaId: v.string(),
    ownerId: v.optional(v.string()),
  },
  handler: async (ctx, { projectId, mediaId }) => {
    const { userId } = await requireAuthenticatedUser(ctx);
    const matches = await ctx.db
      .query("mediaJobs")
      .withIndex("by_project_media", (q) =>
        q.eq("projectId", projectId).eq("mediaId", mediaId)
      )
      .order("desc")
      .take(1);
    const match = matches[0] ?? null;
    if (!match) return null;
    if (!(await ownsRow(ctx, match, userId))) {
      return null;
    }
    return match;
  },
});

export const listProjectMediaJobs = query({
  args: {
    editWorker, projectId: v.string(), ownerId: v.optional(v.string()) },
  handler: async (ctx, { projectId, editWorker }) => {
    const { userId } = editWorker ? await editWorkerOwner(ctx, projectId, editWorker) : await requireAuthenticatedUser(ctx);
    const rows = await ctx.db
      .query("mediaJobs")
      .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
      .order("desc")
      .collect();
    const legacyOwner = rows.some((row) => !row.ownerId) ? await projectOwner(ctx, projectId) : undefined;
    return rows.filter((row) => (row.ownerId ?? legacyOwner) === userId);
  },
});

export const upsertTransformJob = mutation({
  args: {
    editWorker,
    jobId: v.string(),
    ownerId: v.optional(v.string()),
    projectId: v.optional(v.string()),
    mode: v.string(),
    toolName: v.optional(v.string()),
    prompt: v.string(),
    status: v.string(),
    resultJson: v.optional(v.string()),
    error: v.optional(v.string()),
    createdAt: v.string(),
    updatedAt: v.string(),
  },
  handler: async (ctx, { editWorker, ...args }) => {
    const user = editWorker ? await editWorkerOwner(ctx, args.projectId, editWorker) : await requireMediaOwner(ctx, args.projectId);
    const payload = { ...args, ownerId: user.userId };

    const existing = await ctx.db
      .query("transformJobs")
      .withIndex("by_jobId", (q) => q.eq("jobId", args.jobId))
      .unique();

    if (existing) {
      if (!(await ownsRow(ctx, existing, user.userId))) throw new Error("Record not found.");
      await ctx.db.patch(existing._id, payload);
      return existing._id;
    }
    return await ctx.db.insert("transformJobs", payload);
  },
});

export const getTransformJob = query({
  args: { jobId: v.string(), ownerId: v.optional(v.string()) },
  handler: async (ctx, { jobId }) => {
    const { userId } = await requireAuthenticatedUser(ctx);
    const job = await ctx.db
      .query("transformJobs")
      .withIndex("by_jobId", (q) => q.eq("jobId", jobId))
      .unique();
    if (!job) return null;
    if (!(await ownsRow(ctx, job, userId))) {
      return null;
    }
    return job;
  },
});

export const listTransformJobs = query({
  args: {
    projectId: v.optional(v.string()),
    ownerId: v.optional(v.string()),
  },
  handler: async (ctx, { projectId }) => {
    const { userId } = await requireAuthenticatedUser(ctx);
    if (projectId) {
      const rows = await ctx.db
        .query("transformJobs")
        .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
        .order("desc")
        .collect();
      const legacyOwner = rows.some((row) => !row.ownerId) ? await projectOwner(ctx, projectId) : undefined;
      return rows.filter((row) => (row.ownerId ?? legacyOwner) === userId);
    }
    return await ctx.db
      .query("transformJobs")
      .withIndex("by_ownerId", (q) => q.eq("ownerId", userId))
      .order("desc")
      .collect();
  },
});
