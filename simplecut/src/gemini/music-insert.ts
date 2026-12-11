import type { EditorCore } from "@/core";
import { AddTrackCommand, BatchCommand, InsertElementCommand } from "@/commands";
import { mediaTimeFromSeconds } from "@/wasm";

export function insertLyriaMusicTrack({
	editor,
	audioUrl,
	title,
	durationSeconds,
}: {
	editor: EditorCore;
	audioUrl: string;
	title?: string;
	durationSeconds?: number;
}): string | null {
	if (!audioUrl) return null;

	const duration = durationSeconds || 15;
	const addTrackCommand = new AddTrackCommand({ type: "audio" });
	const trackId = addTrackCommand.getTrackId();

	const insertElementCommand = new InsertElementCommand({
		placement: { mode: "explicit", trackId },
		element: {
			type: "audio",
			sourceType: "library",
			sourceUrl: audioUrl,
			name: title || "AI Music Track",
			duration: mediaTimeFromSeconds({ seconds: duration }),
			startTime: mediaTimeFromSeconds({ seconds: 0 }),
			trimStart: mediaTimeFromSeconds({ seconds: 0 }),
			trimEnd: mediaTimeFromSeconds({ seconds: 0 }),
			sourceDuration: mediaTimeFromSeconds({ seconds: duration }),
			params: {},
		},
	});

	editor.command.execute({
		command: new BatchCommand([addTrackCommand, insertElementCommand]),
	});

	return trackId;
}
