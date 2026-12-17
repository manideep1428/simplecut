import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
	normalizeHydratedMessages, serializeMessagesForPersistence, type GeminiModelMessage,
} from "../chat-store";
import { GeminiTurnStatus } from "../components/gemini-turn-status";
import { formatWorkTime, recordStep, recordTools, startActivity } from "../turn-activity";

const reply: GeminiModelMessage = {
	id: "reply", role: "model", status: "streaming", text: "",
	thoughts: "Verbose model notes", processingSteps: 0,
};

function renderStatus(overrides: Partial<GeminiModelMessage>) {
	return renderToStaticMarkup(
		<GeminiTurnStatus message={{ ...reply, ...overrides }} subject="audio" onStop={() => {}} />,
	);
}

const call = { toolName: "render_2d_short", result: { success: true, toolLabel: "2D Animations", logs: ["private log"] } };
const checking = recordStep(startActivity(1000), "Checking project media");
const running = recordStep(checking, "Reviewing the illustrated storyboard", "2D Animations");

test("a pending turn shows Thinking, then Working with live updates and no boxed progress panel", () => {
	const initial = renderStatus({ status: "pending" });
	expect(initial).toContain("Thinking");
	expect(initial).not.toContain("Verbose model notes");
	const html = renderStatus({ activity: running, processingSteps: 1, liveProgress: {
		step: "Reviewing the illustrated storyboard", current: 58, total: 100,
	} });
	expect(html).toContain("Working");
	expect(html).toContain("58%");
	expect(html).toContain("Stop");
	expect(html).toContain('aria-expanded="true"');
	expect(html).toContain("Reviewing the storyboard");
	expect(html).not.toContain("progressbar");
	expect(html).not.toContain("Verbose model notes");
});

test("selection, planning and setup show one plugin row without hiding its tool result", () => {
	let activity = recordStep(checking, "Using 2D Animations");
	activity = recordStep(activity, "Edit planned", "2D Animations");
	activity = recordStep(activity, "Preparing 2d animations");
	activity = recordStep(activity, "2D Animations");
	activity = recordStep(activity, "Matching illustrations to 119.4 seconds of speech", "2D Animations");
	const html = renderStatus({ activity: recordTools(activity, [call]), status: "done" });
	expect(html.match(/2D Animations/gi)).toHaveLength(2);
	expect(html).toContain("1m 59s of narration");
	expect(html).toContain("Ran 2D Animations");
});

test("reconnecting preserves repeated calls by index and interleaves updates across reload", () => {
	const first = recordTools(running, [call]);
	const next = recordStep(first, "Checking the narration");
	const both = recordTools(next, [call, call]);
	expect(recordTools(both, [call])).toBe(both);
	expect(recordTools(both, [call, call])).toBe(both);
	expect(recordStep(next, "Checking the narration")).toBe(next);
	const saved = serializeMessagesForPersistence([{
		...reply, text: "Your video is ready.", status: "done", thoughtSeconds: 2,
		activity: { ...both, endedAt: 565000 },
	}]);
	const [restored] = normalizeHydratedMessages(JSON.parse(JSON.stringify(saved)));
	expect(restored).toEqual(saved[0]);
	const html = renderStatus(restored as GeminiModelMessage);
	expect(html).toContain("Worked for 9m 24s");
	expect(html).toContain('aria-expanded="false"');
	expect(html.match(/Ran 2D Animations/g)).toHaveLength(2);
	expect(html.indexOf("Ran 2D Animations")).toBeLessThan(html.indexOf("Checking the narration"));
	expect(html.lastIndexOf("Ran 2D Animations")).toBeGreaterThan(html.indexOf("Checking the narration"));
	expect(html).not.toContain("Verbose model notes");
	expect(JSON.stringify(saved)).not.toContain("private log");
	expect(html).not.toContain("Stop");
});

test("failed results stay distinct from completed calls, and old chats retain their labels", () => {
	const activity = recordTools(running, [{ toolName: "audio_mix", result: { success: false } }]);
	const html = renderStatus({ status: "error", activity });
	expect(html).toContain("audio mix failed");
	expect(html).not.toContain("Ran audio mix");
	expect(html).not.toContain("Stop");
	expect(renderStatus({ status: "done", toolLabels: ["Camera movement"] })).toContain("Camera movement");
	expect(renderStatus({ status: "done", text: "Answer" })).toBe("");
	expect(renderStatus({ status: "stopped" })).toBe("");
});

test("elapsed work time uses whole seconds, including hours, without negative clock skew", () => {
	expect(formatWorkTime(-10)).toBe("0s");
	expect(formatWorkTime(2999)).toBe("2s");
	expect(formatWorkTime(60000)).toBe("1m 0s");
	expect(formatWorkTime(3661000)).toBe("1h 1m 1s");
});

test("timestamped disclosures preserve safe result measurements after saving and reloading", () => {
	const step = recordStep(checking, "Reading your request", undefined, 1500);
	const activity = recordTools(step, [{
		...call, startedAt: 2100, completedAt: 8500,
		result: { ...call.result, sceneCount: 8, durationSeconds: 30, prompt: "private prompt", streamUrl: "private url" },
	}]);
	const [saved] = normalizeHydratedMessages(JSON.parse(JSON.stringify(serializeMessagesForPersistence([
		{ ...reply, activity, status: "done" },
	]))));
	if (saved?.role !== "model") throw Error("Missing saved reply");
	expect(saved.activity?.tools[0]).toMatchObject({ at: 8500, elapsedMs: 6400, output: "30s · 8 scenes" });
	expect(JSON.stringify(saved.activity)).not.toContain("private");
	const html = renderStatus(saved);
	expect(html).toContain("Reading your request");
	expect(html.match(/aria-expanded="false"/g)).toHaveLength(3);
	expect(html).toContain("1970-01-01T00:00:08.500Z");
	expect(html).toContain("text-black dark:text-zinc-300");
	expect(html).not.toContain("Verbose model notes");
});
