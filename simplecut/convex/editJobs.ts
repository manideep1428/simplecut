import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { requireAuthenticatedUser } from "./auth";

const editJobStatusValidator = v.union(
  v.literal("queued"),
  v.literal("running"),
  v.literal("completed"),
  v.literal("failed"),
  v.literal("stopped"),
);

export const startEditJob = mutation({
  args: {
    jobId: v.optional(v.string()),
    projectId: v.string(),
    userMessageId: v.string(),
    modelMessageId: v.string(),
    prompt: v.string(),
    model: v.optional(v.string()),
    step: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireAuthenticatedUser(ctx);
    const now = Date.now();
    const jobId =
      args.jobId?.trim() ||
      `edit-job-${now}-${Math.random().toString(36).slice(2, 8)}`;

    const existing = await ctx.db
      .query("editJobs")
      .withIndex("by_jobId", (q) => q.eq("jobId", jobId))
      .unique();

    if (existing) {
      if (existing.ownerId !== user.userId) {
        throw new Error("Edit job not found.");
      }
      await ctx.db.patch(existing._id, {
        projectId: args.projectId,
        userMessageId: args.userMessageId,
        modelMessageId: args.modelMessageId,
        prompt: args.prompt.slice(0, 8000),
        model: args.model,
        status: "queued",
        stage: "queued",
        step: args.step || "Queued background edit on server...",
        detail: undefined,
        progress: 5,
        thoughts: "",
        text: "",
        processingSteps: 0,
        toolCallsJson: undefined,
        error: undefined,
        stopRequestedByUser: false,
        appliedToTimeline: false,
        updatedAt: now,
      });
      return { jobId, ownerId: user.userId };
    }

    await ctx.db.insert("editJobs", {
      jobId,
      ownerId: user.userId,
      projectId: args.projectId,
      userMessageId: args.userMessageId,
      modelMessageId: args.modelMessageId,
      prompt: args.prompt.slice(0, 8000),
      model: args.model,
      status: "queued",
      stage: "queued",
      step: args.step || "Queued background edit on server...",
      progress: 5,
      thoughts: "",
      text: "",
      processingSteps: 0,
      stopRequestedByUser: false,
      appliedToTimeline: false,
      createdAt: now,
      updatedAt: now,
    });

    return { jobId, ownerId: user.userId };
  },
});

export const updateEditJob = mutation({
  args: {
    jobId: v.string(),
    status: v.optional(editJobStatusValidator),
    stage: v.optional(v.string()),
    step: v.optional(v.string()),
    detail: v.optional(v.string()),
    progress: v.optional(v.number()),
    thoughts: v.optional(v.string()),
    text: v.optional(v.string()),
    processingSteps: v.optional(v.number()),
    toolCallsJson: v.optional(v.string()),
    interactionId: v.optional(v.string()),
    usageJson: v.optional(v.string()),
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireAuthenticatedUser(ctx);
    const existing = await ctx.db
      .query("editJobs")
      .withIndex("by_jobId", (q) => q.eq("jobId", args.jobId))
      .unique();

    if (!existing || existing.ownerId !== user.userId) {
      throw new Error("Edit job not found.");
    }

    // Immutable user-stop rule: once the user stops a job, background worker updates cannot overwrite it.
    if (
      (existing.stopRequestedByUser || existing.status === "stopped") &&
      args.status !== "stopped"
    ) {
      return { jobId: args.jobId, stopped: true };
    }

    await ctx.db.patch(existing._id, {
      ...(args.status ? { status: args.status } : {}),
      ...(args.stage ? { stage: args.stage } : {}),
      ...(args.step !== undefined ? { step: args.step } : {}),
      ...(args.detail !== undefined ? { detail: args.detail } : {}),
      ...(typeof args.progress === "number"
        ? { progress: Math.max(0, Math.min(100, args.progress)) }
        : {}),
      ...(args.thoughts !== undefined
        ? { thoughts: args.thoughts.slice(-24_000) }
        : {}),
      ...(args.text !== undefined ? { text: args.text.slice(-32_000) } : {}),
      ...(typeof args.processingSteps === "number"
        ? { processingSteps: args.processingSteps }
        : {}),
      ...(args.toolCallsJson !== undefined
        ? { toolCallsJson: args.toolCallsJson.slice(0, 200_000) }
        : {}),
      ...(args.interactionId !== undefined
        ? { interactionId: args.interactionId }
        : {}),
      ...(args.usageJson !== undefined ? { usageJson: args.usageJson } : {}),
      ...(args.error !== undefined ? { error: args.error } : {}),
      updatedAt: Date.now(),
    });

    return { jobId: args.jobId, stopped: false };
  },
});

export const stopEditJob = mutation({
  args: {
    jobId: v.string(),
  },
  handler: async (ctx, args) => {
    const user = await requireAuthenticatedUser(ctx);
    const existing = await ctx.db
      .query("editJobs")
      .withIndex("by_jobId", (q) => q.eq("jobId", args.jobId))
      .unique();

    if (!existing || existing.ownerId !== user.userId) {
      throw new Error("Edit job not found.");
    }

    if (existing.status === "completed" || existing.status === "failed") {
      return { jobId: args.jobId, status: existing.status };
    }

    await ctx.db.patch(existing._id, {
      status: "stopped",
      stage: "stopped",
      step: "Stopped by user",
      stopRequestedByUser: true,
      updatedAt: Date.now(),
    });

    return { jobId: args.jobId, status: "stopped" as const };
  },
});

export const markEditJobApplied = mutation({
  args: {
    jobId: v.string(),
  },
  handler: async (ctx, args) => {
    const user = await requireAuthenticatedUser(ctx);
    const existing = await ctx.db
      .query("editJobs")
      .withIndex("by_jobId", (q) => q.eq("jobId", args.jobId))
      .unique();

    if (!existing || existing.ownerId !== user.userId) {
      return { jobId: args.jobId, ok: false };
    }

    if (!existing.appliedToTimeline) {
      await ctx.db.patch(existing._id, {
        appliedToTimeline: true,
      });
    }
    return { jobId: args.jobId, ok: true };
  },
});

export const getByJobId = query({
  args: {
    jobId: v.string(),
  },
  handler: async (ctx, args) => {
    const user = await requireAuthenticatedUser(ctx);
    const job = await ctx.db
      .query("editJobs")
      .withIndex("by_jobId", (q) => q.eq("jobId", args.jobId))
      .unique();
    if (!job || job.ownerId !== user.userId) return null;
    return job;
  },
});

export const listForProject = query({
  args: {
    projectId: v.string(),
  },
  handler: async (ctx, args) => {
    const user = await requireAuthenticatedUser(ctx);
    const jobs = await ctx.db
      .query("editJobs")
      .withIndex("by_owner_project", (q) =>
        q.eq("ownerId", user.userId).eq("projectId", args.projectId),
      )
      .collect();

    return [...jobs].sort((a, b) => a.createdAt - b.createdAt).slice(-25);
  },
});

export const listActiveOrRecent = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireAuthenticatedUser(ctx);
    const jobs = await ctx.db
      .query("editJobs")
      .withIndex("by_ownerId", (q) => q.eq("ownerId", user.userId))
      .collect();

    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    return [...jobs]
      .filter(
        (job) =>
          job.status === "queued" ||
          job.status === "running" ||
          job.updatedAt >= cutoff,
      )
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 15);
  },
});
