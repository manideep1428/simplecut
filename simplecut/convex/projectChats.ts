import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getAuthenticatedIdentity, requireAuthenticatedUser } from "./auth";

const MAX_MESSAGES_JSON_LENGTH = 850_000;

export const getForProject = query({
  args: {
    projectId: v.string(),
  },
  handler: async (ctx, args) => {
    const identity = await getAuthenticatedIdentity(ctx);
    if (!identity) return null;
    const doc = await ctx.db
      .query("projectChats")
      .withIndex("by_owner_project", (q) =>
        q.eq("ownerId", identity.subject).eq("projectId", args.projectId),
      )
      .order("desc")
      .first();

    if (!doc) {
      return null;
    }

    return {
      projectId: doc.projectId,
      messagesJson: doc.messagesJson,
      previousInteractionId: doc.previousInteractionId ?? null,
      usageJson: doc.usageJson ?? null,
      clearedAt: doc.clearedAt,
      updatedAt: doc.updatedAt,
    };
  },
});

export const saveForProject = mutation({
  args: {
    projectId: v.string(),
    messagesJson: v.string(),
    previousInteractionId: v.optional(v.union(v.string(), v.null())),
    usageJson: v.optional(v.union(v.string(), v.null())),
    clearedAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const user = await requireAuthenticatedUser(ctx);
    const now = Date.now();
    const messagesJson =
      args.messagesJson.length > MAX_MESSAGES_JSON_LENGTH
        ? "[]"
        : args.messagesJson;

    const existing = await ctx.db
      .query("projectChats")
      .withIndex("by_owner_project", (q) =>
        q.eq("ownerId", user.userId).eq("projectId", args.projectId),
      )
      .order("desc")
      .collect();

    const current = existing[0] ?? null;

    if (
      current &&
      args.clearedAt !== undefined &&
      args.clearedAt < current.clearedAt
    ) {
      return {
        saved: false,
        skippedReason: "stale_before_clear" as const,
        clearedAt: current.clearedAt,
        updatedAt: current.updatedAt,
      };
    }

    const nextClearedAt = Math.max(
      current?.clearedAt ?? 0,
      args.clearedAt ?? 0,
    );
    const nextUpdatedAt = Math.max(now, args.updatedAt ?? 0);
    const previousInteractionId = args.previousInteractionId ?? undefined;
    const usageJson = args.usageJson ?? undefined;

    if (current) {
      await ctx.db.patch(current._id, {
        messagesJson,
        previousInteractionId,
        usageJson,
        clearedAt: nextClearedAt,
        updatedAt: nextUpdatedAt,
      });

      for (const duplicate of existing.slice(1)) {
        await ctx.db.delete(duplicate._id);
      }

      return {
        saved: true,
        clearedAt: nextClearedAt,
        updatedAt: nextUpdatedAt,
      };
    }

    await ctx.db.insert("projectChats", {
      ownerId: user.userId,
      projectId: args.projectId,
      messagesJson,
      previousInteractionId,
      usageJson,
      clearedAt: nextClearedAt,
      updatedAt: nextUpdatedAt,
    });

    return {
      saved: true,
      clearedAt: nextClearedAt,
      updatedAt: nextUpdatedAt,
    };
  },
});

export const clearForProject = mutation({
  args: {
    projectId: v.string(),
    clearedAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const user = await requireAuthenticatedUser(ctx);
    const now = Date.now();

    const existing = await ctx.db
      .query("projectChats")
      .withIndex("by_owner_project", (q) =>
        q.eq("ownerId", user.userId).eq("projectId", args.projectId),
      )
      .order("desc")
      .collect();

    const current = existing[0] ?? null;
    const nextClearedAt = Math.max(
      now,
      current?.clearedAt ?? 0,
      args.clearedAt ?? 0,
    );

    if (current) {
      await ctx.db.patch(current._id, {
        messagesJson: "[]",
        previousInteractionId: undefined,
        usageJson: undefined,
        clearedAt: nextClearedAt,
        updatedAt: now,
      });

      for (const duplicate of existing.slice(1)) {
        await ctx.db.delete(duplicate._id);
      }
    } else {
      await ctx.db.insert("projectChats", {
        ownerId: user.userId,
        projectId: args.projectId,
        messagesJson: "[]",
        previousInteractionId: undefined,
        usageJson: undefined,
        clearedAt: nextClearedAt,
        updatedAt: now,
      });
    }

    return {
      clearedAt: nextClearedAt,
      updatedAt: now,
    };
  },
});
