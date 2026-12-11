import { Command } from "@/commands/base-command";
import type { EditorCore } from "@/core";
import { DEFAULTS } from "@/timeline/defaults";
import type { SceneTracks, TextElement, TextTrack } from "@/timeline/types";
import { generateUUID } from "@/utils/id";
import { clamp } from "@/utils/math";
import { mediaTimeFromSeconds, ZERO_MEDIA_TIME } from "@/wasm";
import {
	isCaptionOrSubtitleTrack,
	normalizeSubtitleCues,
} from "@/subtitles/caption-track-utils";
import type { SubtitleCue } from "@/subtitles/types";
import { clampWordsPerCaption, groupTranscriptWords } from "./grouping";
import { CAPTION_FONTS, ensureCaptionFontsLoaded } from "./fonts";
import { loadFullFont } from "@/fonts/google-fonts";
import { SYSTEM_FONTS } from "@/fonts/system-fonts";
import { DEFAULT_CAPTION_STYLE, getCaptionPresetById } from "./presets";
import type {
	CaptionChunk,
	CaptionChunkOverride,
	CaptionStyle,
	CaptionTranscript,
	ProjectCaptionsState,
} from "./types";

export function createDefaultCaptionsState(): ProjectCaptionsState {
	return {
		transcript: null,
		style: structuredClone(DEFAULT_CAPTION_STYLE),
		overrides: {},
		hiddenChunkIds: [],
	};
}

export function getSceneCaptionsState(editor: EditorCore): ProjectCaptionsState {
	const scene = editor.scenes.getActiveSceneOrNull();
	return scene?.captions ?? createDefaultCaptionsState();
}

export function buildCaptionElementsFromChunks({
	chunks,
	style,
	overrides,
	canvasSize,
}: {
	chunks: CaptionChunk[];
	style: CaptionStyle;
	overrides: Record<string, CaptionChunkOverride>;
	canvasSize: { width: number; height: number };
}): TextElement[] {
	return chunks.map((chunk) => {
		const ov = overrides[chunk.id];
		const pos = ov?.position ?? style.position;
		const x = (clamp({ value: pos.x, min: 0.04, max: 0.96 }) - 0.5) * canvasSize.width;
		const y = (clamp({ value: pos.y, min: 0.04, max: 0.96 }) - 0.5) * canvasSize.height;
		const startTime = mediaTimeFromSeconds({ seconds: chunk.startTime });
		const duration = mediaTimeFromSeconds({
			seconds: Math.max(0.15, chunk.endTime - chunk.startTime),
		});

		return {
			...DEFAULTS.text.element,
			id: `cap_el_${chunk.id}`,
			captionChunkId: chunk.id,
			name: chunk.text.slice(0, 32) || `Caption ${chunk.index + 1}`,
			startTime,
			duration,
			trimStart: ZERO_MEDIA_TIME,
			trimEnd: ZERO_MEDIA_TIME,
			params: {
				...DEFAULTS.text.element.params,
				content: style.uppercase ? chunk.text.toUpperCase() : chunk.text,
				fontFamily: ov?.fontFamily ?? style.fontFamily,
				fontSize: ov?.fontSize ?? style.fontSize,
				color: ov?.textColor ?? style.textColor,
				textAlign: ov?.alignment ?? style.alignment,
				fontWeight: style.fontWeight >= 700 ? "bold" : "normal",
				"transform.positionX": x,
				"transform.positionY": y,
				"transform.scaleX": 1,
				"transform.scaleY": 1,
				"transform.rotate": 0,
				opacity: 1,
			},
		};
	});
}

function syncTracksWithCaptions({
	tracks,
	captions,
	canvasSize,
}: {
	tracks: SceneTracks;
	captions: ProjectCaptionsState;
	canvasSize: { width: number; height: number };
}): { tracks: SceneTracks; trackId?: string } {
	const captionTracks = tracks.overlay.filter((t) =>
		isCaptionOrSubtitleTrack(t, captions.trackId),
	);

	if (!captions.transcript || captions.transcript.words.length === 0) {
		if (captionTracks.length === 0) {
			return { tracks, trackId: captions.trackId };
		}
		const primaryTrack = captionTracks[0] as TextTrack;
		const syncedElements: TextElement[] = primaryTrack.elements.map((el) => {
			if (el.type !== "text") return el;
			const ov = el.captionChunkId ? captions.overrides[el.captionChunkId] : undefined;
			return {
				...el,
				params: {
					...el.params,
					fontFamily: ov?.fontFamily ?? captions.style.fontFamily,
					fontSize: ov?.fontSize ?? captions.style.fontSize,
					color: ov?.textColor ?? captions.style.textColor,
					textAlign: ov?.alignment ?? captions.style.alignment,
					fontWeight: captions.style.fontWeight >= 700 ? "bold" : "normal",
				},
			};
		});
		const nextOverlay = tracks.overlay.map((t) =>
			t.id === primaryTrack.id ? { ...primaryTrack, elements: syncedElements } : t,
		);
		return { tracks: { ...tracks, overlay: nextOverlay }, trackId: primaryTrack.id };
	}

	const chunks = groupTranscriptWords({
		words: captions.transcript.words,
		wordsPerCaption: captions.style.wordsPerCaption,
		hiddenChunkIds: captions.hiddenChunkIds,
	});

	const elements = buildCaptionElementsFromChunks({
		chunks,
		style: captions.style,
		overrides: captions.overrides,
		canvasSize,
	});

	if (captionTracks.length > 0) {
		const primaryTrack = captionTracks[0] as TextTrack;
		const updatedTrack: TextTrack = {
			...primaryTrack,
			name: "Captions",
			elements,
		};
		// Consolidate any duplicate/stacked caption tracks into the single canonical Captions track
		const nextOverlay = tracks.overlay
			.filter((t) => t.id === primaryTrack.id || !isCaptionOrSubtitleTrack(t, captions.trackId))
			.map((t) => (t.id === primaryTrack.id ? updatedTrack : t));
		return {
			tracks: { ...tracks, overlay: nextOverlay },
			trackId: primaryTrack.id,
		};
	}

	const newTrackId = captions.trackId ?? generateUUID();
	const newTrack: TextTrack = {
		id: newTrackId,
		name: "Captions",
		type: "text",
		elements,
		hidden: false,
	};

	return {
		tracks: { ...tracks, overlay: [newTrack, ...tracks.overlay] },
		trackId: newTrackId,
	};
}

/**
 * Undoable command for any caption transcript, style, preset, word, or position change.
 */
export class UpdateCaptionsCommand extends Command {
	private beforeCaptions: ProjectCaptionsState | undefined;
	private beforeTracks: SceneTracks | null = null;
	private afterCaptions: ProjectCaptionsState | undefined;
	private afterTracks: SceneTracks | null = null;

	constructor(
		private readonly editor: EditorCore,
		private readonly updater: (
			prev: ProjectCaptionsState,
		) => ProjectCaptionsState,
		private readonly syncTrack = true,
	) {
		super();
	}

	execute() {
		const scene = this.editor.scenes.getActiveSceneOrNull();
		if (!scene) return undefined;

		if (!this.beforeTracks) {
			this.beforeCaptions = scene.captions
				? structuredClone(scene.captions)
				: undefined;
			this.beforeTracks = structuredClone(scene.tracks);
		}

		const prev = this.beforeCaptions ?? createDefaultCaptionsState();
		const nextCaptions = this.updater(structuredClone(prev));

		let nextTracks = scene.tracks;
		if (this.syncTrack) {
			const canvasSize = this.editor.project.getActive().settings.canvasSize;
			const synced = syncTracksWithCaptions({
				tracks: scene.tracks,
				captions: nextCaptions,
				canvasSize,
			});
			nextTracks = synced.tracks;
			if (synced.trackId) {
				nextCaptions.trackId = synced.trackId;
			}
		}

		this.afterCaptions = structuredClone(nextCaptions);
		this.afterTracks = structuredClone(nextTracks);

		this.editor.scenes.updateSceneCaptions({ captions: nextCaptions });
		if (this.syncTrack) {
			this.editor.timeline.updateTracks(nextTracks);
		}
		this.editor.save.markDirty();
		return undefined;
	}

	undo(): void {
		if (!this.beforeTracks) return;
		this.editor.scenes.updateSceneCaptions({
			captions: this.beforeCaptions
				? structuredClone(this.beforeCaptions)
				: undefined,
		});
		this.editor.timeline.updateTracks(structuredClone(this.beforeTracks));
		this.editor.save.markDirty();
	}

	redo() {
		if (!this.afterTracks) return this.execute();
		this.editor.scenes.updateSceneCaptions({
			captions: this.afterCaptions
				? structuredClone(this.afterCaptions)
				: undefined,
		});
		this.editor.timeline.updateTracks(structuredClone(this.afterTracks));
		this.editor.save.markDirty();
		return undefined;
	}
}

/**
 * Shared editing actions called by BOTH the Captions Panel UI and the Gemini AI Chat.
 * Every mutation executes via CommandManager so Undo/Redo works uniformly.
 */
export const captionActions = {
	setTranscript({
		editor,
		transcript,
	}: {
		editor: EditorCore;
		transcript: CaptionTranscript;
	}) {
		editor.command.execute({
			command: new UpdateCaptionsCommand(
				editor,
				(prev) => ({
					...prev,
					transcript,
					hiddenChunkIds: [],
				}),
				true,
			),
		});
	},

	replaceFromCues({
		editor,
		cues,
	}: {
		editor: EditorCore;
		cues: SubtitleCue[];
	}): string | null {
		const normalized = normalizeSubtitleCues(cues);
		if (normalized.length === 0) return null;

		const words = normalized.flatMap((cue, cueIdx) => {
			const tokens = cue.text.split(/\s+/).filter(Boolean);
			const step = cue.duration / Math.max(1, tokens.length);
			return tokens.map((text, tokenIdx) => {
				const start = Number((cue.startTime + tokenIdx * step).toFixed(3));
				const end = Number(
					Math.max(start + 0.05, cue.startTime + (tokenIdx + 1) * step).toFixed(3),
				);
				return {
					id: `cue_${cueIdx}_${tokenIdx}_${generateUUID().slice(0, 6)}`,
					text,
					start,
					end,
				};
			});
		});
		if (words.length === 0) return null;

		const maxCueWords = normalized.reduce(
			(max, cue) => Math.max(max, cue.text.split(/\s+/).filter(Boolean).length),
			1,
		);

		editor.command.execute({
			command: new UpdateCaptionsCommand(
				editor,
				(prev) => ({
					...prev,
					transcript: {
						id: `tr_${generateUUID().slice(0, 10)}`,
						language: prev.transcript?.language ?? "auto",
						words,
						createdAt: new Date().toISOString(),
					},
					style: {
						...prev.style,
						wordsPerCaption: Math.max(
							prev.style.wordsPerCaption,
							clampWordsPerCaption(maxCueWords),
						),
					},
					hiddenChunkIds: [],
					overrides: {},
				}),
				true,
			),
		});

		return editor.scenes.getActiveSceneOrNull()?.captions?.trackId ?? "captions";
	},

	setStyleField({
		editor,
		patch,
	}: {
		editor: EditorCore;
		patch: Partial<CaptionStyle>;
	}) {
		const shouldSyncTrack =
			patch.wordsPerCaption !== undefined ||
			patch.position !== undefined ||
			patch.fontSize !== undefined ||
			patch.uppercase !== undefined ||
			patch.fontFamily !== undefined ||
			patch.textColor !== undefined ||
			patch.highlightColor !== undefined ||
			patch.rotatingHighlightColors !== undefined ||
			patch.multiColorWords !== undefined ||
			patch.alignment !== undefined;

		if (patch.fontFamily) {
			const isBundled = CAPTION_FONTS.some((f) => f.family === patch.fontFamily);
			if (isBundled) {
				void ensureCaptionFontsLoaded();
			} else if (!SYSTEM_FONTS.has(patch.fontFamily)) {
				void loadFullFont({ family: patch.fontFamily });
			}
		}

		editor.command.execute({
			command: new UpdateCaptionsCommand(
				editor,
				(prev) => ({
					...prev,
					style: {
						...prev.style,
						...patch,
						...(patch.wordsPerCaption !== undefined
							? { wordsPerCaption: clampWordsPerCaption(patch.wordsPerCaption) }
							: {}),
					},
				}),
				shouldSyncTrack,
			),
		});
	},

	applyPreset({
		editor,
		presetId,
	}: {
		editor: EditorCore;
		presetId: string;
	}): boolean {
		const preset = getCaptionPresetById(presetId);
		if (!preset) return false;

		editor.command.execute({
			command: new UpdateCaptionsCommand(
				editor,
				(prev) => ({
					...prev,
					// Preserve transcript & manual word edits! Only replace style object.
					style: structuredClone(preset.style),
				}),
				true,
			),
		});
		return true;
	},

	regroupWords({
		editor,
		wordsPerCaption,
	}: {
		editor: EditorCore;
		wordsPerCaption: number;
	}) {
		const clamped = clampWordsPerCaption(wordsPerCaption);
		editor.command.execute({
			command: new UpdateCaptionsCommand(
				editor,
				(prev) => ({
					...prev,
					style: {
						...prev.style,
						wordsPerCaption: clamped,
					},
				}),
				true,
			),
		});
	},

	moveCaption({
		editor,
		x,
		y,
		chunkId,
	}: {
		editor: EditorCore;
		x: number;
		y: number;
		chunkId?: string;
	}) {
		const pos = {
			x: clamp({ value: x, min: 0.05, max: 0.95 }),
			y: clamp({ value: y, min: 0.05, max: 0.95 }),
		};

		editor.command.execute({
			command: new UpdateCaptionsCommand(
				editor,
				(prev) => {
					if (chunkId) {
						return {
							...prev,
							overrides: {
								...prev.overrides,
								[chunkId]: {
									...prev.overrides[chunkId],
									position: pos,
								},
							},
						};
					}
					return {
						...prev,
						style: {
							...prev.style,
							position: pos,
						},
					};
				},
				true,
			),
		});
	},

	setChunkOverride({
		editor,
		chunkId,
		override,
	}: {
		editor: EditorCore;
		chunkId: string;
		override: CaptionChunkOverride;
	}) {
		editor.command.execute({
			command: new UpdateCaptionsCommand(
				editor,
				(prev) => ({
					...prev,
					overrides: {
						...prev.overrides,
						[chunkId]: {
							...prev.overrides[chunkId],
							...override,
						},
					},
				}),
				true,
			),
		});
	},

	clearChunkOverride({
		editor,
		chunkId,
	}: {
		editor: EditorCore;
		chunkId: string;
	}) {
		editor.command.execute({
			command: new UpdateCaptionsCommand(
				editor,
				(prev) => {
					const nextOverrides = { ...prev.overrides };
					delete nextOverrides[chunkId];
					return {
						...prev,
						overrides: nextOverrides,
					};
				},
				true,
			),
		});
	},

	editWord({
		editor,
		wordId,
		newText,
	}: {
		editor: EditorCore;
		wordId: string;
		newText: string;
	}) {
		const trimmed = newText.trim();
		if (!trimmed) return;

		editor.command.execute({
			command: new UpdateCaptionsCommand(
				editor,
				(prev) => {
					if (!prev.transcript) return prev;
					return {
						...prev,
						transcript: {
							...prev.transcript,
							words: prev.transcript.words.map((w) =>
								w.id === wordId ? { ...w, text: trimmed } : w,
							),
						},
					};
				},
				true,
			),
		});
	},
};
