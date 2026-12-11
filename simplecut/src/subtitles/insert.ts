import type { EditorCore } from "@/core";
import {
	AddTrackCommand,
	BatchCommand,
	InsertElementCommand,
	RemoveTrackCommand,
} from "@/commands";
import type { Command } from "@/commands/base-command";
import type { TimelineTrack } from "@/timeline/types";
import { buildSubtitleTextElement } from "./build-subtitle-text-element";
import {
	isCaptionOrSubtitleTrack,
	normalizeSubtitleCues,
} from "./caption-track-utils";
import type { SubtitleCue } from "./types";

export { isCaptionOrSubtitleTrack, normalizeSubtitleCues };

export function insertCaptionChunksAsTextTrack({
	editor,
	captions,
}: {
	editor: EditorCore;
	captions: SubtitleCue[];
}): string | null {
	const normalized = normalizeSubtitleCues(captions);
	if (normalized.length === 0) {
		return null;
	}

	const scene = editor.scenes.getActiveSceneOrNull();
	const captionsTrackId = scene?.captions?.trackId;
	const existingCaptionTrackIndices: number[] = [];
	const existingCaptionTracks: TimelineTrack[] = [];

	if (scene) {
		scene.tracks.overlay.forEach((track, idx) => {
			if (isCaptionOrSubtitleTrack(track, captionsTrackId)) {
				existingCaptionTrackIndices.push(idx);
				existingCaptionTracks.push(track);
			}
		});
	}

	const targetIndex =
		existingCaptionTrackIndices.length > 0 ? existingCaptionTrackIndices[0]! : 0;
	const removeCommands: Command[] = existingCaptionTracks.map(
		(track) => new RemoveTrackCommand(track.id),
	);

	const addTrackCommand = new AddTrackCommand({
		type: "text",
		index: targetIndex,
	});
	const trackId = addTrackCommand.getTrackId();
	const canvasSize = editor.project.getActive().settings.canvasSize;
	const insertCommands = normalized.map(
		(caption, index) =>
			new InsertElementCommand({
				placement: { mode: "explicit", trackId },
				element: buildSubtitleTextElement({
					index,
					caption,
					canvasSize,
				}),
			}),
	);
	editor.command.execute({
		command: new BatchCommand([
			...removeCommands,
			addTrackCommand,
			...insertCommands,
		]),
	});

	return trackId;
}
