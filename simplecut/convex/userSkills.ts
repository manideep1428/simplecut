import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getAuthenticatedIdentity, requireAuthenticatedUser } from "./auth";

const MAX_VIDEO_BYTES = 100 * 1024 * 1024; // 100 MB per reference clip
const MIN_SOURCE_VIDEOS = 1;
const MAX_SOURCE_VIDEOS = 10;

const styleProfileValidator = v.object({
  pacing: v.string(),
  colorAndLook: v.string(),
  captionStyle: v.string(),
  audioAndSfx: v.string(),
  motionAndTransitions: v.string(),
  storyStructure: v.string(),
  recommendedBuiltInSkills: v.array(v.string()),
  signatureRules: v.array(v.string()),
  avoidRules: v.array(v.string()),
});

const sourceVideoValidator = v.object({
  storageKey: v.string(),
  fileName: v.string(),
  mimeType: v.string(),
  sizeBytes: v.number(),
  durationSeconds: v.optional(v.number()),
  cdnUrl: v.optional(v.string()),
  videoSummary: v.optional(v.string()),
});

function validateSourceVideos(
  videos: Array<{ storageKey: string; fileName: string; mimeType: string; sizeBytes: number }>,
  ownerId: string,
) {
  if (videos.length < MIN_SOURCE_VIDEOS || videos.length > MAX_SOURCE_VIDEOS) {
    throw new Error(`Please provide between ${MIN_SOURCE_VIDEOS} and ${MAX_SOURCE_VIDEOS} reference videos.`);
  }
  const prefix = "users/" + ownerId.replace(/[^a-zA-Z0-9_-]/g, "_") + "/onboarding/style-samples/";
  for (const video of videos) {
    if (!Number.isSafeInteger(video.sizeBytes) || video.sizeBytes <= 0 || video.sizeBytes > MAX_VIDEO_BYTES) {
      throw new Error("Reference videos must be nonempty and no larger than 100 MB.");
    }
    const mime = video.mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
    // Older browsers sometimes stored an opaque MIME type for a valid video.
    const hasVideoExtension = /\.(mp4|mov|webm|m4v|mpeg|mpg|avi|flv|wmv|mkv|3gp)$/i.test(video.fileName);
    if (!video.fileName.trim() || (!/^video\/.+/.test(mime) &&
        !((!mime || mime === "application/octet-stream") && hasVideoExtension))) {
      throw new Error("Only videos can be used as style references.");
    }
    if (!video.storageKey.startsWith(prefix) || video.storageKey.includes("..") || video.storageKey.includes("\\")) {
      throw new Error("This reference video does not belong to your account.");
    }
  }
}

function createUserSkillId(): string {
  return `user-style-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function clampString(value: string, fieldName: string, min: number, max: number): string {
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) {
    throw new Error(`${fieldName} must be between ${min} and ${max} characters.`);
  }
  return trimmed;
}

export const getOnboardingState = query({
  args: {},
  handler: async (ctx) => {
    // An absent session differs from a signed-in user with pending onboarding.
    const identity = await getAuthenticatedIdentity(ctx);
    if (!identity) return null;
    const onboarding = await ctx.db
      .query("userOnboarding")
      .withIndex("by_ownerId", (q) => q.eq("ownerId", identity.subject))
      .unique();

    const skills = await ctx.db
      .query("userSkills")
      .withIndex("by_ownerId", (q) => q.eq("ownerId", identity.subject))
      .collect();

    const sortedSkills = [...skills].sort((a, b) => {
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });

    const activeSkill = sortedSkills.find((skill) => skill.isActive) ?? null;
    const status = onboarding
      ? onboarding.status
      : sortedSkills.length > 0
        ? "completed"
        : "pending";

    return {
      ownerId: identity.subject,
      status,
      activeSkillId: activeSkill?.skillId ?? onboarding?.activeSkillId ?? null,
      activeSkill,
      skillsCount: sortedSkills.length,
      skills: sortedSkills,
      updatedAt: onboarding?.updatedAt ?? null,
    };
  },
});

export const listMine = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireAuthenticatedUser(ctx);
    const skills = await ctx.db
      .query("userSkills")
      .withIndex("by_ownerId", (q) => q.eq("ownerId", user.userId))
      .collect();

    return [...skills].sort((a, b) => {
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });
  },
});

export const getActiveForUser = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireAuthenticatedUser(ctx);
    const active = await ctx.db
      .query("userSkills")
      .withIndex("by_owner_active", (q) =>
        q.eq("ownerId", user.userId).eq("isActive", true),
      )
      .first();

    return active ?? null;
  },
});

export const saveGeneratedSkill = mutation({
  args: {
    skillId: v.optional(v.string()),
    jobId: v.optional(v.string()),
    name: v.string(),
    description: v.string(),
    instructions: v.string(),
    triggers: v.array(v.string()),
    styleProfile: styleProfileValidator,
    sourceVideos: v.array(sourceVideoValidator),
    userNotes: v.optional(v.string()),
    activate: v.optional(v.boolean()),
    expectedUpdatedAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const user = await requireAuthenticatedUser(ctx);

    const name = clampString(args.name, "Skill name", 1, 80);
    const description = clampString(args.description, "Description", 1, 500);
    const instructions = clampString(args.instructions, "Instructions", 1, 12000);

    validateSourceVideos(args.sourceVideos, user.userId);

    const now = Date.now();
    const shouldActivate = args.activate === true;
    const requestedSkillId = args.skillId?.trim();
    const existing = requestedSkillId
      ? await ctx.db
          .query("userSkills")
          .withIndex("by_skillId", (q) => q.eq("skillId", requestedSkillId))
          .unique()
      : null;

    if (existing && existing.ownerId !== user.userId) {
      throw new Error("Skill not found.");
    }

    if (args.expectedUpdatedAt !== undefined && existing?.updatedAt !== args.expectedUpdatedAt) {
      throw new Error("This style changed during analysis. Please reload and try again.");
    }

    if (shouldActivate) {
      const currentActive = await ctx.db
        .query("userSkills")
        .withIndex("by_owner_active", (q) =>
          q.eq("ownerId", user.userId).eq("isActive", true),
        )
        .collect();
      for (const item of currentActive) {
        if (!existing || item._id !== existing._id) {
          await ctx.db.patch(item._id, { isActive: false, updatedAt: now });
        }
      }
    }

    const resolvedSkillId = existing?.skillId ?? requestedSkillId ?? createUserSkillId();
    const cleanedTriggers = args.triggers
      .map((trigger) => trigger.trim())
      .filter((trigger) => trigger.length > 0)
      .slice(0, 20);
    const cleanedNotes = args.userNotes?.trim()
      ? args.userNotes.trim().slice(0, 2000)
      : undefined;

    if (existing) {
      await ctx.db.patch(existing._id, {
        name,
        description,
        instructions,
        triggers: cleanedTriggers,
        styleProfile: args.styleProfile,
        sourceVideos: args.sourceVideos,
        userNotes: cleanedNotes,
        isActive: shouldActivate,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("userSkills", {
        skillId: resolvedSkillId,
        ownerId: user.userId,
        name,
        description,
        instructions,
        triggers: cleanedTriggers,
        styleProfile: args.styleProfile,
        sourceVideos: args.sourceVideos,
        userNotes: cleanedNotes,
        isActive: shouldActivate,
        createdAt: now,
        updatedAt: now,
      });
    }

    const onboarding = await ctx.db
      .query("userOnboarding")
      .withIndex("by_ownerId", (q) => q.eq("ownerId", user.userId))
      .unique();

    if (onboarding) {
      await ctx.db.patch(onboarding._id, {
        status: "completed",
        activeSkillId: shouldActivate
          ? resolvedSkillId
          : onboarding.activeSkillId === resolvedSkillId ? undefined : onboarding.activeSkillId,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("userOnboarding", {
        ownerId: user.userId,
        status: "completed",
        activeSkillId: shouldActivate ? resolvedSkillId : undefined,
        updatedAt: now,
      });
    }

    if (args.jobId?.trim()) {
      const targetJob = await ctx.db
        .query("styleJobs")
        .withIndex("by_jobId", (q) => q.eq("jobId", args.jobId!.trim()))
        .unique();
      if (targetJob && targetJob.ownerId === user.userId) {
        await ctx.db.patch(targetJob._id, {
          status: "completed",
          stage: "completed",
          message: `Personal skill "${name}" saved. Type @ to use it in chat.`,
          progress: 100,
          resultSkillId: resolvedSkillId,
          resultSkillName: name,
          error: undefined,
          updatedAt: now,
        });
      }
    }

    return { skillId: resolvedSkillId, ownerId: user.userId };
  },
});

export const updateMySkill = mutation({
  args: {
    skillId: v.string(),
    name: v.optional(v.string()),
    description: v.optional(v.string()),
    instructions: v.optional(v.string()),
    triggers: v.optional(v.array(v.string())),
    styleProfile: v.optional(styleProfileValidator),
    isActive: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const user = await requireAuthenticatedUser(ctx);
    const existing = await ctx.db
      .query("userSkills")
      .withIndex("by_skillId", (q) => q.eq("skillId", args.skillId))
      .unique();

    if (!existing || existing.ownerId !== user.userId) {
      throw new Error("Skill not found.");
    }

    const now = Date.now();
    const patch: {
      name?: string;
      description?: string;
      instructions?: string;
      triggers?: string[];
      styleProfile?: typeof args.styleProfile;
      isActive?: boolean;
      updatedAt: number;
    } = { updatedAt: now };

    if (args.name !== undefined) {
      patch.name = clampString(args.name, "Skill name", 1, 80);
    }
    if (args.description !== undefined) {
      patch.description = clampString(args.description, "Description", 1, 500);
    }
    if (args.instructions !== undefined) {
      patch.instructions = clampString(args.instructions, "Instructions", 1, 12000);
    }
    if (args.triggers !== undefined) {
      patch.triggers = args.triggers
        .map((trigger) => trigger.trim())
        .filter((trigger) => trigger.length > 0)
        .slice(0, 20);
    }
    if (args.styleProfile !== undefined) {
      patch.styleProfile = args.styleProfile;
    }
    if (args.isActive !== undefined) {
      patch.isActive = args.isActive;
      if (args.isActive) {
        const activeRows = await ctx.db
          .query("userSkills")
          .withIndex("by_owner_active", (q) =>
            q.eq("ownerId", user.userId).eq("isActive", true),
          )
          .collect();
        for (const row of activeRows) {
          if (row._id !== existing._id) {
            await ctx.db.patch(row._id, { isActive: false, updatedAt: now });
          }
        }
      }
    }

    await ctx.db.patch(existing._id, patch);

    if (args.isActive !== undefined) {
      const onboarding = await ctx.db
        .query("userOnboarding")
        .withIndex("by_ownerId", (q) => q.eq("ownerId", user.userId))
        .unique();
      const nextActiveSkillId = args.isActive ? existing.skillId : undefined;
      if (onboarding) {
        if (args.isActive || onboarding.activeSkillId === existing.skillId) {
          await ctx.db.patch(onboarding._id, {
            activeSkillId: nextActiveSkillId,
            updatedAt: now,
          });
        }
      } else {
        await ctx.db.insert("userOnboarding", {
          ownerId: user.userId,
          status: "completed",
          activeSkillId: nextActiveSkillId,
          updatedAt: now,
        });
      }
    }

    return { skillId: existing.skillId };
  },
});

export const setActiveSkill = mutation({
  args: {
    skillId: v.union(v.string(), v.null()),
  },
  handler: async (ctx, args) => {
    const user = await requireAuthenticatedUser(ctx);
    const now = Date.now();

    let targetId: string | undefined;
    if (args.skillId !== null) {
      const target = await ctx.db
        .query("userSkills")
        .withIndex("by_skillId", (q) => q.eq("skillId", args.skillId!))
        .unique();
      if (!target || target.ownerId !== user.userId) {
        throw new Error("Skill not found.");
      }
      targetId = target.skillId;
    }

    const mine = await ctx.db
      .query("userSkills")
      .withIndex("by_ownerId", (q) => q.eq("ownerId", user.userId))
      .collect();

    for (const skill of mine) {
      const shouldBeActive = targetId !== undefined && skill.skillId === targetId;
      if (skill.isActive !== shouldBeActive) {
        await ctx.db.patch(skill._id, { isActive: shouldBeActive, updatedAt: now });
      }
    }

    const onboarding = await ctx.db
      .query("userOnboarding")
      .withIndex("by_ownerId", (q) => q.eq("ownerId", user.userId))
      .unique();

    if (onboarding) {
      await ctx.db.patch(onboarding._id, {
        status: targetId ? "completed" : onboarding.status,
        activeSkillId: targetId,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("userOnboarding", {
        ownerId: user.userId,
        status: "completed",
        activeSkillId: targetId,
        updatedAt: now,
      });
    }

    return { activeSkillId: targetId ?? null };
  },
});

export const skipOnboarding = mutation({
  args: {},
  handler: async (ctx) => {
    const user = await requireAuthenticatedUser(ctx);
    const now = Date.now();
    const onboarding = await ctx.db
      .query("userOnboarding")
      .withIndex("by_ownerId", (q) => q.eq("ownerId", user.userId))
      .unique();

    if (onboarding) {
      await ctx.db.patch(onboarding._id, {
        status: onboarding.status === "completed" ? "completed" : "skipped",
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("userOnboarding", {
        ownerId: user.userId,
        status: "skipped",
        updatedAt: now,
      });
    }

    return { status: "skipped" as const };
  },
});

export const deleteMySkill = mutation({
  args: {
    skillId: v.string(),
  },
  handler: async (ctx, args) => {
    const user = await requireAuthenticatedUser(ctx);
    const existing = await ctx.db
      .query("userSkills")
      .withIndex("by_skillId", (q) => q.eq("skillId", args.skillId))
      .unique();

    if (!existing || existing.ownerId !== user.userId) {
      throw new Error("Skill not found.");
    }

    await ctx.db.delete(existing._id);

    const onboarding = await ctx.db
      .query("userOnboarding")
      .withIndex("by_ownerId", (q) => q.eq("ownerId", user.userId))
      .unique();

    if (onboarding && onboarding.activeSkillId === existing.skillId) {
      await ctx.db.patch(onboarding._id, {
        activeSkillId: undefined,
        updatedAt: Date.now(),
      });
    }

    return { deleted: true, skillId: existing.skillId };
  },
});

export const getLatestStyleJob = query({
  args: {},
  handler: async (ctx) => {
    const identity = await getAuthenticatedIdentity(ctx);
    if (!identity) return null;
    const jobs = await ctx.db
      .query("styleJobs")
      .withIndex("by_ownerId", (q) => q.eq("ownerId", identity.subject))
      .collect();
    if (jobs.length === 0) return null;
    return [...jobs].sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;
  },
});

export const listMyStyleJobs = query({
  args: {},
  handler: async (ctx) => {
    const identity = await getAuthenticatedIdentity(ctx);
    if (!identity) return [];
    const jobs = await ctx.db
      .query("styleJobs")
      .withIndex("by_ownerId", (q) => q.eq("ownerId", identity.subject))
      .collect();
    return [...jobs].sort((a, b) => b.createdAt - a.createdAt).slice(0, 8);
  },
});

export const startStyleLearningJob = mutation({
  args: {
    jobId: v.optional(v.string()),
    sourceVideos: v.array(sourceVideoValidator),
    userNotes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireAuthenticatedUser(ctx);
    validateSourceVideos(args.sourceVideos, user.userId);

    const now = Date.now();
    const resolvedJobId =
      args.jobId?.trim() ||
      `style-job-${now}-${Math.random().toString(36).slice(2, 8)}`;

    await ctx.db.insert("styleJobs", {
      jobId: resolvedJobId,
      ownerId: user.userId,
      status: "queued",
      stage: "queued",
      message: `Preparing ${args.sourceVideos.length} reference video${args.sourceVideos.length === 1 ? "" : "s"}...`,
      progress: 5,
      videoCount: args.sourceVideos.length,
      videoNames: args.sourceVideos.map((v) => v.fileName),
      sourceVideos: args.sourceVideos.map((v) => ({
        storageKey: v.storageKey,
        fileName: v.fileName,
        mimeType: v.mimeType,
        sizeBytes: v.sizeBytes,
        ...(v.durationSeconds !== undefined ? { durationSeconds: v.durationSeconds } : {}),
        ...(v.cdnUrl !== undefined ? { cdnUrl: v.cdnUrl } : {}),
      })),
      attemptCount: 1,
      ...(args.userNotes?.trim()
        ? { userNotes: args.userNotes.trim().slice(0, 2000) }
        : {}),
      createdAt: now,
      updatedAt: now,
    });

    const onboarding = await ctx.db
      .query("userOnboarding")
      .withIndex("by_ownerId", (q) => q.eq("ownerId", user.userId))
      .unique();

    if (onboarding) {
      await ctx.db.patch(onboarding._id, {
        status: onboarding.status === "completed" ? "completed" : "learning",
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("userOnboarding", {
        ownerId: user.userId,
        status: "learning",
        updatedAt: now,
      });
    }

    return { jobId: resolvedJobId };
  },
});

export const updateStyleLearningJob = mutation({
  args: {
    jobId: v.string(),
    status: v.optional(
      v.union(
        v.literal("queued"),
        v.literal("running"),
        v.literal("completed"),
        v.literal("failed"),
      ),
    ),
    stage: v.optional(v.string()),
    message: v.optional(v.string()),
    progress: v.optional(v.number()),
    resultSkillId: v.optional(v.string()),
    resultSkillName: v.optional(v.string()),
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireAuthenticatedUser(ctx);
    const existing = await ctx.db
      .query("styleJobs")
      .withIndex("by_jobId", (q) => q.eq("jobId", args.jobId))
      .unique();

    if (!existing || existing.ownerId !== user.userId) {
      throw new Error("Style job not found.");
    }

    await ctx.db.patch(existing._id, {
      ...(args.status !== undefined ? { status: args.status } : {}),
      ...(args.stage !== undefined ? { stage: args.stage } : {}),
      ...(args.message !== undefined ? { message: args.message.slice(0, 500) } : {}),
      ...(args.progress !== undefined
        ? { progress: Math.max(0, Math.min(100, Math.round(args.progress))) }
        : {}),
      ...(args.resultSkillId !== undefined
        ? { resultSkillId: args.resultSkillId }
        : {}),
      ...(args.resultSkillName !== undefined
        ? { resultSkillName: args.resultSkillName }
        : {}),
      ...(args.error !== undefined ? { error: args.error.slice(0, 1000) } : {}),
      updatedAt: Date.now(),
    });

    return { jobId: existing.jobId };
  },
});

export const retryStyleLearningJob = mutation({
  args: {
    jobId: v.string(),
  },
  handler: async (ctx, args) => {
    const user = await requireAuthenticatedUser(ctx);
    const existing = await ctx.db
      .query("styleJobs")
      .withIndex("by_jobId", (q) => q.eq("jobId", args.jobId))
      .unique();

    if (!existing || existing.ownerId !== user.userId) {
      throw new Error("Could not find that learning job.");
    }

    if (
      !existing.sourceVideos ||
      existing.sourceVideos.length < MIN_SOURCE_VIDEOS
    ) {
      throw new Error(
        "Your previous clips aren't attached to this job. Please upload your clips again.",
      );
    }

    const now = Date.now();
    validateSourceVideos(existing.sourceVideos, user.userId);
    const nextAttempt = (existing.attemptCount ?? 1) + 1;
    await ctx.db.patch(existing._id, {
      status: "queued",
      stage: "queued",
      message: `Retrying style analysis (attempt ${nextAttempt}) using your saved clips...`,
      progress: 8,
      attemptCount: nextAttempt,
      error: undefined,
      updatedAt: now,
    });

    return {
      jobId: existing.jobId,
      sourceVideos: existing.sourceVideos,
      userNotes: existing.userNotes,
      attemptCount: nextAttempt,
    };
  },
});
