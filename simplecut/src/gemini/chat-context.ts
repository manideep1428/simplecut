import {
	buildCompactHistoryTurns,
	type GeminiChatMessage,
	type GeminiUserMessage,
} from "./chat-store";
import { GEMINI_AGENTIC_VIDEO_MIN_SECONDS, GEMINI_MAX_ATTACHMENTS } from "./constants";

/** Resolve the user's current source from one project snapshot, including after hydration. */
export function buildChatTurnContext(
	messages: GeminiChatMessage[],
	current: GeminiUserMessage,
	useTimeline = false,
) {
	const index = messages.findIndex(message => message.id === current.id);
	const prior = index < 0 ? [] : messages.slice(0, index);
	let media = current.attachments;
	if (!media.length && !current.editTarget && !useTimeline) {
		// A failed assistant turn does not discard its user's media. Keep an
		// upload batch together so a reference video never displaces its MP3.
		for (let i = prior.length - 1; i >= 0; i--) {
			const previous = prior[i];
			if (previous.role !== "user") continue;
			if (previous.editTarget) break;
			if (!previous.attachments.length) continue;
			media = previous.attachments.filter(a => a.status === "ready" && a.fileName);
			break;
		}
	}
	const attachments = media.slice(0, GEMINI_MAX_ATTACHMENTS).flatMap(attachment =>
		attachment.fileName ? [{
			name: attachment.fileName,
			agentic: attachment.kind === "video" &&
				(attachment.durationSeconds ?? 0) >= GEMINI_AGENTIC_VIDEO_MIN_SECONDS,
		}] : [],
	);
	return { attachments, historyTurns: buildCompactHistoryTurns(prior) };
}
