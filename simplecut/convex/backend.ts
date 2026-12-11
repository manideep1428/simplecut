import { v } from "convex/values";
import { mutation, query } from "./_generated/server";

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

export const getProjectOwner = query({
  args: { projectId: v.string() },
  handler: async (ctx, { projectId }) => {
    const project = await ctx.db
      .query("projects")
      .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
      .unique();
    return project?.ownerId ?? null;
  },
});

export const upsertMediaRecord = mutation({
  args: {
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
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    let ownerId = args.ownerId ?? identity?.subject;
    const ownerEmail = args.ownerEmail ?? identity?.email;

    if (!ownerId && args.projectId) {
      const project = await ctx.db
        .query("projects")
        .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId!))
        .unique();
      if (project?.ownerId) {
        ownerId = project.ownerId;
      }
    }

    const payload = {
      ...args,
      ...(ownerId ? { ownerId } : {}),
      ...(ownerEmail ? { ownerEmail } : {}),
    };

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
  handler: async (ctx, { projectId, mediaId, ownerId }) => {
    const identity = await ctx.auth.getUserIdentity();
    const resolvedOwner = identity?.subject ?? ownerId;
    const match = await ctx.db
      .query("backendMedia")
      .withIndex("by_project_media", (q) =>
        q.eq("projectId", projectId).eq("mediaId", mediaId)
      )
      .order("desc")
      .first();
    if (!match) return null;
    if (resolvedOwner && match.ownerId && match.ownerId !== resolvedOwner) {
      return null;
    }
    return match;
  },
});

export const listMediaRecords = query({
  args: {
    projectId: v.optional(v.string()),
    ownerId: v.optional(v.string()),
  },
  handler: async (ctx, { projectId, ownerId }) => {
    const identity = await ctx.auth.getUserIdentity();
    const resolvedOwner = identity?.subject ?? ownerId;

    if (projectId) {
      const rows = await ctx.db
        .query("backendMedia")
        .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
        .order("desc")
        .collect();
      return resolvedOwner
        ? rows.filter((row) => row.ownerId === resolvedOwner)
        : rows;
    }

    if (resolvedOwner) {
      return await ctx.db
        .query("backendMedia")
        .withIndex("by_ownerId", (q) => q.eq("ownerId", resolvedOwner))
        .order("desc")
        .collect();
    }

    return await ctx.db.query("backendMedia").order("desc").take(100);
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
    const identity = await ctx.auth.getUserIdentity();
    let ownerId = args.ownerId ?? identity?.subject;
    if (!ownerId) {
      const project = await ctx.db
        .query("projects")
        .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId))
        .unique();
      if (project?.ownerId) ownerId = project.ownerId;
    }

    const payload = {
      ...args,
      ...(ownerId ? { ownerId } : {}),
    };

    const existing = await ctx.db
      .query("mediaJobs")
      .withIndex("by_jobId", (q) => q.eq("jobId", args.jobId))
      .unique();

    if (existing) {
      await ctx.db.patch(existing._id, payload);
      return existing._id;
    }
    return await ctx.db.insert("mediaJobs", payload);
  },
});

export const getMediaJob = query({
  args: { jobId: v.string(), ownerId: v.optional(v.string()) },
  handler: async (ctx, { jobId, ownerId }) => {
    const identity = await ctx.auth.getUserIdentity();
    const resolvedOwner = identity?.subject ?? ownerId;
    const job = await ctx.db
      .query("mediaJobs")
      .withIndex("by_jobId", (q) => q.eq("jobId", jobId))
      .unique();
    if (!job) return null;
    if (resolvedOwner && job.ownerId && job.ownerId !== resolvedOwner) {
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
  handler: async (ctx, { projectId, mediaId, ownerId }) => {
    const identity = await ctx.auth.getUserIdentity();
    const resolvedOwner = identity?.subject ?? ownerId;
    const matches = await ctx.db
      .query("mediaJobs")
      .withIndex("by_project_media", (q) =>
        q.eq("projectId", projectId).eq("mediaId", mediaId)
      )
      .order("desc")
      .take(1);
    const match = matches[0] ?? null;
    if (!match) return null;
    if (resolvedOwner && match.ownerId && match.ownerId !== resolvedOwner) {
      return null;
    }
    return match;
  },
});

export const listProjectMediaJobs = query({
  args: { projectId: v.string(), ownerId: v.optional(v.string()) },
  handler: async (ctx, { projectId, ownerId }) => {
    const identity = await ctx.auth.getUserIdentity();
    const resolvedOwner = identity?.subject ?? ownerId;
    const rows = await ctx.db
      .query("mediaJobs")
      .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
      .order("desc")
      .collect();
    return resolvedOwner
      ? rows.filter((row) => row.ownerId === resolvedOwner)
      : rows;
  },
});

export const upsertTransformJob = mutation({
  args: {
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
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    let ownerId = args.ownerId ?? identity?.subject;
    if (!ownerId && args.projectId) {
      const project = await ctx.db
        .query("projects")
        .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId!))
        .unique();
      if (project?.ownerId) ownerId = project.ownerId;
    }
    const payload = {
      ...args,
      ...(ownerId ? { ownerId } : {}),
    };

    const existing = await ctx.db
      .query("transformJobs")
      .withIndex("by_jobId", (q) => q.eq("jobId", args.jobId))
      .unique();

    if (existing) {
      await ctx.db.patch(existing._id, payload);
      return existing._id;
    }
    return await ctx.db.insert("transformJobs", payload);
  },
});

export const getTransformJob = query({
  args: { jobId: v.string(), ownerId: v.optional(v.string()) },
  handler: async (ctx, { jobId, ownerId }) => {
    const identity = await ctx.auth.getUserIdentity();
    const resolvedOwner = identity?.subject ?? ownerId;
    const job = await ctx.db
      .query("transformJobs")
      .withIndex("by_jobId", (q) => q.eq("jobId", jobId))
      .unique();
    if (!job) return null;
    if (resolvedOwner && job.ownerId && job.ownerId !== resolvedOwner) {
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
  handler: async (ctx, { projectId, ownerId }) => {
    const identity = await ctx.auth.getUserIdentity();
    const resolvedOwner = identity?.subject ?? ownerId;
    if (projectId) {
      const rows = await ctx.db
        .query("transformJobs")
        .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
        .order("desc")
        .collect();
      return resolvedOwner
        ? rows.filter((row) => row.ownerId === resolvedOwner)
        : rows;
    }
    if (resolvedOwner) {
      return await ctx.db
        .query("transformJobs")
        .withIndex("by_ownerId", (q) => q.eq("ownerId", resolvedOwner))
        .order("desc")
        .collect();
    }
    return await ctx.db.query("transformJobs").order("desc").take(100);
  },
});
