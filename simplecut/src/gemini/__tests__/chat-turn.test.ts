import { expect, test } from "bun:test";
import { analysisSubject, savedVideoSource, turnOutput } from "../chat-turn";
import { batchLiveText, supersededReplyIds, type LiveEditJobStreamEvent } from "../edit-jobs";
import type { GeminiModelMessage, GeminiUserMessage } from "../chat-store";

const turn: GeminiModelMessage = {
	id: "reply", role: "model", status: "done", text: "", thoughts: "", processingSteps: 1,
	transform: {
		mode: "narrated_animation", backend: "hono", status: "completed",
		videoUrl: "/api/stream/video/movie.mp4", message: "", prompt: "",
		pyStarted: false, colabStarted: false,
	},
};

test("preview recovery uses the saved edit key without forwarding CDN credentials", () => {
	const key = "/users/owner/projects/proj/edits/neon_a123-a/animation.mp4";
	expect(savedVideoSource("https://cdn.example" + key + "?signed=test")).toBe("/api/media/cdn" + key);
	expect(savedVideoSource("/api/media/cdn" + key)).toBeUndefined();
	expect(savedVideoSource("https://cdn.example/video.mp4")).toBeUndefined();
	expect(savedVideoSource("https://cdn.example" + key + "%2Fother.mp4")).toBeUndefined();
});

test("the first text is immediate and a tool result flushes pending fragments in order", () => {
	const received: LiveEditJobStreamEvent[] = [];
	const stream = batchLiveText(event => received.push(event), new AbortController().signal);
	stream.push({ type: "thought", text: "Checking" });
	stream.push({ type: "thought", text: " timing" });
	stream.push({ type: "text", text: "First" });
	expect(received.map(e => e.type)).toEqual(["thought", "thought", "text"]);
	stream.push({ type: "text", text: " frame" });
	stream.push({ type: "text", text: "." });
	const result = { type: "tool_result", toolIndex: 0, toolName: "caption", result: { success: true } } as const;
	stream.push(result);
	stream.flush();
	expect(received.slice(2)).toEqual([{ type: "text", text: "First" }, { type: "text", text: " frame." }, result]);
});

test("aborting a turn discards queued text and never updates its replacement", () => {
	const controller = new AbortController();
	const received: LiveEditJobStreamEvent[] = [];
	const stream = batchLiveText(event => received.push(event), controller.signal);
	stream.push({ type: "text", text: "Hello" });
	stream.push({ type: "text", text: " stale" });
	controller.abort();
	stream.flush();
	stream.push({ type: "text", text: " late" });
	expect(received).toEqual([{ type: "text", text: "Hello" }]);
});

test("reloading a retry hides only the earlier empty failure for that same user turn", () => {
	const failed = { userMessageId: "question", modelMessageId: "old", createdAt: 1, status: "failed" } as const;
	const retry = { ...failed, modelMessageId: "new", createdAt: 2, status: "running" } as const;
	expect([...supersededReplyIds([
		retry, failed,
		{ ...failed, userMessageId: "another", modelMessageId: "unrelated" },
		{ ...failed, modelMessageId: "partial", toolCalls: [{ toolName: "cut", result: { success: true } }] },
	])]).toEqual(["old"]);
	expect([...supersededReplyIds([failed, { ...retry, status: "completed" }])]).toEqual(["old"]);
});

test("the analysis label comes from the current turn's attachments", () => {
	const user: GeminiUserMessage = {
		id: "request", role: "user", text: "", attachments: [{
			id: "a", name: "voice.mp3", sourceKey: "voice", kind: "audio",
			status: "ready", progress: 1, sizeBytes: 500, mimeType: "audio/mpeg",
		}],
	};
	expect(analysisSubject(user)).toBe("audio");
	expect(analysisSubject(turn)).toBe("request");
	user.attachments.push({ ...user.attachments[0]!, kind: "video", mimeType: "video/mp4" });
	expect(analysisSubject(user)).toBe("media");
	user.attachments.shift();
	expect(analysisSubject(user)).toBe("video");
});

test("incomplete animation replies never expose a stale player or workspace actions", () => {
	for (const status of ["error", "stopped", "streaming", "pending"] as const) {
		expect(turnOutput({ ...turn, status })).toEqual({
			showTransform: false, showText: false, showWorkspace: false, showTimelinePreview: false,
		});
	}
	expect(turnOutput({ ...turn, transform: { ...turn.transform!, videoUrl: undefined } }).showTransform).toBe(false);
	expect(turnOutput({ ...turn, transform: { ...turn.transform!, status: "error" } }).showWorkspace).toBe(false);
	expect(turnOutput(turn)).toEqual({
		showTransform: true, showText: false, showWorkspace: true, showTimelinePreview: false,
	});
});

test("a saved card owns its summary while additional guidance stays visible", () => {
	const transform = { ...turn.transform!, message: "Rendered 27 scenes." };
	for (const text of [transform.message, "### Edit Summary\n\n- " + transform.message]) {
		expect(turnOutput({ ...turn, transform, text }).showText).toBe(false);
	}
	expect(turnOutput({ ...turn, transform, text: "Choose Add animation to place it on your timeline." }).showText).toBe(true);
});
