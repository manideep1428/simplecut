import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { EditorCore } from "@/core";
import { setBavkTokenSource } from "@/lib/bavk-client";
import * as mediabunny from "@/media/mediabunny";
import { storageService } from "@/services/storage/service";
import type { TProject } from "@/project/types";
import { syncEditJobToChatAndTimeline } from "../chat-actions";
import { useGeminiChatStore } from "../chat-store";
import type { BackgroundEditJobRecord } from "../edit-jobs";

const originalFetch = globalThis.fetch;

async function flushMicrotasks(ticks = 12) {
	for (let i = 0; i < ticks; i++) {
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
}

describe("automatic Studio timeline import for finished rendered videos", () => {
	const mocks: Array<{ mockRestore(): void }> = [];
	let savedProject: TProject | null = null;
	let completedJobIds: string[] = [];

	beforeEach(async () => {
		EditorCore.reset();
		useGeminiChatStore.setState(useGeminiChatStore.getInitialState(), true);
		savedProject = null;
		completedJobIds = [];

		const editor = EditorCore.getInstance();
		editor.save.stop();
		mocks.push(
			spyOn(storageService, "saveProject").mockImplementation(async ({ project, completedEditJobIds }) => {
				savedProject = structuredClone(project);
				completedJobIds = completedEditJobIds ?? [];
			}),
			spyOn(storageService, "saveMediaAsset").mockResolvedValue(undefined),
			spyOn(storageService, "canStoreFile").mockResolvedValue({
				canStore: true,
				reason: "enough-space",
				availableBytes: 500_000_000,
			}),
			spyOn(mediabunny, "readVideoFile").mockResolvedValue({
				duration: 5,
				width: 1280,
				height: 720,
				fps: 30,
				hasAudio: true,
				codec: "avc",
				canDecode: true,
				thumbnailUrl: null,
			}),
		);
		const projectId = await editor.project.createNewProject({ name: "Auto sync project" });
		useGeminiChatStore.getState().switchProjectConversation({ projectId });
		mocks.push(spyOn(editor.project, "getIsLoading").mockReturnValue(false));
		setBavkTokenSource(async () => "sync-token");
	});

	afterEach(() => {
		globalThis.fetch = originalFetch;
		setBavkTokenSource(null);
		while (mocks.length) mocks.pop()?.mockRestore();
		EditorCore.reset();
		useGeminiChatStore.setState(useGeminiChatStore.getInitialState(), true);
	});

	it("auto-imports a finished rendered video once across duplicate live/snapshot syncs and reload", async () => {
		const editor = EditorCore.getInstance();
		const projectId = editor.project.getActive().metadata.id;
		let fetchCount = 0;

		globalThis.fetch = (async () => {
			fetchCount++;
			return new Response(new Uint8Array([1, 2, 3, 4]), {
				status: 200,
				headers: { "Content-Type": "video/mp4" },
			});
		}) as unknown as typeof fetch;

		const job: BackgroundEditJobRecord = {
			jobId: "job-auto-video-1",
			ownerId: "owner-1",
			projectId,
			userMessageId: "u1",
			modelMessageId: "m1",
			prompt: "Turn into anime",
			status: "completed",
			stage: "completed",
			step: "Edit results saved",
			progress: 100,
			createdAt: 1000,
			updatedAt: 2000,
			toolCalls: [
				{
					toolName: "veo_video_generate",
					result: {
						success: true,
						mode: "veo_edit",
						videoFilename: "veo_edit.mp4",
						streamUrl: "https://simple-cut.b-cdn.net/users/owner-1/projects/" + projectId + "/edits/neon_abc/veo_edit.mp4",
						downloadUrl: "https://simple-cut.b-cdn.net/users/owner-1/projects/" + projectId + "/edits/neon_abc/veo_edit.mp4",
						durationSeconds: 5,
					},
				},
			],
		};

		// Duplicate sync calls (e.g. SSE done + Convex snapshot) while fetch is in flight.
		syncEditJobToChatAndTimeline({ job, fromLiveStream: true });
		syncEditJobToChatAndTimeline({ job, fromLiveStream: false });
		await flushMicrotasks();

		expect(fetchCount).toBe(1);
		const scene = editor.scenes.getActiveScene();
		expect(scene.tracks.main.elements).toHaveLength(1);
		expect(editor.project.getActive().appliedEditTools?.[job.jobId]).toBe(1);

		const modelMsg = useGeminiChatStore.getState().messages.find((m) => m.id === "m1");
		expect(modelMsg?.role === "model" && modelMsg.transform?.details?.timelineAdded).toBe(true);

		await editor.project.saveCurrentProject();
		expect(savedProject?.appliedEditTools?.[job.jobId]).toBe(1);
		expect(completedJobIds).toEqual([job.jobId]);

		// Reload saved project and sync again -> must NOT import a second time.
		EditorCore.reset();
		const reloaded = EditorCore.getInstance();
		reloaded.save.stop();
		reloaded.project.setActiveProject({ project: structuredClone(savedProject!) });
		reloaded.scenes.initializeScenes({
			scenes: structuredClone(savedProject!.scenes),
			currentSceneId: savedProject!.currentSceneId,
		});
		mocks.push(spyOn(reloaded.project, "getIsLoading").mockReturnValue(false));
		syncEditJobToChatAndTimeline({ job });
		await flushMicrotasks();

		expect(fetchCount).toBe(1);
		expect(reloaded.scenes.getActiveScene().tracks.main.elements).toHaveLength(1);
	});

	it("waits until editor is ready, then imports rendered video and subsequent caption step in order", async () => {
		const editor = EditorCore.getInstance();
		const projectId = editor.project.getActive().metadata.id;

		globalThis.fetch = (async () =>
			new Response(new Uint8Array([1, 2, 3, 4]), {
				status: 200,
				headers: { "Content-Type": "video/mp4" },
			})) as unknown as typeof fetch;

		const job: BackgroundEditJobRecord = {
			jobId: "job-multi-step-1",
			ownerId: "owner-1",
			projectId,
			userMessageId: "u2",
			modelMessageId: "m2",
			prompt: "Trim to 5s and add captions",
			status: "completed",
			stage: "completed",
			step: "Edit results saved",
			progress: 100,
			createdAt: 1000,
			updatedAt: 2000,
			toolCalls: [
				{
					toolName: "hono_media_transform",
					result: {
						success: true,
						videoFilename: "edit_1.mp4",
						streamUrl: "/api/stream/video/edit_1.mp4",
						durationSeconds: 5,
					},
				},
				{
					toolName: "caption",
					result: {
						success: true,
						mode: "caption",
						captions: [{ id: "1", text: "Hello world", startTime: 0, duration: 2 }],
					},
				},
			],
		};

		// First sync with applyTimeline: false (e.g. project still loading) -> card updates, timeline untouched.
		syncEditJobToChatAndTimeline({ job, applyTimeline: false });
		await flushMicrotasks();
		expect(editor.scenes.getActiveScene().tracks.main.elements).toHaveLength(0);
		expect(editor.scenes.getActiveScene().tracks.overlay).toHaveLength(0);

		// Once editor is ready, sync with applyTimeline: true runs video import first, then captions!
		syncEditJobToChatAndTimeline({ job, applyTimeline: true });
		await flushMicrotasks();

		const scene = editor.scenes.getActiveScene();
		expect(scene.tracks.main.elements).toHaveLength(1);
		expect(scene.tracks.overlay.some((track) => track.type === "text" && track.elements.length === 1)).toBe(true);
		expect(editor.project.getActive().appliedEditTools?.[job.jobId]).toBe(2);
	});

	it("does not trigger video import for audio-extract-only hono_media_transform results", async () => {
		const editor = EditorCore.getInstance();
		const projectId = editor.project.getActive().metadata.id;
		let fetchCount = 0;

		globalThis.fetch = (async () => {
			fetchCount++;
			return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
		}) as unknown as typeof fetch;

		const job: BackgroundEditJobRecord = {
			jobId: "job-audio-extract-1",
			ownerId: "owner-1",
			projectId,
			userMessageId: "u3",
			modelMessageId: "m3",
			prompt: "Extract audio",
			status: "completed",
			stage: "completed",
			step: "Edit results saved",
			progress: 100,
			createdAt: 1000,
			updatedAt: 2000,
			toolCalls: [
				{
					toolName: "hono_media_transform",
					result: {
						success: true,
						audioFilename: "audio_1.mp3",
						audioUrl: "/api/stream/audio/audio_1.mp3",
					},
				},
			],
		};

		syncEditJobToChatAndTimeline({ job });
		await flushMicrotasks();

		expect(fetchCount).toBe(0);
		expect(editor.scenes.getActiveScene().tracks.main.elements).toHaveLength(0);
		expect(editor.project.getActive().appliedEditTools?.[job.jobId]).toBe(1);
	});
});
