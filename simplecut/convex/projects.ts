import { v } from "convex/values";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { requireAuthenticatedUser } from "./auth";

const MAX_NAME_LENGTH = 200;

const projectMetadata = v.object({
  projectId: v.string(),
  name: v.string(),
  createdAt: v.number(),
  updatedAt: v.number(),
  duration: v.number(),
  thumbnail: v.optional(v.string()),
});

const projectMetadataWithOwner = v.object({
  projectId: v.string(),
  name: v.string(),
  createdAt: v.number(),
  updatedAt: v.number(),
  duration: v.number(),
  thumbnail: v.optional(v.string()),
  ownerId: v.optional(v.string()),
});

async function findMetadata({
  ctx,
  projectId,
}: {
  ctx: QueryCtx | MutationCtx;
  projectId: string;
}) {
  return await ctx.db
    .query("projects")
    .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
    .unique();
}

async function findData({
  ctx,
  projectId,
}: {
  ctx: QueryCtx | MutationCtx;
  projectId: string;
}) {
  return await ctx.db
    .query("projectData")
    .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
    .unique();
}

function toMetadata(doc: {
  projectId: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  duration: number;
  thumbnail?: string;
}) {
  return {
    projectId: doc.projectId,
    name: doc.name,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    duration: doc.duration,
    thumbnail: doc.thumbnail,
  };
}

/** Metadata for every project belonging to the signed-in user, newest first. */
export const list = query({
  args: {},
  returns: v.array(projectMetadata),
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) {
      return [];
    }
    const projects = await ctx.db
      .query("projects")
      .withIndex("by_ownerId", (q) => q.eq("ownerId", identity.subject))
      .collect();
    return projects
      .map(toMetadata)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  },
});

/** A project's metadata and serialized timeline if owned by the signed-in user. */
export const get = query({
  args: { projectId: v.string() },
  returns: v.union(
    v.null(),
    v.object({ metadata: projectMetadata, data: v.string() }),
  ),
  handler: async (ctx, { projectId }) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return null;
    const metadata = await findMetadata({ ctx, projectId });
    if (!metadata || metadata.ownerId !== identity.subject) return null;
    const data = await findData({ ctx, projectId });
    if (!data) return null;
    return { metadata: toMetadata(metadata), data: data.data };
  },
});

function savedToolCounts(data: string): Record<string, number> {
  if (!data.includes('"appliedEditTools"')) return {};
  return JSON.parse(data)?.appliedEditTools ?? {};
}

/** Create or replace a project owned by the authenticated WorkOS user. */
export const save = mutation({
  args: { metadata: projectMetadata, data: v.string(), completedEditJobIds: v.optional(v.array(v.string())) },
  returns: v.null(),
  handler: async (ctx, { metadata, data, completedEditJobIds }) => {
    const { userId, email } = await requireAuthenticatedUser(ctx);
    if (!metadata.projectId) throw new Error("projectId is required");
    const name = metadata.name.trim().slice(0, MAX_NAME_LENGTH) || "Untitled";
    const row = {
      ...metadata,
      name,
      ownerId: userId,
      ...(email ? { ownerEmail: email } : {}),
    };

    const existing = await findMetadata({ ctx, projectId: metadata.projectId });
    if (existing) {
      if (existing.ownerId && existing.ownerId !== userId) {
        throw new Error("Forbidden: You do not own this project.");
      }
      await ctx.db.replace(existing._id, row);
    } else {
      await ctx.db.insert("projects", row);
    }

    const existingData = await findData({ ctx, projectId: metadata.projectId });
    if (existingData) {
      if (existingData.ownerId && existingData.ownerId !== userId) {
        throw new Error("Forbidden: You do not own this project.");
      }
      // An older tab or an in-flight autosave must not erase a committed edit.
      const previous = savedToolCounts(existingData.data);
      const next = savedToolCounts(data);
      if (Object.entries(previous).some(([id, count]) => (next[id] ?? 0) < count)) {
        throw new Error("A newer edit was saved. Reload this project before saving.");
      }
      await ctx.db.patch(existingData._id, { data, ownerId: userId });
    } else {
      await ctx.db.insert("projectData", {
        projectId: metadata.projectId,
        ownerId: userId,
        data,
      });
    }
    for (const jobId of completedEditJobIds ?? []) {
      const job = await ctx.db.query("editJobs").withIndex("by_jobId", (q) => q.eq("jobId", jobId)).unique();
      if (job?.ownerId === userId && job.projectId === metadata.projectId && job.status === "completed" && !job.appliedToTimeline) {
        await ctx.db.patch(job._id, { appliedToTimeline: true });
      }
    }
    return null;
  },
});

/** Delete a user-owned project, its timeline, and its backend media/job records. */
export const remove = mutation({
  args: { projectId: v.string() },
  returns: v.null(),
  handler: async (ctx, { projectId }) => {
    const { userId } = await requireAuthenticatedUser(ctx);
    const metadata = await findMetadata({ ctx, projectId });
    if (metadata) {
      if (metadata.ownerId && metadata.ownerId !== userId) {
        throw new Error("Forbidden: You do not own this project.");
      }
      await ctx.db.delete(metadata._id);
    }
    const data = await findData({ ctx, projectId });
    if (data) {
      if (data.ownerId && data.ownerId !== userId) {
        throw new Error("Forbidden: You do not own this project.");
      }
      await ctx.db.delete(data._id);
    }

    const [mediaRows, mediaJobs, transformJobs] = await Promise.all([
      ctx.db
        .query("backendMedia")
        .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
        .collect(),
      ctx.db
        .query("mediaJobs")
        .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
        .collect(),
      ctx.db
        .query("transformJobs")
        .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
        .collect(),
    ]);

    for (const row of [...mediaRows, ...mediaJobs, ...transformJobs]) {
      if (!row.ownerId || row.ownerId === userId) {
        await ctx.db.delete(row._id);
      }
    }

    return null;
  },
});

/** Internal query used by server HTTP endpoints to inspect projects optionally filtered by ownerId. */
export const listForBackend = internalQuery({
  args: { ownerId: v.optional(v.string()) },
  returns: v.array(projectMetadataWithOwner),
  handler: async (ctx, { ownerId }) => {
    const rows = ownerId
      ? await ctx.db
          .query("projects")
          .withIndex("by_ownerId", (q) => q.eq("ownerId", ownerId))
          .collect()
      : await ctx.db.query("projects").collect();
    return rows
      .map((doc) => ({
        ...toMetadata(doc),
        ownerId: doc.ownerId,
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  },
});

/**
 * One-time internal cleanup to remove all existing projects, project timelines,
 * media records, media jobs, and transform jobs from Convex.
 */
export const purgeAllExistingData = internalMutation({
  args: {},
  returns: v.object({
    deletedProjects: v.number(),
    deletedProjectData: v.number(),
    deletedBackendMedia: v.number(),
    deletedMediaJobs: v.number(),
    deletedTransformJobs: v.number(),
  }),
  handler: async (ctx) => {
    const [projects, projectData, backendMedia, mediaJobs, transformJobs] =
      await Promise.all([
        ctx.db.query("projects").collect(),
        ctx.db.query("projectData").collect(),
        ctx.db.query("backendMedia").collect(),
        ctx.db.query("mediaJobs").collect(),
        ctx.db.query("transformJobs").collect(),
      ]);

    await Promise.all([
      ...projects.map((doc) => ctx.db.delete(doc._id)),
      ...projectData.map((doc) => ctx.db.delete(doc._id)),
      ...backendMedia.map((doc) => ctx.db.delete(doc._id)),
      ...mediaJobs.map((doc) => ctx.db.delete(doc._id)),
      ...transformJobs.map((doc) => ctx.db.delete(doc._id)),
    ]);

    return {
      deletedProjects: projects.length,
      deletedProjectData: projectData.length,
      deletedBackendMedia: backendMedia.length,
      deletedMediaJobs: mediaJobs.length,
      deletedTransformJobs: transformJobs.length,
    };
  },
});
