import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { GeminiModelMessage } from "../chat-store";
import { GeminiTurnStatus } from "../components/gemini-turn-status";

function renderStatus(overrides: Partial<GeminiModelMessage>) {
	const message: GeminiModelMessage = {
		id: "reply", role: "model", status: "streaming", text: "",
		thoughts: "Verbose model notes", processingSteps: 1, ...overrides,
	};
	return renderToStaticMarkup(
		<GeminiTurnStatus message={message} subject="audio" onStop={() => {}} />,
	);
}

test("an active render shows one live step, progress and Stop with earlier steps collapsed", () => {
	const html = renderStatus({ liveProgress: {
		step: "Reviewing scenes", detail: "2D Animations", current: 58, total: 100,
		updates: ["Checking audio", "Reviewing scenes (2D Animations)"],
	} });
	expect(html.match(/role="status"/g)).toHaveLength(1);
	expect(html).toContain('aria-valuenow="58"');
	expect(html).toContain("Reviewing scenes");
	expect(html).toContain("2D Animations");
	expect(html).toContain("Stop");
	expect(html).toContain('aria-expanded="false"');
	expect(html).toContain("Checking audio");
	expect(html).not.toContain("Verbose model notes");
});

test("waiting for a first update does not invent a percentage or leave an empty reply", () => {
	const html = renderStatus({ status: "pending" });
	expect(html).toContain("Checking your audio");
	expect(html).not.toContain("progressbar");
	expect(renderStatus({ text: "A streaming reply" })).toBe("");
});

test("finished replies keep confirmed actions without a second panel or stale progress", () => {
	for (const status of ["error", "stopped", "done"] as const) {
		expect(renderStatus({ status, text: "Answer", liveProgress: { step: "Stale", updates: [] } })).toBe("");
	}
	expect(renderStatus({ status: "done", toolLabels: ["Added music"] })).toContain("Added music");
	const multiple = renderStatus({ status: "done", toolLabels: ["Cut", "Added music"] });
	expect(multiple).toContain("2 completed steps");
	expect(multiple).not.toContain("Verbose model notes");
	expect(multiple).not.toContain("Stop");
});
