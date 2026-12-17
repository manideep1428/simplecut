import { expect, test } from "bun:test";
import {
	normalizeHydratedMessages,
	serializeMessagesForPersistence,
	type GeminiAttachment,
	type GeminiChatMessage,
	type GeminiUserMessage,
} from "../chat-store";
import { buildChatTurnContext } from "../chat-context";

const voice: GeminiAttachment = {
	id: "v1", name: "Voice.mp3", kind: "audio", sourceKey: "file:voice",
	mimeType: "audio/mpeg", sizeBytes: 1024, fileName: "bavk-files/audio/voice.mp3",
	status: "ready", progress: 1,
};
const reference: GeminiAttachment = {
	...voice, id: "r1", name: "Style.mp4", kind: "video", sourceKey: "file:style",
	mimeType: "video/mp4", fileName: "files/reference", durationSeconds: 605,
};
const first: GeminiUserMessage = {
	role: "user", id: "first", text: "Animate this voice using the video as a reference",
	attachments: [voice, reference],
};
const follow: GeminiUserMessage = {
	role: "user", id: "follow", text: "@2D Animations make into a 2d", attachments: [],
};
const failed: GeminiChatMessage = {
	role: "model", id: "failed", status: "error", text: "", thoughts: "", processingSteps: 1,
	error: "Gemini could not process the review request (403).",
};

test("a plugin follow-up and its retry recover both media handles after a failed review and reload", () => {
	const saved = serializeMessagesForPersistence([first, failed, follow, { ...failed, id: "retry" }]);
	const restored = normalizeHydratedMessages(JSON.parse(JSON.stringify(saved)));
	const current = restored[2] as GeminiUserMessage;
	const request = buildChatTurnContext(restored, current);
	expect(request.attachments).toEqual([
		{ name: "bavk-files/audio/voice.mp3", agentic: false }, { name: "files/reference", agentic: true },
	]);
	expect(request.historyTurns.map(turn => turn.role)).toEqual(["user", "model"]);
	expect(request.historyTurns[0].text).toContain(first.text);
	expect(request.historyTurns[1].text).toContain("403");
	expect(current.attachments).toEqual([]);
	expect(buildChatTurnContext([first, failed, follow], follow)).toEqual(request);
});

test("explicit sources replace the old batch, and a timeline target or cleared chat cannot inherit it", () => {
	const replacement = { ...follow, id: "new", attachments: [{ ...voice, fileName: "files/new" }] };
	const messages = [first, failed, replacement, follow];
	expect(buildChatTurnContext(messages, replacement).attachments.map(a => a.name)).toEqual(["files/new"]);
	expect(buildChatTurnContext(messages, follow).attachments.map(a => a.name)).toEqual(["files/new"]);
	expect(buildChatTurnContext(messages, follow, true).attachments).toEqual([]);
	expect(buildChatTurnContext([follow], follow)).toEqual({ attachments: [], historyTurns: [] });
	expect(buildChatTurnContext([first, failed], follow).attachments).toEqual([]);
});

test("file names in text, failed uploads and later messages never become attachment handles", () => {
	const bad = { ...first, text: "files/other", attachments: [{ ...voice, status: "error" as const }] };
	expect(buildChatTurnContext([bad, follow, first], follow).attachments).toEqual([]);
});
