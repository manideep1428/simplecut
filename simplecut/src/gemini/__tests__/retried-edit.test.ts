import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { FunctionArgs } from "convex/server"
import { handlerFor } from "../../../test/convex-handler"
import { api } from "@convex/_generated/api"
import { expect, it, spyOn } from "bun:test"
import { setBavkTokenSource } from "@/lib/bavk-client"
import { EditorCore } from "@/core"
import { storageService } from "@/services/storage/service"
import type { TProject } from "@/project/types"
import { mediaTimeFromSeconds, ZERO_MEDIA_TIME } from "@/wasm"
import { startEditJob, updateEditJob } from "@convex/editJobs"
import type { MutationCtx } from "@convex/_generated/server"
import type { Doc } from "@convex/_generated/dataModel"
import { useGeminiChatStore } from "../chat-store"
import { createLiveEditJobSync, retryLastTurn, sendDraft, syncEditJobToChatAndTimeline } from "../chat-actions"
import * as convexAuth from "@/lib/convex"
import * as editJobs from "../edit-jobs"
import { parseEditJobToolCalls, startAndStreamBackgroundEditJob, startBackgroundEditJob } from "../edit-jobs"
import { DEFAULT_GEMINI_MODEL } from "../constants"
import { applyTimelinePlugin, captureEditTimeline } from "../timeline-plugins"
import { getElementKeyframes } from "@/animation/keyframe-query"
import { resolveEffectiveAudioGain } from "@/timeline/audio-state"

type EditRequest = Parameters<typeof startBackgroundEditJob>[0]
interface Fixture {
  body: EditRequest
  project: TProject
  reload: (project: TProject) => EditorCore
  saved: () => TProject
  counters: () => number[]
  completedIds: () => string[] | undefined
  disconnect: () => void
  resumeModel: () => void
}

async function withEditWorker(mode: "json" | "sse" | "plugins", exercise: (f: Fixture) => Promise<void>) {
  const originalFetch = globalThis.fetch
  const cwd = process.cwd()
  const temp = mkdtempSync(join(tmpdir(), "edit-reload-"))
  const mocks: Array<{ mockRestore(): void }> = []
  const backendModule = (name: string) =>
    import(new URL("../../../../bavk/" + name + ".ts", import.meta.url).href)
  let savedProject: TProject
  const saves = spyOn(storageService, "saveProject").mockImplementation(
    async ({ project }) => {
      savedProject = structuredClone(project)
    }
  )
  const editor = EditorCore.getInstance()
  editor.save.stop()
  let job: Doc<"editJobs">
  // Only the database adapter and network are simulated. The claim, retry,
  // timeline command, project snapshot, and replay use production code.
  const ctx = {
    auth: { getUserIdentity: async () => ({ subject: "owner" }) },
    db: {
      query: () => ({ withIndex: () => ({ unique: () => job ?? null }) }),
      insert: (_table: string, value: Doc<"editJobs">) => {
        job = { ...value, _id: "job-row" as Doc<"editJobs">["_id"] }
        return job._id
      },
      get: () => job,
      patch: (_id: string, patch: Partial<Doc<"editJobs">>) =>
        Object.assign(job, patch),
    },
  } as unknown as MutationCtx
  let resumeModel!: () => void
  const reconnected = new Promise<void>(resolve => { resumeModel = resolve })
  let disconnect = () => {}
  try {
    const projectId = await editor.project.createNewProject({
      name: "Retry fixture",
    })
    const project = savedProject!
    const scene = project.scenes[0]!
    scene.tracks.main.elements.push({
      type: "video",
      id: "clip",
      mediaId: "media",
      name: "Clip",
      startTime: ZERO_MEDIA_TIME,
      trimStart: ZERO_MEDIA_TIME,
      trimEnd: ZERO_MEDIA_TIME,
      duration: mediaTimeFromSeconds({ seconds: 5 }),
      params: {
        "transform.positionX": 0,
        "transform.positionY": 0,
        "transform.scaleX": 1,
        "transform.scaleY": 1,
        "transform.rotate": 0,
        opacity: 1,
      },
    })

    let attempts = 0
    let workers = 0
    // Run the real Hono worker with an isolated media directory. Only Convex
    // transport, model responses and the project storage adapter are in memory.
    process.chdir(temp)
    setBavkTokenSource(async () => "reload-test-token")
    const convex = await backendModule("convex-client")
    const studio = await backendModule("gemini-studio")
    const vertex = await backendModule("gemini-veo-client")
    const { app } = await backendModule("index")
    if (mode === "plugins") {
      const { initAgentExtensions } = await backendModule("agent-plugins")
      const { INSTALLED_PLUGINS } = await backendModule("plugins/index")
      initAgentExtensions({ plugins: INSTALLED_PLUGINS })
    }
    let modelRounds = 0
    const modelClient = {
      models: {
        async *generateContentStream() {
          const round = modelRounds++ - 1
          if (round < 0) {
            const steps = mode === "plugins"
              ? [{ tool: "animate_clip_zoom", skills: ["punch-in"] }, { tool: "mix_clip_audio", skills: ["audio-ducking"] }]
              : Array.from({ length: mode === "sse" ? 2 : 1 }, () => ({ tool: "edit_timeline_timing", skills: [] }))
            yield { candidates: [{ content: { parts: [{ functionCall: { name: "plan_edit", args: { steps } } }] } }] }
            return
          }
          if (mode === "plugins") {
            const part = [
              { functionCall: { name: "animate_clip_zoom", args: { motion: "punch_in", startSeconds: 1, durationSeconds: 1 } } },
              { functionCall: { name: "mix_clip_audio", args: { operation: "duck", source: "audio", startSeconds: 1, durationSeconds: 2 } } },
            ][round] ?? { text: "Zoom and music dip prepared." }
            yield { candidates: [{ content: { parts: [part] } }] }
            return
          }
          if (mode === "sse" && round === 1) await reconnected
          const split = round === 0 || (mode === "sse" && round === 1)
          const part = split ? {
            functionCall: { name: "edit_timeline_timing",
              args: { operation: "split", splitSeconds: round === 0 ? 2 : 4, clipIndex: round + 1 } },
          } : { text: "Split complete." }
          yield { candidates: [{ content: { parts: [part] } }] }
        },
      },
    }
    mocks.push(
      spyOn(studio, "getGeminiClient").mockReturnValue(modelClient),
      spyOn(studio, "hasGeminiCredentials").mockReturnValue(true),
      spyOn(vertex, "getServiceAccountPath").mockReturnValue(null),
      spyOn(vertex, "getGoogleGenAiClient").mockReturnValue(modelClient),
      spyOn(convex, "getBavkConvexClientForUser").mockReturnValue({
        query: async () => ({ authId: "owner", email: "owner@example.com" }),
      }),
      spyOn(convex, "convexGetActiveUserSkill").mockResolvedValue(null),
      spyOn(convex, "convexGetProjectOwner").mockResolvedValue("owner"),
      spyOn(convex, "convexListMediaRecords").mockResolvedValue([]),
      spyOn(convex, "convexListProjectMediaJobs").mockResolvedValue([]),
      spyOn(convex, "convexStartEditJob").mockImplementation(
        (
          _token: string,
          args: FunctionArgs<typeof api.editJobs.startEditJob>
        ) => handlerFor(startEditJob, api.editJobs.startEditJob)(ctx, args)
      ),
      spyOn(convex, "convexUpdateEditJob").mockImplementation(
        (args: FunctionArgs<typeof api.editJobs.updateEditJob>) => {
          if (args.stage === "preparing") workers++
          return handlerFor(updateEditJob, api.editJobs.updateEditJob)(
            ctx,
            args
          )
        }
      )
    )
    globalThis.fetch = (async (url, init) => {
      if (new URL(String(url)).pathname !== "/api/gemini/edit-jobs/start")
        throw new Error("Unexpected network call")
      attempts++
      const headers = new Headers(init?.headers)
      expect(headers.get("authorization")).toBe("Bearer reload-test-token")
      expect(headers.has("x-bavk-internal-secret")).toBe(false)
      const response = await app.request(String(url), init)
      if (attempts === 1 && response.status === 202)
        throw new TypeError("Lost response after commit")
      if (mode === "sse" && attempts === 1) {
        const reader = response.body!.getReader()
        disconnect = () => { void reader.cancel() }
        return new Response(new ReadableStream<Uint8Array>({
          async pull(controller) {
            const item = await reader.read()
            if (item.done) controller.close()
            else controller.enqueue(item.value)
          },
        }), { headers: response.headers })
      }
      return response
    }) as typeof fetch
    const body: EditRequest = {
      jobId: "retried-edit-" + mode,
      userMessageId: "u",
      modelMessageId: "m",
      text: mode === "sse" ? "Split at two and four seconds" : "Split at two seconds",
      projectId,
      thinkingLevel: "medium",
      model: DEFAULT_GEMINI_MODEL,
      attachments: [],
      usePersonalStyle: false,
    }
    function reload(snapshot: TProject) {
      EditorCore.reset()
      const fresh = EditorCore.getInstance()
      fresh.save.stop()
      fresh.project.setActiveProject({ project: structuredClone(snapshot) })
      fresh.scenes.initializeScenes({ scenes: structuredClone(snapshot.scenes), currentSceneId: scene.id })
      mocks.push(spyOn(fresh.project, "getIsLoading").mockReturnValue(false))
      return fresh
    }
    useGeminiChatStore.getState().switchProjectConversation({ projectId })
    await exercise({ body, project, reload, saved: () => savedProject, counters: () => [attempts, workers],
      completedIds: () => saves.mock.calls.at(-1)?.[0].completedEditJobIds, disconnect: () => disconnect(), resumeModel })
  } finally {
    resumeModel()
    globalThis.fetch = originalFetch
    for (const mock of mocks) mock.mockRestore()
    process.chdir(cwd)
    rmSync(temp, { recursive: true, force: true })
    setBavkTokenSource(null)
    saves.mockRestore()
    EditorCore.reset()
    useGeminiChatStore.setState(useGeminiChatStore.getInitialState(), true)
  }
}

it("send and retry after a failed review reuse the hydrated MP3 and reference ahead of timeline fallback", async () => {
  await withEditWorker("json", async f => {
    f.reload(f.project)
    const store = useGeminiChatStore.getState()
    const prompt = "@2D Animations make into a 2d"
    store.hydrateProjectConversation({
      projectId: f.body.projectId, previousInteractionId: "previous-turn",
      usage: null, clearedAt: 0, updatedAt: Date.now(),
      messages: [
        { id: "a", role: "user", text: "Use this voice and reference", attachments: [
          { id: "mp3", sourceKey: "v", name: "Voice.mp3", fileName: "files/narration", kind: "audio",
            mimeType: "audio/mpeg", sizeBytes: 800, status: "ready", progress: 1 },
          { id: "ref", sourceKey: "r", name: "Ref.mp4", fileName: "bavk-files/video/ref.mp4", kind: "video",
            mimeType: "video/mp4", sizeBytes: 900, status: "ready", progress: 1 },
        ] },
        { id: "b", role: "model", status: "error", error: "Review failed (403)", processingSteps: 1, thoughts: "", text: "" },
      ],
    })
    using auth = spyOn(convexAuth, "syncConvexHttpAuth").mockRejectedValue(new Error("Offline"))
    using start = spyOn(editJobs, "startAndStreamBackgroundEditJob").mockImplementation(async ({ onEvent }) => {
      onEvent({ type: "error", message: "Review failed (403)" })
      return { jobStarted: true, streamedToTerminal: true }
    })
    store.setDraftText(prompt)
    await sendDraft()
    await retryLastTurn()
    expect(start).toHaveBeenCalledTimes(2)
    for (const [{ body }] of start.mock.calls) {
      expect(body.attachments.map(a => a.name)).toEqual(["files/narration", "bavk-files/video/ref.mp4"])
      expect(body.historyTurns).toHaveLength(2)
      expect(body.text).toBe(prompt)
      expect(body.videoFilename).toBeUndefined()
      expect(body.projectId).toBe(f.body.projectId)
    }
  })
})

it("a lost start response and editor reload produce one worker claim and one saved timeline edit", async () => {
  await withEditWorker("json", async f => {
    const completed = await startBackgroundEditJob(f.body)
    expect([...f.counters(), completed.status]).toEqual([2, 1, "completed"])
    EditorCore.reset()
    syncEditJobToChatAndTimeline({ job: completed })
    const editor = f.reload(f.project)
    syncEditJobToChatAndTimeline({ job: completed })
    syncEditJobToChatAndTimeline({ job: completed })
    await editor.project.saveCurrentProject()
    expect(f.saved().scenes[0]!.tracks.main.elements).toHaveLength(2)
    expect(f.saved().appliedEditTools?.[completed.jobId]).toBe(1)
    expect(f.completedIds()).toEqual([completed.jobId])
    const split = spyOn(f.reload(f.saved()).timeline, "splitElements")
    try {
      syncEditJobToChatAndTimeline({ job: completed })
      expect(split).not.toHaveBeenCalled()
    } finally { split.mockRestore() }
  })
}, 60_000)

it("reconnects SSE after tool one and saves both timeline edits exactly once across reload", async () => {
  await withEditWorker("sse", async f => {
    const firstEditor = f.reload(f.project)
    const firstSplit = spyOn(firstEditor.timeline, "splitElements")
    const firstSync = createLiveEditJobSync()
    const displayedTools = () => {
      const message = useGeminiChatStore.getState().messages.find(m => m.id === f.body.modelMessageId)
      return message?.role === "model" ? message.activity?.tools.map(tool => tool.label) : undefined
    }
    const seen: number[] = []
    const stream = { body: f.body, signal: new AbortController().signal }
    try {
      const first = await startAndStreamBackgroundEditJob({ ...stream, onEvent(event) {
        firstSync(event)
        if (event.type === "tool_result") {
          seen.push(event.toolIndex)
          f.disconnect()
        }
      } })
      expect(first.streamedToTerminal).toBe(false)
      expect(seen).toEqual([0])
      expect(displayedTools()).toEqual(["Clip timing"])
      expect(firstSplit).toHaveBeenCalledTimes(1)
      await firstEditor.project.saveCurrentProject()
      expect(f.saved().appliedEditTools?.[f.body.jobId!]).toBe(1)
    } finally { firstSplit.mockRestore() }

    const nextEditor = f.reload(f.saved())
    const secondSplit = spyOn(nextEditor.timeline, "splitElements")
    const nextSync = createLiveEditJobSync()
    let prefixLength = -1
    try {
      const second = await startAndStreamBackgroundEditJob({ ...stream, onEvent(event) {
        nextSync(event)
        if (event.type === "job_started") {
          prefixLength = parseEditJobToolCalls(event.job).length
          f.resumeModel()
        }
        if (event.type === "tool_result") seen.push(event.toolIndex)
      } })
      expect(second.streamedToTerminal).toBe(true)
      expect(second.job?.status).toBe("completed")
      const progress = second.job?.activitySteps ?? []
      expect(progress.some(s => s.step === "Reading your request" && s.at > 0)).toBe(true)
      expect(progress.some(s => s.after === 1)).toBe(true)
      for (const call of parseEditJobToolCalls(second.job!)) {
        expect(call.startedAt!).toBeGreaterThan(0)
        expect(call.completedAt!).toBeGreaterThanOrEqual(call.startedAt!)
      }
      expect(prefixLength).toBe(1)
      expect(seen).toEqual([0, 1])
      expect(displayedTools()).toEqual(["Clip timing", "Clip timing"])
      expect(f.counters()).toEqual([2, 1])
      expect(secondSplit).toHaveBeenCalledTimes(1)
      await nextEditor.project.saveCurrentProject()
      expect(f.completedIds()).toEqual([f.body.jobId!])
      expect(f.saved().appliedEditTools?.[f.body.jobId!]).toBe(2)
      const saved = structuredClone(f.saved())
      const afterReload = f.reload(saved)
      const replay = spyOn(afterReload.timeline, "splitElements")
      try {
        syncEditJobToChatAndTimeline({ job: second.job! })
        expect(displayedTools()).toEqual(["Clip timing", "Clip timing"])
        await afterReload.project.saveCurrentProject()
        expect(replay).not.toHaveBeenCalled()
        expect(f.saved().scenes[0]!.tracks.main.elements).toEqual(saved.scenes[0]!.tracks.main.elements)
        expect(saved.scenes[0]!.tracks.main.elements.map(e => e.startTime).sort((a,b) => a-b))
          .toEqual([0, 2, 4].map(seconds => mediaTimeFromSeconds({ seconds })))
      } finally { replay.mockRestore() }
    } finally { secondSplit.mockRestore() }
  })
}, 60_000)

it("saves server zoom and ducking as separate undoable edits and skips replay after reload", async () => {
  await withEditWorker("plugins", async f => {
    const scene = f.project.scenes[0]!
    const clip = scene.tracks.main.elements[0]!
    clip.params["transform.scaleX"] = 2
    scene.tracks.audio.push({
      type: "audio", id: "music-track", name: "Music", muted: false,
      elements: [{
        id: "music", type: "audio", name: "Music", sourceType: "upload", mediaId: "song",
        params: { volume: -6 }, startTime: mediaTimeFromSeconds({ seconds: 1 }),
        trimStart: ZERO_MEDIA_TIME, trimEnd: ZERO_MEDIA_TIME, duration: mediaTimeFromSeconds({ seconds: 4 }),
      }],
    })
    const editor = f.reload(f.project)
    const timeline = captureEditTimeline(editor, { trackId: scene.tracks.main.id, elementId: clip.id })
    const outcome = await startAndStreamBackgroundEditJob({
      body: { ...f.body, text: "Punch in at 1s and duck the music from 2s to 4s", timeline },
      signal: new AbortController().signal,
      onEvent: createLiveEditJobSync(),
    })
    expect(outcome.job?.status).toBe("completed")
    const calls = parseEditJobToolCalls(outcome.job!)
    expect(calls.map(c => c.toolName)).toEqual(["animate_clip_zoom", "mix_clip_audio"])
    await editor.project.saveCurrentProject()
    const saved = structuredClone(f.saved())
    expect(saved.appliedEditTools?.[f.body.jobId!]).toBe(2)
    const tracks = saved.scenes[0]!.tracks
    const keys = getElementKeyframes({ animations: tracks.main.elements[0]!.animations })
    for (const [axis, base] of [["X", 2], ["Y", 1]] as const) {
      expect(keys.filter(k => k.propertyPath === "transform.scale" + axis).map(k => k.value))
        .toEqual([base, base * 1.25, base * 1.25, base])
    }
    const music = tracks.audio[0]!.elements[0]!
    expect(getElementKeyframes({ animations: music.animations }).map(k => k.value)).toEqual([-6, -18, -18, -6])
    expect(resolveEffectiveAudioGain({ element: music, localTime: 2 })).toBeCloseTo(10 ** (-18 / 20))
    editor.command.undo()
    const undone = editor.scenes.getActiveScene().tracks
    expect(getElementKeyframes({ animations: undone.audio[0]!.elements[0]!.animations })).toHaveLength(0)
    expect(getElementKeyframes({ animations: undone.main.elements[0]!.animations })).toHaveLength(8)
    const restored = f.reload(saved)
    const replay = spyOn(restored.timeline, "upsertKeyframes")
    try {
      syncEditJobToChatAndTimeline({ job: outcome.job! })
      await restored.project.saveCurrentProject()
      expect(f.saved().scenes[0]!.tracks).toEqual(tracks)
      expect(replay).not.toHaveBeenCalled()
    } finally { replay.mockRestore() }

    const plan = calls[0]!.result
    const other = { ...structuredClone(scene), id: "other", isMain: false }
    restored.scenes.initializeScenes({ scenes: [structuredClone(scene), other], currentSceneId: other.id })
    expect(applyTimelinePlugin(restored, "animate_clip_zoom", plan)).toBe(false)
    expect(restored.scenes.getActiveScene().tracks.main.elements[0]!.animations).toBeUndefined()
    await restored.scenes.switchToScene({ sceneId: scene.id })
    expect(() => applyTimelinePlugin(restored, "animate_clip_zoom", {
      ...plan, points: [{ seconds: 1, value: 1 }, { seconds: 2, value: 99 }],
    })).toThrow("limits")
    clip.mediaId = "replacement"
    expect(() => applyTimelinePlugin(f.reload(f.project), "animate_clip_zoom", plan)).toThrow("clip changed")
    clip.mediaId = "media"
    clip.startTime = mediaTimeFromSeconds({ seconds: 3 })
    expect(() => applyTimelinePlugin(f.reload(f.project), "animate_clip_zoom", plan)).toThrow("clip changed")
    scene.tracks.main.elements = []
    expect(() => applyTimelinePlugin(f.reload(f.project), "animate_clip_zoom", plan)).toThrow("clip changed")
  })
}, 60_000)
