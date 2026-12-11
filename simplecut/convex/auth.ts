import { v } from "convex/values";
import { AuthKit, type AuthFunctions } from "@convex-dev/workos-authkit";
import { components, internal } from "./_generated/api";
import type { DataModel } from "./_generated/dataModel";
import { mutation, query, type ActionCtx, type MutationCtx, type QueryCtx } from "./_generated/server";

const authFunctions: AuthFunctions = (internal as unknown as { auth: AuthFunctions }).auth;

export function isWorkOSConfiguredInConvex(): boolean {
  return Boolean(
    process.env.WORKOS_CLIENT_ID?.trim() &&
      process.env.WORKOS_API_KEY?.trim() &&
      process.env.WORKOS_WEBHOOK_SECRET?.trim(),
  );
}

/**
 * WorkOS AuthKit component client. Falls back cleanly to placeholder strings
 * during local builds/codegen before WorkOS env vars are set on Convex.
 */
export const authKit: AuthKit<DataModel> = new AuthKit<DataModel>(
  components.workOSAuthKit,
  {
    authFunctions,
    clientId:
      process.env.WORKOS_CLIENT_ID?.trim() || "client_unconfigured_placeholder",
    apiKey: process.env.WORKOS_API_KEY?.trim() || "sk_unconfigured_placeholder",
    webhookSecret:
      process.env.WORKOS_WEBHOOK_SECRET?.trim() ||
      "whsec_unconfigured_placeholder",
    actionSecret: process.env.WORKOS_ACTION_SECRET?.trim() || undefined,
  },
);

function formatDisplayName(
  firstName?: string | null,
  lastName?: string | null,
  email?: string | null,
): string | undefined {
  const full = [firstName, lastName].filter(Boolean).join(" ").trim();
  if (full) return full;
  if (email) return email.split("@")[0];
  return undefined;
}

async function upsertUserRecord(
  ctx: MutationCtx,
  input: {
    authId: string;
    email: string;
    name?: string;
    firstName?: string;
    lastName?: string;
    avatarUrl?: string;
  },
) {
  const now = Date.now();
  const existing = await ctx.db
    .query("users")
    .withIndex("by_authId", (q) => q.eq("authId", input.authId))
    .unique();

  const patch = {
    authId: input.authId,
    email: input.email,
    name:
      input.name ??
      formatDisplayName(input.firstName, input.lastName, input.email),
    ...(input.firstName !== undefined ? { firstName: input.firstName } : {}),
    ...(input.lastName !== undefined ? { lastName: input.lastName } : {}),
    ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl } : {}),
    updatedAt: now,
  };

  if (existing) {
    await ctx.db.patch(existing._id, patch);
    return existing._id;
  }

  return await ctx.db.insert("users", {
    ...patch,
    createdAt: now,
  });
}

export const { authKitEvent } = authKit.events({
  "user.created": async (ctx, event) => {
    await upsertUserRecord(ctx, {
      authId: event.data.id,
      email: event.data.email,
      firstName: event.data.firstName ?? undefined,
      lastName: event.data.lastName ?? undefined,
      avatarUrl: event.data.profilePictureUrl ?? undefined,
    });
  },
  "user.updated": async (ctx, event) => {
    await upsertUserRecord(ctx, {
      authId: event.data.id,
      email: event.data.email,
      firstName: event.data.firstName ?? undefined,
      lastName: event.data.lastName ?? undefined,
      avatarUrl: event.data.profilePictureUrl ?? undefined,
    });
  },
  "user.deleted": async (ctx, event) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_authId", (q) => q.eq("authId", event.data.id))
      .unique();
    if (!user) {
      return;
    }
    await ctx.db.delete(user._id);
  },
});

export const { authKitAction } = authKit.actions({
  authentication: async (_ctx, _action, response) => {
    return response.allow();
  },
  userRegistration: async (_ctx, _action, response) => {
    return response.allow();
  },
});

export const { backfillUsers } = authKit.utils();

export async function getAuthenticatedIdentity(
  ctx: QueryCtx | MutationCtx | ActionCtx,
) {
  return await ctx.auth.getUserIdentity();
}

export async function requireAuthenticatedUser(
  ctx: QueryCtx | MutationCtx | ActionCtx,
) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) {
    throw new Error("Authentication required. Please sign in with WorkOS.");
  }
  return {
    userId: identity.subject,
    email: identity.email,
    name: identity.name,
    pictureUrl: identity.pictureUrl,
  };
}

/**
 * Returns the signed-in WorkOS user profile (combining app `users` row + WorkOS AuthKit component).
 */
export const getCurrentUser = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return null;

    const appUser = await ctx.db
      .query("users")
      .withIndex("by_authId", (q) => q.eq("authId", identity.subject))
      .unique();

    let componentUser: Record<string, unknown> | null = null;
    try {
      componentUser = (await authKit.getAuthUser(ctx)) as Record<
        string,
        unknown
      > | null;
    } catch {
      componentUser = null;
    }

    return {
      authId: identity.subject,
      email:
        appUser?.email ||
        (typeof componentUser?.email === "string" ? componentUser.email : "") ||
        identity.email ||
        "",
      name:
        appUser?.name ||
        identity.name ||
        formatDisplayName(
          typeof componentUser?.firstName === "string"
            ? componentUser.firstName
            : undefined,
          typeof componentUser?.lastName === "string"
            ? componentUser.lastName
            : undefined,
          identity.email,
        ),
      avatarUrl:
        appUser?.avatarUrl ||
        identity.pictureUrl ||
        (typeof componentUser?.profilePictureUrl === "string"
          ? componentUser.profilePictureUrl
          : undefined),
    };
  },
});

/**
 * Ensures a signed-in user has an up-to-date row in `users` immediately after login,
 * even before the first WorkOS webhook arrives.
 */
export const syncSignedInUser = mutation({
  args: {
    email: v.optional(v.string()),
    name: v.optional(v.string()),
    firstName: v.optional(v.string()),
    lastName: v.optional(v.string()),
    avatarUrl: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) {
      throw new Error("Authentication required.");
    }
    return await upsertUserRecord(ctx, {
      authId: identity.subject,
      email: args.email || identity.email || "",
      name: args.name ?? identity.name,
      firstName: args.firstName,
      lastName: args.lastName,
      avatarUrl: args.avatarUrl ?? identity.pictureUrl,
    });
  },
});
