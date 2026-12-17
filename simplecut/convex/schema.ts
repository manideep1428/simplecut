import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const editActivitySteps = v.array(v.object({
  at: v.number(),
  after: v.number(),
  step: v.string(),
  detail: v.optional(v.string()),
}));

// Projects are split in two tables so the projects list only reads the small
// metadata rows, and the full timeline is loaded only when a project opens.
export default defineSchema({
  users: defineTable({
    authId: v.string(),
    email: v.string(),
    name: v.optional(v.string()),
    firstName: v.optional(v.string()),
    lastName: v.optional(v.string()),
    avatarUrl: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_authId", ["authId"])
    .index("by_email", ["email"]),

  backendMedia: defineTable({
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
  })
    .index("by_recordId", ["recordId"])
    .index("by_ownerId", ["ownerId"])
    .index("by_projectId", ["projectId"])
    .index("by_project_media", ["projectId", "mediaId"]),

  mediaJobs: defineTable({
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
  })
    .index("by_jobId", ["jobId"])
    .index("by_ownerId", ["ownerId"])
    .index("by_project_media", ["projectId", "mediaId"])
    .index("by_projectId", ["projectId"]),

  transformJobs: defineTable({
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
  })
    .index("by_jobId", ["jobId"])
    .index("by_ownerId", ["ownerId"])
    .index("by_projectId", ["projectId"]),

  projects: defineTable({
    projectId: v.string(),
    ownerId: v.optional(v.string()),
    ownerEmail: v.optional(v.string()),
    name: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
    duration: v.number(),
    // Small JPEG data URL shown on the project card.
    thumbnail: v.optional(v.string()),
  })
    .index("by_projectId", ["projectId"])
    .index("by_ownerId", ["ownerId"]),

  projectData: defineTable({
    projectId: v.string(),
    ownerId: v.optional(v.string()),
    // The serialized project (scenes, tracks, settings) as JSON. Stored as a
    // string because timelines can nest deeper than Convex's 16-level limit
    // for document fields.
    data: v.string(),
  })
    .index("by_projectId", ["projectId"])
    .index("by_ownerId", ["ownerId"]),

  userOnboarding: defineTable({
    ownerId: v.string(),
    status: v.union(
      v.literal("pending"),
      v.literal("learning"),
      v.literal("completed"),
      v.literal("skipped"),
    ),
    activeSkillId: v.optional(v.string()),
    updatedAt: v.number(),
  }).index("by_ownerId", ["ownerId"]),

  styleJobs: defineTable({
    jobId: v.string(),
    ownerId: v.string(),
    status: v.union(
      v.literal("queued"),
      v.literal("running"),
      v.literal("completed"),
      v.literal("failed"),
    ),
    stage: v.string(),
    message: v.string(),
    progress: v.number(),
    videoCount: v.number(),
    videoNames: v.array(v.string()),
    sourceVideos: v.optional(
      v.array(
        v.object({
          storageKey: v.string(),
          fileName: v.string(),
          mimeType: v.string(),
          sizeBytes: v.number(),
          durationSeconds: v.optional(v.number()),
          cdnUrl: v.optional(v.string()),
        }),
      ),
    ),
    attemptCount: v.optional(v.number()),
    userNotes: v.optional(v.string()),
    resultSkillId: v.optional(v.string()),
    resultSkillName: v.optional(v.string()),
    error: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_ownerId", ["ownerId"])
    .index("by_jobId", ["jobId"]),

  userSkills: defineTable({
    skillId: v.string(),
    ownerId: v.string(),
    name: v.string(),
    description: v.string(),
    instructions: v.string(),
    triggers: v.array(v.string()),
    styleProfile: v.object({
      pacing: v.string(),
      colorAndLook: v.string(),
      captionStyle: v.string(),
      audioAndSfx: v.string(),
      motionAndTransitions: v.string(),
      storyStructure: v.string(),
      recommendedBuiltInSkills: v.array(v.string()),
      signatureRules: v.array(v.string()),
      avoidRules: v.array(v.string()),
    }),
    sourceVideos: v.array(
      v.object({
        storageKey: v.string(),
        fileName: v.string(),
        mimeType: v.string(),
        sizeBytes: v.number(),
        durationSeconds: v.optional(v.number()),
        cdnUrl: v.optional(v.string()),
        videoSummary: v.optional(v.string()),
      }),
    ),
    userNotes: v.optional(v.string()),
    isActive: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_ownerId", ["ownerId"])
    .index("by_skillId", ["skillId"])
    .index("by_owner_active", ["ownerId", "isActive"]),

  editJobs: defineTable({
    workflowInput: v.optional(v.string()),
    workerKey: v.optional(v.string()),
    jobId: v.string(),
    ownerId: v.string(),
    projectId: v.string(),
    userMessageId: v.string(),
    modelMessageId: v.string(),
    prompt: v.string(),
    model: v.optional(v.string()),
    status: v.union(
      v.literal("queued"),
      v.literal("running"),
      v.literal("completed"),
      v.literal("failed"),
      v.literal("stopped"),
    ),
    stage: v.string(),
    step: v.string(),
    detail: v.optional(v.string()),
    progress: v.number(),
    thoughts: v.optional(v.string()),
    text: v.optional(v.string()),
    processingSteps: v.optional(v.number()),
    activitySteps: v.optional(editActivitySteps),
    toolCallsJson: v.optional(v.string()),
    interactionId: v.optional(v.string()),
    usageJson: v.optional(v.string()),
    error: v.optional(v.string()),
    stopRequestedByUser: v.optional(v.boolean()),
    appliedToTimeline: v.optional(v.boolean()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_status_updated", ["status", "updatedAt"])
    .index("by_jobId", ["jobId"])
    .index("by_ownerId", ["ownerId"])
    .index("by_owner_project", ["ownerId", "projectId"])
    .index("by_projectId", ["projectId"]),

  projectChats: defineTable({
    ownerId: v.string(),
    projectId: v.string(),
    messagesJson: v.string(),
    previousInteractionId: v.optional(v.string()),
    usageJson: v.optional(v.string()),
    clearedAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_owner_project", ["ownerId", "projectId"])
    .index("by_projectId", ["projectId"]),
});
