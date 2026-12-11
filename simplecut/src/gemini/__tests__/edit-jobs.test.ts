import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { useGeminiChatStore } from "../chat-store";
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
