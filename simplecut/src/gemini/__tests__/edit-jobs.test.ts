import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { isTimelinePluginPrompt } from "../prompt-detection";
import {
	buildCompactHistoryTurns,
	mergeConversationMessages,
	serializeMessagesForPersistence,
	useGeminiChatStore,
} from "../chat-store";
import {
	buildToolFallbackTextPatch,
	computeEditJobThoughtSeconds,
	parseEditJobToolCalls,
	parseEditJobUsage,
	resolveSyncedEditJobText,
	startAndStreamBackgroundEditJob,
	toHumanEditJobError,
	type LiveEditJobStreamEvent,
} from "../edit-jobs";
import {
	beginGeneration,
	detachGenerationWatcher,
	setActiveServerEditJobId,
	stopEditJobByUser,
} from "../generation";

const originalFetch = globalThis.fetch;

it("routes native motion and audio requests through the server ahead of visual effect shortcuts", () => {
	for (const text of ["Slow zoom in", "Add a punch-in", "Fade out the audio", "Duck the music from 1s to 3s"]) {
		expect(isTimelinePluginPrompt(text)).toBe(true);
	}
	for (const text of ["Add a fade out transition", "Set volume to 50%", "Generate new music"]) {
		expect(isTimelinePluginPrompt(text)).toBe(false);
	}
});

describe("client background edit jobs & user-only Stop semantics", () => {
	beforeEach(() => {
		useGeminiChatStore.setState({
			projectId: "proj_1",
			messages: [],
			isGenerating: false,
			activeEditJobId: null,
		});
	});

	afterEach(() => {
		globalThis.fetch = originalFetch;
	});

	it("detachGenerationWatcher detaches local watcher without calling server /stop", () => {
		let stopCalls = 0;
		globalThis.fetch = (async () => {
			stopCalls++;
			return new Response(JSON.stringify({ ok: true }), { status: 200 });
		}) as unknown as typeof fetch;

		const controller = beginGeneration();
		setActiveServerEditJobId("edit-job-detach-1");

		detachGenerationWatcher();

		expect(controller.signal.aborted).toBe(true);
		expect(stopCalls).toBe(0);
		expect(useGeminiChatStore.getState().activeEditJobId).toBeNull();
		expect(useGeminiChatStore.getState().isGenerating).toBe(false);
	});

	it("stopEditJobByUser sends POST /stop and marks the model turn stopped", async () => {
		const requestedUrls: string[] = [];
		globalThis.fetch = (async (input: string | URL | Request) => {
			requestedUrls.push(new URL(String(input)).pathname);
			return new Response(
				JSON.stringify({
					ok: true,
					job: { jobId: "edit-job-stop-1", status: "stopped" },
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as unknown as typeof fetch;

		const controller = beginGeneration();
		setActiveServerEditJobId("edit-job-stop-1");
		useGeminiChatStore.getState().addMessages([
			{
				id: "m_stop_1",
				role: "model",
				editJobId: "edit-job-stop-1",
				text: "",
				thoughts: "",
				processingSteps: 1,
				status: "streaming",
			},
		]);

		await stopEditJobByUser("edit-job-stop-1");

		expect(controller.signal.aborted).toBe(true);
		expect(requestedUrls).toEqual(["/api/gemini/edit-jobs/edit-job-stop-1/stop"]);
		const updatedMsg = useGeminiChatStore
			.getState()
			.messages.find((m) => m.id === "m_stop_1");
		expect(updatedMsg?.role === "model" && updatedMsg.status).toBe("stopped");
	});

	it("parses saved toolCallsJson/usageJson and sanitizes raw cloud errors", () => {
		const calls = parseEditJobToolCalls({
			toolCallsJson: JSON.stringify([
				{ toolName: "veo_video_generate", result: { success: true, model: "gemini-omni-1.2-flash" } },
			]),
		});
		expect(calls).toHaveLength(1);
		expect(calls[0]?.toolName).toBe("veo_video_generate");

		const usage = parseEditJobUsage({
			usageJson: JSON.stringify({
				totalTokens: 120,
				inputTokens: 80,
				outputTokens: 40,
				thoughtTokens: 10,
				cachedTokens: 0,
				toolUseTokens: 5,
			}),
		});
		expect(usage?.totalTokens).toBe(120);

		const humanErr = toHumanEditJobError(
			"PERMISSION_DENIED projects/700370677525 generativelanguage.googleapis.com",
		);
		expect(humanErr).not.toContain("PERMISSION_DENIED");
		expect(humanErr).not.toContain("700370677525");
	});
});

describe("per-project agent chat history persistence", () => {
	beforeEach(() => {
		useGeminiChatStore.setState({
			projectId: null,
			messages: [],
			previousInteractionId: null,
			usage: null,
			clearedAt: 0,
			chatUpdatedAt: 0,
			conversationsByProject: {},
			isGenerating: false,
			activeEditJobId: null,
		});
	});

	it("preserves each project's messages, attachments, interactionId, and usage across project switches and clears only on resetConversation", () => {
		const store = useGeminiChatStore.getState();

		// Switch into Project A and send turns
		store.switchProjectConversation({ projectId: "proj_A" });
		store.addMessages([
			{
				id: "u_a1",
				role: "user",
				text: "Add glitch transition",
				attachments: [
					{
						id: "att_1",
						sourceKey: "clip-a.mp4:100",
						name: "clip-a.mp4",
						kind: "video",
						mimeType: "video/mp4",
						sizeBytes: 12345,
						durationSeconds: 8,
						status: "ready",
						progress: 1,
						fileName: "bavk-files/clip-a.mp4",
					},
				],
			},
			{
				id: "m_a1",
				role: "model",
				text: "Added glitch transition at 0:04.",
				thoughts: "Checked cut point",
				processingSteps: 1,
				status: "done",
			},
		]);
		store.finishTurn({
			interactionId: "inter_A_1",
			usage: {
				totalTokens: 250,
				inputTokens: 150,
				outputTokens: 100,
				thoughtTokens: 20,
				cachedTokens: 0,
				toolUseTokens: 10,
			},
		});

		// Calling switchProjectConversation with the same projectId (e.g. reload / tab switch) keeps state
		store.switchProjectConversation({ projectId: "proj_A" });
		expect(useGeminiChatStore.getState().messages).toHaveLength(2);
		expect(useGeminiChatStore.getState().previousInteractionId).toBe("inter_A_1");

		// Switch into Project B and add a separate turn
		store.switchProjectConversation({ projectId: "proj_B" });
		expect(useGeminiChatStore.getState().projectId).toBe("proj_B");
		expect(useGeminiChatStore.getState().messages).toHaveLength(0);
		store.addMessages([
			{
				id: "u_b1",
				role: "user",
				text: "Trim silence",
				attachments: [],
			},
		]);

		// Switch back to Project A — everything must still be intact
		store.switchProjectConversation({ projectId: "proj_A" });
		const restoredA = useGeminiChatStore.getState();
		expect(restoredA.messages).toHaveLength(2);
		expect(restoredA.previousInteractionId).toBe("inter_A_1");
		expect(restoredA.usage?.totalTokens).toBe(250);
		expect(
			restoredA.messages[0]?.role === "user"
				? restoredA.messages[0].attachments[0]?.fileName
				: undefined,
		).toBe("bavk-files/clip-a.mp4");

		// Clear only Project A ("New chat") — Project B must stay preserved
		restoredA.resetConversation({ projectId: "proj_A", clearedAt: 5000 });
		expect(useGeminiChatStore.getState().messages).toHaveLength(0);
		expect(useGeminiChatStore.getState().clearedAt).toBe(5000);

		useGeminiChatStore.getState().switchProjectConversation({ projectId: "proj_B" });
		expect(useGeminiChatStore.getState().messages).toHaveLength(1);
		expect(useGeminiChatStore.getState().messages[0]?.id).toBe("u_b1");
	});

	it("hydrates remote Convex history without clobbering newer clears and merges attachments cleanly", () => {
		const store = useGeminiChatStore.getState();
		store.switchProjectConversation({ projectId: "proj_sync" });

		// Simulate shell user message created by editJobs before projectChats arrives
		store.addMessages([
			{
				id: "u_1",
				role: "user",
				text: "Color grade warmer",
				attachments: [],
			},
			{
				id: "m_1",
				role: "model",
				editJobId: "job_1",
				text: "Applied warm LUT",
				thoughts: "",
				processingSteps: 1,
				status: "done",
			},
		]);

		const merged = mergeConversationMessages({
			local: useGeminiChatStore.getState().messages,
			remote: [
				{
					id: "u_1",
					role: "user",
					text: "Color grade warmer",
					attachments: [
						{
							id: "att_u1",
							sourceKey: "src-1",
							name: "scene.mp4",
							kind: "video",
							mimeType: "video/mp4",
							sizeBytes: 999,
							status: "ready",
							progress: 1,
							fileName: "bavk-files/scene.mp4",
						},
					],
				},
				{
					id: "m_1",
					role: "model",
					editJobId: "job_1",
					text: "",
					thoughts: "",
					processingSteps: 0,
					status: "streaming",
				},
			],
			preferRemote: false,
		});

		expect(merged[0]?.role === "user" && merged[0].attachments[0]?.fileName).toBe(
			"bavk-files/scene.mp4",
		);
		expect(merged[1]?.role === "model" && merged[1].status).toBe("done");

		// Explicit New chat sets clearedAt; older remote snapshots must NOT bring messages back
		store.resetConversation({ projectId: "proj_sync", clearedAt: 20_000 });
		store.hydrateProjectConversation({
			projectId: "proj_sync",
			messages: merged,
			previousInteractionId: "old_inter",
			usage: null,
			clearedAt: 10_000,
			updatedAt: 15_000,
		});
		expect(useGeminiChatStore.getState().messages).toHaveLength(0);

		const compactTurns = buildCompactHistoryTurns(
			serializeMessagesForPersistence(merged),
		);
		expect(compactTurns).toEqual([
			{
				role: "user",
				text: "Color grade warmer\n[Attached media: scene.mp4 (bavk-files/scene.mp4)]",
			},
			{
				role: "model",
				text: "Applied warm LUT",
			},
		]);
	});

	it("keeps thoughts separate from main text, sets thoughtSeconds, and preserves tool fallback main text across polls", () => {
		const createdAt = 1_000_000;

		const poll1Text = resolveSyncedEditJobText({
			existingText: "",
			incomingServerText: "",
			prevServerText: undefined,
		});
		expect(poll1Text).toEqual({ shouldUpdate: true, nextText: "" });
		expect(
			computeEditJobThoughtSeconds({
				thoughts: "Planning 15s anime transformation...",
				hasMainOutput: false,
				isTerminal: false,
				createdAt,
				updatedAt: createdAt + 4_000,
			}),
		).toBeUndefined();

		const fallbackPatch = buildToolFallbackTextPatch({
			currentText: poll1Text.nextText,
			fallbackText: "### AI Video Edit Complete\n\nRestyled the clip cleanly.",
			preserveStreamedText: true,
		});
		expect(fallbackPatch.text).toContain("AI Video Edit Complete");

		const thoughtSeconds = computeEditJobThoughtSeconds({
			thoughts: "Planning 15s anime transformation...",
			hasMainOutput: Boolean(fallbackPatch.text),
			isTerminal: true,
			createdAt,
			updatedAt: createdAt + 6_000,
		});
		expect(thoughtSeconds).toBe(6);

		const poll2Text = resolveSyncedEditJobText({
			existingText: fallbackPatch.text!,
			incomingServerText: "",
			prevServerText: "",
		});
		expect(poll2Text).toEqual({
			shouldUpdate: false,
			nextText: fallbackPatch.text!,
		});
	});

	it("streams live SSE events immediately and falls back gracefully on mid-stream disconnect after job_started", async () => {
		const bodyPayload = {
			jobId: "job_live_stream_1",
			userMessageId: "u_1",
			modelMessageId: "m_1",
			text: "Add captions",
			attachments: [],
			thinkingLevel: "medium" as const,
			model: "gemini-4-neon" as const,
			projectId: "proj_1",
		};

		const encoder = new TextEncoder();
		let sawAcceptHeader = "";
		globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
			sawAcceptHeader = new Headers(init?.headers).get("Accept") ?? "";
			const stream = new ReadableStream<Uint8Array>({
				start(controller) {
					controller.enqueue(
						encoder.encode(
							`data: ${JSON.stringify({
								type: "job_started",
								job: { jobId: "job_live_stream_1", ownerId: "u", projectId: "proj_1", userMessageId: "u_1", modelMessageId: "m_1", prompt: "Add captions", status: "queued", stage: "queued", step: "Starting...", progress: 6, createdAt: 1, updatedAt: 1 },
							})}\n\n`,
						),
					);
					controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "thought", text: "Planning captions..." })}\n\n`));
					controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "text", text: "Added captions cleanly." })}\n\n`));
					controller.enqueue(
						encoder.encode(
							`data: ${JSON.stringify({
								type: "done",
								job: { jobId: "job_live_stream_1", ownerId: "u", projectId: "proj_1", userMessageId: "u_1", modelMessageId: "m_1", prompt: "Add captions", status: "completed", stage: "completed", step: "Completed", progress: 100, text: "Added captions cleanly.", thoughts: "Planning captions...", createdAt: 1, updatedAt: 2 },
							})}\n\n`,
						),
					);
					controller.close();
				},
			});
			return new Response(stream, {
				status: 200,
				headers: { "Content-Type": "text/event-stream; charset=utf-8" },
			});
		}) as unknown as typeof fetch;

		const events: LiveEditJobStreamEvent[] = [];
		const liveRes = await startAndStreamBackgroundEditJob({
			body: bodyPayload,
			signal: new AbortController().signal,
			onEvent: (ev) => events.push(ev),
		});

		expect(sawAcceptHeader).toBe("text/event-stream");
		expect(liveRes.jobStarted).toBe(true);
		expect(liveRes.streamedToTerminal).toBe(true);
		expect(events.map((e) => e.type)).toEqual(["job_started", "thought", "text", "done"]);

		// Simulate connection drop after job_started -> must return { streamedToTerminal: false } for background recovery
		globalThis.fetch = (async () => {
			let reads = 0;
			const stream = new ReadableStream<Uint8Array>({
				pull(controller) {
					reads++;
					if (reads === 1) {
						controller.enqueue(
							encoder.encode(
								`data: ${JSON.stringify({
									type: "job_started",
									job: { jobId: "job_live_stream_2", ownerId: "u", projectId: "proj_1", userMessageId: "u_1", modelMessageId: "m_1", prompt: "Add captions", status: "queued", stage: "queued", step: "Starting...", progress: 6, createdAt: 1, updatedAt: 1 },
								})}\n\n`,
							),
						);
						return;
					}
					controller.error(new TypeError("network interrupted"));
				},
			});
			return new Response(stream, {
				status: 200,
				headers: { "Content-Type": "text/event-stream" },
			});
		}) as unknown as typeof fetch;

		const dropEvents: LiveEditJobStreamEvent[] = [];
		const droppedRes = await startAndStreamBackgroundEditJob({
			body: { ...bodyPayload, jobId: "job_live_stream_2" },
			signal: new AbortController().signal,
			onEvent: (ev) => dropEvents.push(ev),
		});
		expect(droppedRes.jobStarted).toBe(true);
		expect(droppedRes.streamedToTerminal).toBe(false);
		expect(dropEvents.map((e) => e.type)).toEqual(["job_started"]);
	});
});
