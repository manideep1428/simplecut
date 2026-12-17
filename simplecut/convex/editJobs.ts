import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, mutation, query } from "./_generated/server";
import { getAuthenticatedIdentity, requireAuthenticatedUser } from "./auth";
import { editActivitySteps } from "./schema";

const editJobStatusValidator = v.union(
  v.literal("queued"),
  v.literal("running"),
  v.literal("completed"),
  v.literal("failed"),
  v.literal("stopped"),
);

function publicJob({ workerKey: _workerKey, workflowInput: _input, ...job }: Doc<"editJobs">) {
  return job;
}

export const startEditJob = mutation({
  args: {
    jobId: v.optional(v.string()),
    workflowInput: v.optional(v.string()),
    workerKey: v.string(),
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
      if (existing.projectId !== args.projectId) throw new Error("Job ID already in use.");
      const dispatch = Boolean(existing.workflowInput) &&
        existing.workerKey === args.workerKey && existing.status === "queued";
      return { created: false, dispatch, job: publicJob(existing) };
    }

    const id = await ctx.db.insert("editJobs", {
      workerKey: args.workerKey,
      workflowInput: args.workflowInput,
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

    return { created: true, job: publicJob((await ctx.db.get(id))!) };
  },
});

// Only the instance holding this reservation may execute its stored input. A
// retried step of that instance re-enters the job, so the input stays until it ends.
export const beginWorkflow = mutation({
  args: { jobId: v.string(), workerKey: v.string() },
  handler: async (ctx, args) => {
    const job = await ctx.db.query("editJobs").withIndex("by_jobId", q => q.eq("jobId", args.jobId)).unique();
    if (!job || job.workerKey !== args.workerKey) throw new Error("Invalid worker claim.");
    const input = job.workflowInput;
    if ((job.status !== "queued" && job.status !== "running") || !input) return null;
    await ctx.db.patch(job._id, { status: "running", updatedAt: Date.now() });
    return input;
  },
});

export const updateEditJob = mutation({
  args: {
    workerKey: v.string(),
    jobId: v.string(),
    status: v.optional(editJobStatusValidator),
    stage: v.optional(v.string()),
    step: v.optional(v.string()),
    detail: v.optional(v.string()),
    progress: v.optional(v.number()),
    thoughts: v.optional(v.string()),
    text: v.optional(v.string()),
    processingSteps: v.optional(v.number()),
    activitySteps: v.optional(editActivitySteps),
    toolCallsJson: v.optional(v.string()),
    interactionId: v.optional(v.string()),
    usageJson: v.optional(v.string()),
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db.query("editJobs")
      .withIndex("by_jobId", (q) => q.eq("jobId", args.jobId)).unique();
    if (!existing || existing.workerKey !== args.workerKey) throw new Error("Invalid worker claim.");
    if (existing.status !== "running" && existing.status !== "queued") {
      return { jobId: args.jobId, stopped: true, status: existing.status };
    }

    await ctx.db.patch(existing._id, {
      ...(args.status ? { status: args.status } : {}),
      // A finished job is never resumed, so drop its private input.
      ...(args.status && args.status !== "queued" && args.status !== "running" ? { workflowInput: undefined } : {}),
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
      ...(args.activitySteps ? {
        activitySteps: args.activitySteps.slice(-24).map(entry => ({
          at: entry.at, after: entry.after, step: entry.step.slice(0, 180),
          ...(entry.detail ? { detail: entry.detail.slice(0, 180) } : {}),
        })),
      } : {}),
      ...(args.toolCallsJson !== undefined
        ? { toolCallsJson: args.toolCallsJson }
        : {}),
      ...(args.interactionId !== undefined
        ? { interactionId: args.interactionId }
        : {}),
      ...(args.usageJson !== undefined ? { usageJson: args.usageJson } : {}),
      ...(args.error !== undefined ? { error: args.error } : {}),
      updatedAt: Date.now(),
    });

    return { jobId: args.jobId, stopped: false, status: args.status ?? existing.status };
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
      workflowInput: undefined,
      updatedAt: Date.now(),
    });

    return { jobId: args.jobId, status: "stopped" as const };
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
    return publicJob(job);
  },
});

export const latestForOwner = query({
  args: {},
  handler: async (ctx) => {
    const { userId } = await requireAuthenticatedUser(ctx);
    const latest = await ctx.db.query("editJobs")
      .withIndex("by_ownerId", (q) => q.eq("ownerId", userId)).order("desc").first();
    return latest ? publicJob(latest) : null;
  },
});

export const listForProject = query({
  args: {
    projectId: v.string(),
  },
  handler: async (ctx, args) => {
    const identity = await getAuthenticatedIdentity(ctx);
    if (!identity) return [];
    const jobs = await ctx.db
      .query("editJobs")
      .withIndex("by_owner_project", (q) =>
        q.eq("ownerId", identity.subject).eq("projectId", args.projectId),
      )
      .collect();

    return [...jobs].sort((a, b) => a.createdAt - b.createdAt).slice(-25).map(publicJob);
  },
});

export const listActiveOrRecent = query({
  args: {},
  handler: async (ctx) => {
    const identity = await getAuthenticatedIdentity(ctx);
    if (!identity) return [];
    const jobs = await ctx.db
      .query("editJobs")
      .withIndex("by_ownerId", (q) => q.eq("ownerId", identity.subject))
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
      .slice(0, 15).map(publicJob);
  },
});


// Workers send a heartbeat even while a single tool is silent. The indexed sweep
// also recovers jobs written by versions that predate worker claims.
export const expireInterrupted = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    for (const status of ["queued", "running"] as const) {
      const expired = await ctx.db.query("editJobs")
        .withIndex("by_status_updated", (q) => q.eq("status", status).lt("updatedAt", now - 120_000))
        .take(50);
      for (const job of expired) {
        await ctx.db.patch(job._id, {
          status: "failed", workflowInput: undefined, stage: "interrupted", step: "Edit interrupted",
          error: "The edit worker disconnected. Retry this edit.", updatedAt: now,
        });
      }
    }
  },
});
