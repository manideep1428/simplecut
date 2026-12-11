import { toast } from "sonner";
import type { Command } from "@/commands";
import { EditorCore } from "@/core";
import type { ElementWithBounds } from "@/preview/element-bounds";
import { generateUUID } from "@/utils/id";
import { roundMediaTime, TICKS_PER_SECOND } from "@/wasm";
import {
	useGeminiChatStore,
	type GeminiModelMessage,
	type GeminiUserMessage,
} from "../chat-store";
import {
	base64ToBlob,
	deleteGeminiFile,
	downloadGeminiFile,
	streamGeminiEdit,
	uploadGeminiFile,
	waitForGeminiFile,
} from "../client";
import {
	GEMINI_IMAGE_EDIT_MODEL_LABEL,
	GEMINI_MODEL_LABEL,
	GEMINI_VIDEO_EDIT_MODEL_LABEL,
} from "../constants";
import { focusGeminiPrompt } from "../focus";
import { beginGeneration, endGeneration, getErrorMessage } from "../generation";
import type {
	GeminiEditEvent,
	GeminiEditGenerateRequest,
	GeminiEditPlan,
} from "../protocol";
import { applyMediaResult, applyPropertyChanges, undoEdit } from "./apply";
import {
	captureEditTarget,
	formatTimelineRange,
	type GeminiCanvasPick,
	getEditableElementsAtPlayhead,
	getElementFingerprint,
	getElementLabel,
	getSourceSecondsAt,
	rankPickedElements,
	seekIntoElement,
} from "./capture";
import {
	cutVideoSegment,
	fitImageToAspect,
	fitVideoToAspect,
	type PreparedSource,
	prepareImageSource,
} from "./source";
import type {
	GeminiEditProgress,
	GeminiEditStage,
	GeminiEditTarget,
	GeminiEditTargetSummary,
} from "./types";

/** Full targets of sent edits, by user message id, so they can be retried. */
const sentTargets = new Map<string, GeminiEditTarget>();
/** Undo steps of applied edits, by model message id. */
const appliedCommands = new Map<string, Command>();
/** Overlapping elements offered in the target chip. */
const MAX_ALTERNATIVES = 3;

function getState() {
	return useGeminiChatStore.getState();
}

export function getRangeLabel({
	target,
}: {
	target: Pick<GeminiEditTarget, "video">;
}): string | undefined {
	return target.video
		? formatTimelineRange({ start: target.video.start, end: target.video.end })
		: undefined;
}

function summarize({ target }: { target: GeminiEditTarget }): GeminiEditTargetSummary {
	return {
		elementType: target.elementType,
		label: target.label,
		areaLabel: target.areaLabel,
		rangeLabel: getRangeLabel({ target }),
		thumbnail: target.thumbnail,
	};
}

// Picking -------------------------------------------------------------------

export const CURSOR_AGENT_UNDER_CONSTRUCTION_MESSAGE =
	"Cursor Agent Mode (A) is currently under construction.";

export function startPicking(): void {
	stopPicking();
	toast.info(CURSOR_AGENT_UNDER_CONSTRUCTION_MESSAGE);
}

export function stopPicking(): void {
	getState().setPicking(false);
	getState().setCursorAgentMode(false);
}

export function togglePicking(): void {
	startPicking();
}

/**
 * Toggles Cursor Agent Mode ("A" button) — currently under construction.
 */
export async function toggleCursorAgentMode(): Promise<void> {
	stopPicking();
	toast.info(CURSOR_AGENT_UNDER_CONSTRUCTION_MESSAGE);
}

async function captureAndSet({
	capture,
}: {
	capture: () => Promise<GeminiEditTarget>;
}): Promise<boolean> {
	const state = getState();
	if (state.isCapturingTarget) return false;
	state.setCapturingTarget(true);
	try {
		const target = await capture();
		const next = getState();
		const wasAgentMode = next.cursorAgentMode;
		next.setEditTarget(target);
		next.setPicking(false);
		next.setCursorAgentMode(false);
		next.setOpen(true);
		focusGeminiPrompt();

		// If Cursor Agent Mode was active, automatically send the selection to AI!
		if (wasAgentMode) {
			const prompt =
				next.draftText.trim() ||
				`Analyze and edit this selected ${target.elementType} (${target.elementName})`;
			next.setDraftText(prompt);
			void sendEdit();
		}

		return true;
	} catch (error) {
		toast.error("Couldn't pick that for Gemini", {
			description: getErrorMessage({ error, fallback: "Please try again." }),
		});
		return false;
	} finally {
		getState().setCapturingTarget(false);
	}
}

/** Picks the best editable element under a click or box on the preview. */
export async function pickOnCanvas({
	pick,
}: {
	pick: Exclude<GeminiCanvasPick, { kind: "whole" }>;
}): Promise<boolean> {
	const candidates = rankPickedElements({
		elements: getEditableElementsAtPlayhead(),
		pick,
	});
	const [hit] = candidates;
	if (!hit) {
		toast.info("Nothing to edit there", {
			description: "Click a video, image, text, sticker or graphic in the preview.",
		});
		return false;
	}
	return capturePick({ pick, chosen: hit, candidates });
}

function capturePick({
	pick,
	chosen,
	candidates,
}: {
	pick: Exclude<GeminiCanvasPick, { kind: "whole" }>;
	chosen: ElementWithBounds;
	candidates: ElementWithBounds[];
}): Promise<boolean> {
	const alternatives = candidates
		.filter((candidate) => candidate !== chosen)
		.slice(0, MAX_ALTERNATIVES)
		.map((candidate) => ({
			trackId: candidate.trackId,
			elementId: candidate.elementId,
			label: getElementLabel({ element: candidate.element }),
		}));
	return captureAndSet({
		capture: async () => ({
			...(await captureEditTarget({
				trackId: chosen.trackId,
				elementId: chosen.elementId,
				pick,
			})),
			canvasPick: pick,
			alternatives,
		}),
	});
}

/**
 * Edits another element under the same click or box instead, for when
 * elements overlap (text over a video, for example).
 */
export async function switchEditTarget({
	trackId,
	elementId,
}: {
	trackId: string;
	elementId: string;
}): Promise<boolean> {
	const pick = getState().editTarget?.canvasPick;
	if (!pick) return false;
	const candidates = rankPickedElements({
		elements: getEditableElementsAtPlayhead(),
		pick,
	});
	const chosen = candidates.find(
		(candidate) => candidate.trackId === trackId && candidate.elementId === elementId,
	);
	if (!chosen) {
		toast.info("That element isn't under the pick anymore", {
			description: "Pick again in the preview.",
		});
		return false;
	}
	return capturePick({ pick, chosen, candidates });
}

/** Picks a whole element, from the timeline menu. */
export async function pickWholeElement({
	trackId,
	elementId,
}: {
	trackId: string;
	elementId: string;
}): Promise<boolean> {
	seekIntoElement({ trackId, elementId });
	return captureAndSet({
		capture: () => captureEditTarget({ trackId, elementId, pick: { kind: "whole" } }),
	});
}

export function clearEditTarget(): void {
	getState().setEditTarget(null);
}

/**
 * Moves the 10 s segment of a long clip earlier or later and captures the
 * frame at its middle, so the person can choose which part gets edited.
 */
export async function shiftVideoRange({
	direction,
}: {
	direction: -1 | 1;
}): Promise<void> {
	const target = getState().editTarget;
	const range = target?.video;
	if (!target || !range) return;

	const length = range.end - range.start;
	const start = roundMediaTime({
		time: Math.min(
			Math.max(range.start + direction * length, range.clipStart),
			range.clipEnd - length,
		),
	});
	if (start === range.start) return;

	const editor = EditorCore.getInstance();
	editor.playback.pause();
	editor.playback.seek({ time: roundMediaTime({ time: start + length / 2 }) });
	await captureAndSet({
		capture: async () => ({
			...(await captureEditTarget({
				trackId: target.trackId,
				elementId: target.elementId,
				pick: { kind: "whole" },
				area: target.area,
				videoStart: start,
			})),
			presetEditPrompt: target.presetEditPrompt,
		}),
	});
}

// Running edits ---------------------------------------------------------------

function createModelMessage({ target }: { target: GeminiEditTarget }): GeminiModelMessage {
	return {
		id: generateUUID(),
		role: "model",
		text: "",
		thoughts: "",
		processingSteps: 0,
		status: "streaming",
		edit: {
			elementType: target.elementType,
			stage: "preparing",
			stageStartedAt: Date.now(),
			rangeLabel: getRangeLabel({ target }),
		},
	};
}

/** Sends the draft as an edit of the picked element. */
export async function sendEdit(): Promise<void> {
	const state = getState();
	const target = state.editTarget;
	const prompt = state.draftText.trim();
	if (!target || !prompt || state.isGenerating || state.isCapturingTarget) return;

	const userMessage: GeminiUserMessage = {
		id: generateUUID(),
		role: "user",
		text: prompt,
		attachments: [],
		editTarget: summarize({ target }),
	};
	const modelMessage = createModelMessage({ target });
	sentTargets.set(userMessage.id, target);

	state.setDraftText("");
	state.setEditTarget(null);
	state.addMessages([userMessage, modelMessage]);
	await runEdit({ target, prompt, modelMessageId: modelMessage.id });
}

/** Runs a failed or stopped edit again, if its user message was an edit. */
export async function retryEditTurn({
	userMessage,
	failedMessageId,
}: {
	userMessage: GeminiUserMessage;
	failedMessageId: string;
}): Promise<boolean> {
	const target = sentTargets.get(userMessage.id);
	if (!target) return false;

	const state = getState();
	const modelMessage = createModelMessage({ target });
	state.removeMessages([failedMessageId]);
	state.addMessages([modelMessage]);
	await runEdit({ target, prompt: userMessage.text, modelMessageId: modelMessage.id });
	return true;
}

/** Repeats a video edit on the next segment of the same clip. */
export async function continueOnNextPart({
	messageId,
}: {
	messageId: string;
}): Promise<void> {
	const state = getState();
	const message = state.messages.find(
		(candidate): candidate is GeminiModelMessage =>
			candidate.id === messageId && candidate.role === "model",
	);
	const outcome = message?.edit?.outcome;
	const editPrompt = message?.edit?.editPrompt;
	if (state.isGenerating || outcome?.kind !== "media" || !outcome.next || !editPrompt) {
		return;
	}

	const editor = EditorCore.getInstance();
	const next = outcome.next;
	const [entry] = editor.timeline.getElementsWithTracks({ elements: [next] });
	if (!entry) {
		toast.error("The rest of the clip was moved or removed.");
		return;
	}

	const { element } = entry;
	editor.playback.pause();
	editor.playback.seek({
		time: roundMediaTime({
			time: element.startTime + Math.min(element.duration / 2, 5 * TICKS_PER_SECOND),
		}),
	});
	const ok = await captureAndSet({
		capture: async () => ({
			...(await captureEditTarget({
				trackId: next.trackId,
				elementId: next.elementId,
				pick: { kind: "whole" },
				videoStart: element.startTime,
			})),
			presetEditPrompt: editPrompt,
		}),
	});
	if (!ok) return;

	const target = getState().editTarget;
	if (!target) return;
	getState().setDraftText(`Same edit on ${getRangeLabel({ target }) ?? "the next part"}`);
	await sendEdit();
}

export function undoEditFromMessage({ messageId }: { messageId: string }): void {
	const command = appliedCommands.get(messageId);
	if (!command || !undoEdit({ command })) {
		toast.info("Undo with Ctrl+Z", {
			description: "Other changes were made after this edit.",
		});
		return;
	}
	appliedCommands.delete(messageId);
	getState().updateModelMessage({
		id: messageId,
		update: (message) =>
			message.edit?.outcome && message.edit.outcome.kind !== "none"
				? {
						...message,
						edit: {
							...message.edit,
							outcome: { ...message.edit.outcome, undone: true },
						},
					}
				: message,
	});
}

export function getAppliedCommand({ messageId }: { messageId: string }): Command | null {
	return appliedCommands.get(messageId) ?? null;
}

function stageLabelModel({ stage }: { stage: GeminiEditStage }): string | undefined {
	return stage === "planning" ? GEMINI_MODEL_LABEL : undefined;
}

async function readEditStream({
	body,
	signal,
	onStatus,
}: {
	body: Parameters<typeof streamGeminiEdit>[0]["body"];
	signal: AbortSignal;
	onStatus: (event: Extract<GeminiEditEvent, { type: "status" }>) => void;
}): Promise<GeminiEditEvent[]> {
	const events: GeminiEditEvent[] = [];
	let error: string | null = null;
	await streamGeminiEdit({
		body,
		signal,
		onEvent: (event) => {
			if (event.type === "status") onStatus(event);
			else if (event.type === "error") error = event.message;
			else events.push(event);
		},
	});
	if (error) throw new Error(error);
	if (!events.some((event) => event.type === "done")) {
		throw new Error("The connection closed before Gemini finished.");
	}
	return events;
}

async function runEdit({
	target,
	prompt,
	modelMessageId,
}: {
	target: GeminiEditTarget;
	prompt: string;
	modelMessageId: string;
}): Promise<void> {
	const controller = beginGeneration();
	const { signal } = controller;
	const uploadedFiles: string[] = [];

	const updateMessage = (change: (message: GeminiModelMessage) => GeminiModelMessage) =>
		getState().updateModelMessage({ id: modelMessageId, update: change });
	const updateEdit = (patch: Partial<GeminiEditProgress>) =>
		updateMessage((message) =>
			message.edit ? { ...message, edit: { ...message.edit, ...patch } } : message,
		);
	const setStage = ({
		stage,
		model,
		progress,
	}: {
		stage: GeminiEditStage;
		model?: string;
		progress?: number;
	}) =>
		updateEdit({
			stage,
			model: model ?? stageLabelModel({ stage }),
			progress,
			stageStartedAt: Date.now(),
		});
	const addNotes = (notes: string[]) => {
		if (notes.length === 0) return;
		updateMessage((message) =>
			message.edit
				? {
						...message,
						edit: { ...message.edit, notes: [...(message.edit.notes ?? []), ...notes] },
					}
				: message,
		);
	};

	try {
		// 1. Plan, unless this repeats an earlier edit.
		let plan: GeminiEditPlan;
		if (target.presetEditPrompt) {
			plan = {
				action: "generate",
				target: target.elementName,
				summary: "Repeating the same edit on this part of the clip.",
				editPrompt: target.presetEditPrompt,
			};
		} else {
			setStage({ stage: "planning" });
			const events = await readEditStream({
				body: {
					mode: "plan",
					prompt,
					element: {
						type: target.elementType,
						name: target.elementName,
						properties: target.properties,
					},
					canvas: target.canvas,
					area: target.area,
					markedFrame: target.markedFrame,
					contextFrame: target.contextFrame,
				},
				signal,
				onStatus: () => {},
			});
			const planEvent = events.find(
				(event): event is Extract<GeminiEditEvent, { type: "plan" }> =>
					event.type === "plan",
			);
			if (!planEvent) throw new Error("Gemini didn't return a plan.");
			plan = planEvent;
		}

		updateMessage((message) => ({ ...message, text: plan.summary }));
		updateEdit({ target: plan.target, editPrompt: plan.editPrompt });

		if (plan.action === "none") {
			finish({ updateMessage, outcome: { kind: "none" } });
			return;
		}

		if (plan.action === "properties") {
			setStage({ stage: "applying" });
			const { command, applied } = applyPropertyChanges({
				target,
				changes: plan.changes ?? [],
			});
			appliedCommands.set(modelMessageId, command);
			finish({ updateMessage, outcome: { kind: "properties", changes: applied } });
			return;
		}

		// 2. Prepare the picture: shrink big images, cut long or big videos.
		const editor = EditorCore.getInstance();
		const asset = editor.media.getAssets().find((candidate) => candidate.id === target.mediaId);
		if (!asset) throw new Error("The media for this clip is missing.");

		const element = editor.timeline.getElementsWithTracks({
			elements: [{ trackId: target.trackId, elementId: target.elementId }],
		})[0]?.element;
		if (!element || getElementFingerprint({ element }) !== target.fingerprint) {
			throw new Error("The clip changed after you picked it. Pick it again.");
		}

		setStage({ stage: "preparing", progress: target.video ? 0 : undefined });
		let source: PreparedSource;
		if (target.elementType === "video" && target.video) {
			const startSeconds = getSourceSecondsAt({ element, time: target.video.start });
			const endSeconds = getSourceSecondsAt({ element, time: target.video.end });
			if (target.video.isCut) {
				addNotes([
					`Gemini edits up to 10 s of video, so ${getRangeLabel({ target })} was cut out, edited and put back in place.`,
				]);
			}
			source = await cutVideoSegment({
				asset,
				startSeconds,
				endSeconds,
				signal,
				onProgress: (progress) => updateEdit({ progress }),
			});
		} else {
			source = await prepareImageSource({ asset });
		}
		addNotes(source.notes);

		// 3. Upload and wait until Gemini has processed it.
		setStage({ stage: "uploading", progress: 0 });
		const uploaded = await uploadGeminiFile({
			file: source.blob,
			mimeType: source.mimeType,
			displayName: `${target.elementName} (edit source)`,
			signal,
			onProgress: (progress) => updateEdit({ progress }),
		});
		uploadedFiles.push(uploaded.name);
		updateEdit({ progress: 1 });
		if (uploaded.state !== "ACTIVE") {
			await waitForGeminiFile({ name: uploaded.name, signal });
		}

		// 4. Repaint.
		const isVideo = target.elementType === "video";
		const generateModel = isVideo
			? GEMINI_VIDEO_EDIT_MODEL_LABEL
			: GEMINI_IMAGE_EDIT_MODEL_LABEL;
		setStage({ stage: "generating", model: generateModel });
		const request: GeminiEditGenerateRequest = {
			mode: "generate",
			elementType: isVideo ? "video" : "image",
			editPrompt: plan.editPrompt ?? prompt,
			canvas: target.canvas,
			area: target.area,
			markedFrame: target.area.kind === "whole" ? undefined : target.markedFrame,
			source: {
				name: uploaded.name,
				width: source.width,
				height: source.height,
				durationSeconds: source.durationSeconds,
			},
		};
		const events = await readEditStream({
			body: request,
			signal,
			onStatus: (event) =>
				setStage({
					stage: event.stage,
					model: event.stage === "generating" ? (event.model ?? generateModel) : undefined,
				}),
		});

		// 5. Get the result back and fit it to the original's shape.
		const originalAspect = target.sourceSize
			? target.sourceSize.width / target.sourceSize.height
			: source.width / source.height;
		let resultBlob: Blob;
		const baseName = target.elementName
			.replace(/ \(AI edit\)$/, "")
			.replace(/\.[a-z0-9]{2,5}$/i, "");
		let fileName: string;

		if (isVideo) {
			const videoEvent = events.find(
				(event): event is Extract<GeminiEditEvent, { type: "video" }> =>
					event.type === "video",
			);
			if (!videoEvent) throw new Error("Gemini didn't return a video.");
			if (videoEvent.fileName) {
				uploadedFiles.push(videoEvent.fileName);
				setStage({ stage: "downloading", progress: 0 });
				resultBlob = await downloadGeminiFile({
					name: videoEvent.fileName,
					signal,
					onProgress: (progress) => updateEdit({ progress }),
				});
			} else if (videoEvent.data) {
				resultBlob = base64ToBlob({ data: videoEvent.data, mimeType: videoEvent.mimeType });
			} else {
				throw new Error("Gemini didn't return a video.");
			}

			setStage({ stage: "applying", progress: 0 });
			const fitted = await fitVideoToAspect({
				blob: new Blob([resultBlob], { type: "video/mp4" }),
				aspect: originalAspect,
				signal,
				onProgress: (progress) => updateEdit({ progress }),
			});
			if (fitted.cropped) addNotes(["Gemini's video was cropped back to the clip's shape."]);
			resultBlob = fitted.blob;
			const range = getRangeLabel({ target });
			fileName = `${baseName} (AI edit${range ? ` ${range}` : ""}).mp4`;
		} else {
			const imageEvent = events.find(
				(event): event is Extract<GeminiEditEvent, { type: "image" }> =>
					event.type === "image",
			);
			if (!imageEvent) throw new Error("Gemini didn't return an image.");
			setStage({ stage: "applying" });
			const fitted = await fitImageToAspect({
				blob: base64ToBlob({ data: imageEvent.data, mimeType: imageEvent.mimeType }),
				aspect: originalAspect,
			});
			if (fitted.cropped) addNotes(["Gemini's image was cropped back to the original shape."]);
			resultBlob = fitted.blob;
			fileName = `${baseName} (AI edit).${resultBlob.type === "image/jpeg" ? "jpg" : "png"}`;
		}

		// 6. Put it in place as one undoable step.
		signal.throwIfAborted();
		setStage({ stage: "applying" });
		const applied = await applyMediaResult({
			target,
			file: new File([resultBlob], fileName, { type: resultBlob.type }),
		});
		appliedCommands.set(modelMessageId, applied.command);
		if (!applied.applied) {
			addNotes([
				"The clip changed while Gemini worked, so the result was added to your media instead of the timeline.",
			]);
		}
		finish({
			updateMessage,
			outcome: {
				kind: "media",
				mediaKind: isVideo ? "video" : "image",
				assetName: applied.assetName,
				thumbnailUrl: applied.thumbnailUrl,
				applied: applied.applied,
				next: applied.next,
			},
		});
	} catch (error) {
		updateMessage((message) =>
			signal.aborted
				? { ...message, status: "stopped" }
				: {
						...message,
						status: "error",
						error: getErrorMessage({ error, fallback: "The edit failed." }),
					},
		);
	} finally {
		endGeneration({ controller });
		for (const name of uploadedFiles) void deleteGeminiFile({ name });
	}
}

function finish({
	updateMessage,
	outcome,
}: {
	updateMessage: (change: (message: GeminiModelMessage) => GeminiModelMessage) => void;
	outcome: NonNullable<GeminiEditProgress["outcome"]>;
}): void {
	updateMessage((message) =>
		message.edit
			? {
					...message,
					status: "done",
					edit: {
						...message.edit,
						stage: "done",
						progress: undefined,
						stageStartedAt: Date.now(),
						outcome,
					},
				}
			: message,
	);
}

export function forgetEdits(): void {
	sentTargets.clear();
	appliedCommands.clear();
}
