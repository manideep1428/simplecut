import type { GeminiChatMessage, GeminiModelMessage } from "./chat-store";

// Existing project snapshots may carry a public CDN URL. On playback failure
// pass only the generated media key to Hono. It authenticates the owner.
export function savedVideoSource(url: string) {
	const path = URL.canParse(url) ? new URL(url).pathname : "";
	const edit = /^\/users\/[\w-]+\/projects\/[\w-]+\/edits\/neon_[a-f0-9-]+\/[\w-][\w.-]*\.mp4$/;
	return edit.test(path) ? "/api/media/cdn" + path : undefined;
}

export function analysisSubject(previous?: GeminiChatMessage) {
	if (previous?.role !== "user" || !previous.attachments.length) return "request";
	const kinds = new Set(previous.attachments.map((item) => item.kind));
	if (kinds.size > 1) return "media";
	return kinds.has("image") ? "image" : kinds.has("audio") ? "audio" : "video";
}

export function turnOutput(message: GeminiModelMessage) {
	const { transform, status } = message;
	const completed = status === "done" && transform?.status === "completed";
	const video = completed && Boolean(transform?.videoUrl);
	const showTransform = Boolean(transform) &&
		(transform?.mode !== "narrated_animation" || video);
	const body = message.text.trim();
	const summary = transform?.message?.trim();
	const repeatsCard = showTransform && summary && (
		body === summary ||
		body === "### Edit Summary\n\n- " + summary ||
		body === "### Edit Complete\n\n" + summary
	);
	return {
		// A generated clip plays in its own authenticated player. The workspace
		// preview shows the project timeline, which may still be empty.
		showTransform,
		showText: Boolean(body && !message.edit && !repeatsCard),
		showWorkspace: status === "done" && (message.edit?.stage === "done" || video),
		showTimelinePreview: status === "done" && message.edit?.stage === "done",
	};
}
