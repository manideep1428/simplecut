import { hasKeyframesForPath, upsertPathKeyframe } from "@/animation";
import {
	AddMediaAssetCommand,
	BatchCommand,
	type Command,
	SplitElementsCommand,
	TracksSnapshotCommand,
	UpdateElementsCommand,
} from "@/commands";
import { EditorCore } from "@/core";
import { processMediaAssets } from "@/media/processing";
import {
	coerceParamValue,
	getParamChannelLayout,
	parseColorToLinearRgba,
	type ParamValue,
} from "@/params";
import { getElementParam, writeElementParamValue } from "@/params/registry";
import { getSourceTimeAtClipTime } from "@/retime";
import type { ElementRef, TimelineElement } from "@/timeline";
import {
	type MediaTime,
	ZERO_MEDIA_TIME,
	mediaTimeFromSeconds,
	roundFrameTime,
	roundMediaTime,
} from "@/wasm";
import type { GeminiPropertyChange } from "../protocol";
import { formatTimelineRange, getElementFingerprint } from "./capture";
import type { GeminiEditTarget } from "./types";

function getElement({ target }: { target: GeminiEditTarget }): TimelineElement | null {
	const [entry] = EditorCore.getInstance().timeline.getElementsWithTracks({
		elements: [{ trackId: target.trackId, elementId: target.elementId }],
	});
	return entry?.element ?? null;
}

function formatValue({ value }: { value: ParamValue }): string {
	if (typeof value === "boolean") return value ? "On" : "Off";
	if (typeof value === "number") {
		return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, "");
	}
	return value.length > 40 ? `“${value.slice(0, 40)}…”` : `“${value}”`;
}

/**
 * Applies Gemini's property changes as one undoable step. Keyframed
 * properties get a keyframe at the picked time, as in the properties panel.
 */
export function applyPropertyChanges({
	target,
	changes,
}: {
	target: GeminiEditTarget;
	changes: GeminiPropertyChange[];
}): { command: Command; applied: Array<{ label: string; value: string }> } {
	const element = getElement({ target });
	if (!element) throw new Error("The element was removed before the edit finished.");

	const localTime = roundMediaTime({
		time: Math.min(Math.max(target.time - element.startTime, 0), element.duration),
	});
	let next = element;
	const applied: Array<{ label: string; value: string }> = [];

	for (const change of changes) {
		const param = getElementParam({ element: next, key: change.key });
		if (!param) continue;
		const value = coerceParamValue({ param, value: change.value });
		if (value === null) continue;
		if (param.type === "color" && !parseColorToLinearRgba({ color: String(value) })) {
			continue;
		}

		const isKeyframed =
			param.keyframable !== false &&
			hasKeyframesForPath({ animations: next.animations, propertyPath: param.key });
		next = isKeyframed
			? {
					...next,
					animations: upsertPathKeyframe({
						animations: next.animations,
						propertyPath: param.key,
						time: localTime,
						value,
						channelLayout: getParamChannelLayout({ param }),
						coerceValue: ({ value: nextValue }) =>
							coerceParamValue({ param, value: nextValue }),
					}),
				}
			: writeElementParamValue({ element: next, param, value });
		applied.push({ label: param.label, value: formatValue({ value }) });
	}

	if (applied.length === 0) {
		throw new Error("Gemini's changes didn't fit this element. Try describing the edit differently.");
	}

	// Only params and keyframes change, so timing rules don't run.
	const command = new UpdateElementsCommand({
		updates: [
			{
				trackId: target.trackId,
				elementId: target.elementId,
				patch: { params: next.params, animations: next.animations },
			},
		],
	});
	EditorCore.getInstance().command.execute({ command });
	return { command, applied };
}

export interface AppliedMedia {
	command: Command;
	/** False when the clip changed while Gemini worked; the result went to media only. */
	applied: boolean;
	assetName: string;
	thumbnailUrl?: string;
	/** The rest of a long clip after the edited segment. */
	next?: ElementRef & { rangeLabel: string };
}

async function importResult({ file }: { file: File }) {
	const [asset] = await processMediaAssets({ files: [file] });
	if (!asset) {
		throw new Error("Couldn't import Gemini's result. Check that there's enough browser storage.");
	}
	// Generated media shouldn't change the project's frame rate.
	return { ...asset, fps: undefined };
}

function roundToFrame({ time }: { time: number }): MediaTime {
	const fps = EditorCore.getInstance().project.getActive().settings.fps;
	return roundFrameTime({ time: roundMediaTime({ time }), fps });
}

/**
 * Adds an edited image or video to the project and puts it in place of the
 * picked media, as one undoable step. A long clip is split so only the
 * edited segment changes; the rest keeps the original footage.
 */
export async function applyMediaResult({
	target,
	file,
}: {
	target: GeminiEditTarget;
	file: File;
}): Promise<AppliedMedia> {
	const editor = EditorCore.getInstance();
	const projectId = editor.project.getActive().metadata.id;
	const asset = await importResult({ file });
	const addAsset = new AddMediaAssetCommand({ projectId, asset });
	const assetId = addAsset.getAssetId();
	const result = { assetName: asset.name, thumbnailUrl: asset.thumbnailUrl };

	const element = getElement({ target });
	if (
		!element ||
		(element.type !== "image" && element.type !== "video") ||
		getElementFingerprint({ element }) !== target.fingerprint
	) {
		editor.command.execute({ command: addAsset });
		return { command: addAsset, applied: false, ...result };
	}

	if (element.type === "image" || !target.video) {
		const command = new BatchCommand([
			addAsset,
			new UpdateElementsCommand({
				updates: [
					{
						trackId: target.trackId,
						elementId: target.elementId,
						patch: { mediaId: assetId },
					},
				],
			}),
		]);
		editor.command.execute({ command });
		return { command, applied: true, ...result };
	}

	// Build the split timeline without recording history, then record the
	// whole change (new media, splits, replacement) as one undo step.
	const before = editor.scenes.getActiveScene().tracks;
	const range = target.video;
	const elementEnd = element.startTime + element.duration;
	const rate = getSourceTimeAtClipTime({ clipTime: 1, retime: element.retime });
	const resultTicks = mediaTimeFromSeconds({ seconds: asset.duration ?? 0 });
	// If Gemini's clip runs short, the original footage resumes where it ends.
	const editedLength = Math.max(
		1,
		Math.min(range.end - range.start, roundToFrame({ time: resultTicks / rate })),
	);
	const editedEnd = roundMediaTime({ time: range.start + editedLength });

	let middle: ElementRef = { trackId: target.trackId, elementId: target.elementId };
	let rest: ElementRef | undefined;
	let next: AppliedMedia["next"];
	try {
		if (range.start > element.startTime) {
			const split = new SplitElementsCommand({ elements: [middle], splitTime: range.start });
			split.execute();
			middle = split.getRightSideElements()[0] ?? middle;
		}
		if (editedEnd < elementEnd) {
			const split = new SplitElementsCommand({ elements: [middle], splitTime: editedEnd });
			split.execute();
			rest = split.getRightSideElements()[0];
			if (rest) {
				next = {
					...rest,
					rangeLabel: formatTimelineRange({
						start: editedEnd,
						end: roundMediaTime({
							time: Math.min(elementEnd, editedEnd + range.maxLength),
						}),
					}),
				};
			}
		}

		// Splitting adds "(left)" and "(right)"; the untouched parts are still the
		// original clip, so they keep its name.
		const keepName = (ref: ElementRef) => ({ ...ref, patch: { name: element.name } });
		new UpdateElementsCommand({
			updates: [
				{
					...middle,
					patch: {
						mediaId: assetId,
						name: `${element.name.replace(/ \(AI edit\)$/, "")} (AI edit)`,
						trimStart: ZERO_MEDIA_TIME,
						trimEnd: roundMediaTime({
							time: Math.max(0, resultTicks - editedLength * rate),
						}),
						sourceDuration: resultTicks,
					},
				},
				...(middle.elementId !== target.elementId
					? [keepName({ trackId: target.trackId, elementId: target.elementId })]
					: []),
				...(rest ? [keepName(rest)] : []),
			],
		}).execute();
	} catch (error) {
		editor.timeline.updateTracks(before);
		throw error;
	}

	const after = editor.scenes.getActiveScene().tracks;
	editor.timeline.updateTracks(before);
	const command = new BatchCommand([addAsset, new TracksSnapshotCommand({ before, after })]);
	editor.command.execute({ command });
	editor.selection.setSelectedElements({ elements: [middle] });

	return { command, applied: true, next, ...result };
}

/** Undoes an applied edit if nothing else was done since. */
export function undoEdit({ command }: { command: Command }): boolean {
	const editor = EditorCore.getInstance();
	if (editor.command.getLastCommand() !== command) return false;
	editor.command.undo();
	return true;
}

export function canUndoEdit({ command }: { command: Command }): boolean {
	return EditorCore.getInstance().command.getLastCommand() === command;
}
