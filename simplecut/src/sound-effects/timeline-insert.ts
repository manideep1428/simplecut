import { toClientBackendUrl } from "@/lib/env-config";
import type { EditorCore } from "@/core";
import { InsertElementCommand } from "@/commands";
import type { LibraryAudioAttribution } from "@/timeline";
import { clampDb } from "@/timeline/audio-state";
import { buildLibraryAudioElement } from "@/timeline/element-utils";
import { toElementDurationTicks } from "@/timeline/creation";
import { mediaTimeFromSeconds, type MediaTime } from "@/wasm";
import type { OpenverseSoundEffect } from "./types";

export function toLibraryAttribution(
	effect: OpenverseSoundEffect,
): LibraryAudioAttribution {
	return {
		id: effect.id,
		title: effect.title,
		creator: effect.creator,
		creatorUrl: effect.creatorUrl,
		license: effect.license,
		licenseVersion: effect.licenseVersion,
		licenseUrl: effect.licenseUrl,
		attributionText: effect.attribution,
		foreignLandingUrl: effect.foreignLandingUrl,
		source: effect.source,
		waveformUrl: effect.waveformUrl,
		tags: effect.tags,
	};
}

export function insertOpenverseSoundEffect({
	editor,
	effect,
	startTimeSeconds,
	startTimeTicks,
	gainDb,
}: {
	editor: EditorCore;
	effect: OpenverseSoundEffect;
	startTimeSeconds?: number;
	startTimeTicks?: MediaTime;
	gainDb?: number;
}): boolean {
	const sourceUrl = toClientBackendUrl(effect.streamUrl) || effect.url;
	if (!sourceUrl) return false;

	const startTime =
		startTimeTicks !== undefined
			? startTimeTicks
			: typeof startTimeSeconds === "number" && Number.isFinite(startTimeSeconds)
				? mediaTimeFromSeconds({ seconds: Math.max(0, startTimeSeconds) })
				: editor.playback.getCurrentTime();

	const element = buildLibraryAudioElement({
		sourceUrl,
		name: effect.title || "Sound Effect",
		duration: toElementDurationTicks({ seconds: effect.durationSeconds }),
		startTime,
		attribution: toLibraryAttribution(effect),
	});
	if (gainDb !== undefined) element.params.volume = clampDb(gainDb);

	editor.command.execute({
		command: new InsertElementCommand({
			placement: { mode: "auto", trackType: "audio" },
			element,
		}),
	});
	return true;
}
