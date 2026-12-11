import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
	buildCompactHistoryTurns,
	mergeConversationMessages,
	serializeMessagesForPersistence,
	useGeminiChatStore,
} from "../chat-store";
import {
	parseEditJobToolCalls,
	parseEditJobUsage,
	toHumanEditJobError,
} from "../edit-jobs";
import {
	beginGeneration,
	detachGenerationWatcher,
	setActiveServerEditJobId,
	stopEditJobByUser,
} from "../generation";

const originalFetch = globalThis.fetch;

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
			requestedUrls.push(String(input));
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
});
