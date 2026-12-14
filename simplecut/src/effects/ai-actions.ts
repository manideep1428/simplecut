import { bavkFetch } from "@/lib/bavk-client";
import { toast } from "sonner";
import type { EditorCore } from "@/core";
import { BatchCommand } from "@/commands";
import {
	AddClipEffectCommand,
	DeleteElementsCommand,
	InsertElementCommand,
	MoveElementCommand,
	RemoveClipEffectCommand,
	RemoveClipTransitionCommand,
	SetClipTransitionCommand,
	ToggleClipEffectCommand,
	UpdateClipEffectParamsCommand,
	UpdateElementsCommand,
} from "@/commands/timeline/element";
import {
	buildDefaultClipTransition,
	buildDefaultEffectInstance,
	effectsRegistry,
	registerDefaultEffects,
} from "@/effects";
import type { ParamValues } from "@/params";
import {
	buildEffectElement,
	isVisualElement,
	type TimelineElement,
	type TimelineTrack,
	type VisualElement,
} from "@/timeline";
import {
	mediaTimeFromSeconds,
	mediaTimeToSeconds,
	roundMediaTime,
} from "@/wasm";

export type EffectTargetMode =
	| "selected_clip"
	| "clip_at_playhead"
	| "timeline_range"
	| "all_clips"
	| "effect_track"
	| "clip_index";

export type EffectAiAction =
	| {
			type: "addEffect";
			effectType: string;
			target?: EffectTargetMode;
			clipIndex?: number;
			clipName?: string;
			startSeconds?: number;
			endSeconds?: number;
			durationSeconds?: number;
			params?: Record<string, number | string | boolean>;
	  }
	| {
			type: "updateEffectParam";
			effectType?: string;
			effectId?: string;
			key: string;
			value?: number | string | boolean;
			multiplier?: number;
	  }
	| {
			type: "removeEffect";
			effectType?: string;
			all?: boolean;
	  }
	| {
			type: "toggleEffect";
			effectType?: string;
			enabled: boolean;
	  }
	| {
			type: "moveOrTrimEffect";
			effectType: string;
			startSeconds?: number;
			endSeconds?: number;
			durationSeconds?: number;
	  }
	| {
			type: "setTransition";
			transitionType: string;
			target?: EffectTargetMode;
			clipIndex?: number;
			clipName?: string;
			durationSeconds?: number;
			params?: Record<string, number | string | boolean>;
	  };

function clampParamToDefinition(
	effectType: string,
	key: string,
	rawValue: number | string | boolean,
): number | string | boolean {
	if (!effectsRegistry.has(effectType)) return rawValue;
	const def = effectsRegistry.get(effectType);
	const paramDef = def.params.find((p) => p.key === key);
	if (!paramDef) return rawValue;
	if (paramDef.type === "number" && typeof rawValue === "number") {
		const min = paramDef.min ?? -Infinity;
		const max = paramDef.max ?? Infinity;
		return Math.min(max, Math.max(min, Number(rawValue.toFixed(3))));
	}
	return rawValue;
}

function getAllTracks(editor: EditorCore): TimelineTrack[] {
	const scene = editor.scenes.getActiveSceneOrNull();
	if (!scene) return [];
	return [...scene.tracks.overlay, scene.tracks.main];
}

function pickTargetVisualClip(editor: EditorCore): {
	trackId: string;
	element: VisualElement;
} | null {
	const selected = editor.selection.getSelectedElements();
	if (selected.length > 0) {
		const resolved = editor.timeline.getElementsWithTracks({ elements: selected });
		const found = resolved.find((item) => isVisualElement(item.element));
		if (found) {
			return {
				trackId: found.track.id,
				element: found.element as VisualElement,
			};
		}
	}

	const scene = editor.scenes.getActiveSceneOrNull();
	if (!scene) return null;
	const playhead = editor.playback.getCurrentTime();
	for (const track of [scene.tracks.main, ...scene.tracks.overlay]) {
		for (const el of track.elements) {
			if (
				isVisualElement(el) &&
				playhead >= el.startTime &&
				playhead < el.startTime + el.duration
			) {
				return { trackId: track.id, element: el };
			}
		}
	}
	const firstMain = scene.tracks.main.elements.find((el) => isVisualElement(el));
	return firstMain
		? { trackId: scene.tracks.main.id, element: firstMain }
		: null;
}

type VisualClipRef = {
	trackId: string;
	element: VisualElement;
};

function collectVisualClips(editor: EditorCore): VisualClipRef[] {
	const scene = editor.scenes.getActiveSceneOrNull();
	if (!scene) return [];
	const clips: VisualClipRef[] = [];
	for (const track of [scene.tracks.main, ...scene.tracks.overlay]) {
		for (const element of track.elements) {
			if (isVisualElement(element)) {
				clips.push({ trackId: track.id, element });
			}
		}
	}
	return clips;
}

function resolveTargetClips({
	editor,
	target,
	clipIndex,
	clipName,
	defaultClip,
	mediaOnly = false,
}: {
	editor: EditorCore;
	target?: EffectTargetMode;
	clipIndex?: number;
	clipName?: string;
	defaultClip: VisualClipRef | null;
	mediaOnly?: boolean;
}): VisualClipRef[] {
	const allClips = collectVisualClips(editor);
	const mediaClips = allClips.filter(
		({ element }) => element.type === "video" || element.type === "image",
	);
	const pool = mediaOnly && mediaClips.length > 0 ? mediaClips : allClips;

	if (typeof clipIndex === "number" && Number.isFinite(clipIndex)) {
		const idx = Math.max(0, Math.round(clipIndex) - 1);
		const candidate = pool[idx];
		return candidate ? [candidate] : [];
	}

	if (clipName && clipName.trim().length > 0) {
		const needle = clipName.trim().toLowerCase();
		const matched = pool.filter(({ element }) =>
			element.name.toLowerCase().includes(needle),
		);
		if (matched.length > 0) return matched;
	}

	if (target === "all_clips") {
		return mediaClips.length > 0 ? mediaClips : allClips;
	}

	if (target === "clip_at_playhead") {
		const playhead = editor.playback.getCurrentTime();
		const atPlayhead = pool.find(
			({ element }) =>
				playhead >= element.startTime &&
				playhead < element.startTime + element.duration,
		);
		if (atPlayhead) return [atPlayhead];
	}

	if (defaultClip) {
		if (mediaOnly && defaultClip.element.type !== "video" && defaultClip.element.type !== "image") {
			return mediaClips.slice(0, 1);
		}
		return [defaultClip];
	}
	return pool.slice(0, 1);
}

export function executeEffectAiActions({
	editor,
	actions,
}: {
	editor: EditorCore;
	actions: EffectAiAction[];
}): string[] {
	registerDefaultEffects();
	const applied: string[] = [];
	const commands: Array<
		| AddClipEffectCommand
		| RemoveClipEffectCommand
		| ToggleClipEffectCommand
		| UpdateClipEffectParamsCommand
		| SetClipTransitionCommand
		| RemoveClipTransitionCommand
		| InsertElementCommand
		| DeleteElementsCommand
		| MoveElementCommand
		| UpdateElementsCommand
	> = [];

	const scene = editor.scenes.getActiveSceneOrNull();
	if (!scene) return applied;

	const tracks = getAllTracks(editor);
	const targetClip = pickTargetVisualClip(editor);

	for (const action of actions) {
		switch (action.type) {
			case "setTransition": {
				if (!effectsRegistry.has(action.transitionType)) break;
				const transitionTargets = resolveTargetClips({
					editor,
					target: action.target,
					clipIndex: action.clipIndex,
					clipName: action.clipName,
					defaultClip: targetClip,
					mediaOnly: true,
				}).filter(
					({ element }) => element.type === "video" || element.type === "image",
				);
				if (transitionTargets.length === 0) break;

				const tr = buildDefaultClipTransition({
					transitionType: action.transitionType,
				});
				for (const clip of transitionTargets) {
					commands.push(
						new SetClipTransitionCommand({
							trackId: clip.trackId,
							elementId: clip.element.id,
							transitionType: tr.type,
							durationSeconds: action.durationSeconds,
							params: action.params,
							enabled: true,
						}),
					);
				}
				applied.push(
					`Applied **${effectsRegistry.get(action.transitionType).name}** transition${
						transitionTargets.length > 1
							? ` to ${transitionTargets.length} clips`
							: ` to **${transitionTargets[0].element.name}**`
					}`,
				);
				break;
			}
			case "addEffect": {
				if (!effectsRegistry.has(action.effectType)) break;
				const def = effectsRegistry.get(action.effectType);
				const defaultInstance = buildDefaultEffectInstance({
					effectType: action.effectType,
				});
				const clamped: ParamValues = {};
				for (const [k, v] of Object.entries(action.params ?? {})) {
					if (v !== undefined) {
						clamped[k] = clampParamToDefinition(action.effectType, k, v);
					}
				}

				const explicitClips = resolveTargetClips({
					editor,
					target: action.target,
					clipIndex: action.clipIndex,
					clipName: action.clipName,
					defaultClip: targetClip,
				});

				const hasExplicitRange =
					typeof action.startSeconds === "number" ||
					typeof action.endSeconds === "number";
				const hasExplicitClipTarget =
					action.target === "all_clips" ||
					action.target === "clip_index" ||
					typeof action.clipIndex === "number" ||
					Boolean(action.clipName);
				const useEffectTrack =
					action.target === "effect_track" ||
					action.target === "timeline_range" ||
					(hasExplicitRange && !hasExplicitClipTarget) ||
					explicitClips.length === 0;

				if (useEffectTrack) {
					const playheadSeconds = mediaTimeToSeconds({
						time: editor.playback.getCurrentTime(),
					});
					const startSec = Math.max(0, action.startSeconds ?? playheadSeconds);
					const startTime = mediaTimeFromSeconds({ seconds: startSec });
					const resolvedDurationSec =
						typeof action.durationSeconds === "number" && action.durationSeconds > 0
							? action.durationSeconds
							: typeof action.endSeconds === "number" && action.endSeconds > startSec
								? action.endSeconds - startSec
								: undefined;
					const duration =
						typeof resolvedDurationSec === "number"
							? mediaTimeFromSeconds({ seconds: resolvedDurationSec })
							: undefined;
					const el = buildEffectElement({
						effectType: action.effectType,
						startTime,
						duration,
					});
					el.params = { ...defaultInstance.params, ...clamped };
					commands.push(
						new InsertElementCommand({
							placement: { mode: "auto", trackType: "effect" },
							element: el,
						}),
					);
					const rangeLabel =
						typeof action.endSeconds === "number"
							? ` (${startSec}s–${action.endSeconds}s)`
							: typeof action.startSeconds === "number"
								? ` at ${startSec}s`
								: " on effect track";
					applied.push(`Added **${def.name}** effect${rangeLabel}`);
				} else {
					for (const clip of explicitClips) {
						commands.push(
							new AddClipEffectCommand({
								trackId: clip.trackId,
								elementId: clip.element.id,
								effectType: action.effectType,
								params: clamped,
							}),
						);
					}
					applied.push(
						explicitClips.length > 1
							? `Added **${def.name}** across **${explicitClips.length} clips**`
							: `Added **${def.name}** to **${explicitClips[0].element.name}**`,
					);
				}
				break;
			}
			case "updateEffectParam": {
				for (const track of tracks) {
					for (const el of track.elements) {
						if (!isVisualElement(el)) continue;
						for (const ef of el.effects ?? []) {
							if (action.effectId && ef.id !== action.effectId) continue;
							if (action.effectType && ef.type !== action.effectType) continue;
							const current = ef.params[action.key];
							let nextValue: number | string | boolean | undefined = action.value;
							if (
								nextValue === undefined &&
								typeof action.multiplier === "number" &&
								typeof current === "number"
							) {
								nextValue = current * action.multiplier;
							}
							if (nextValue === undefined) continue;
							const clamped = clampParamToDefinition(
								ef.type,
								action.key,
								nextValue,
							);
							commands.push(
								new UpdateClipEffectParamsCommand({
									trackId: track.id,
									elementId: el.id,
									effectId: ef.id,
									params: { [action.key]: clamped },
								}),
							);
							applied.push(
								`Set **${effectsRegistry.get(ef.type).name}** \`${action.key}\` to \`${clamped}\``,
							);
						}
					}
				}
				break;
			}
			case "toggleEffect": {
				for (const track of tracks) {
					for (const el of track.elements) {
						if (!isVisualElement(el)) continue;
						for (const ef of el.effects ?? []) {
							if (action.effectType && ef.type !== action.effectType) continue;
							if (ef.enabled !== action.enabled) {
								commands.push(
									new ToggleClipEffectCommand({
										trackId: track.id,
										elementId: el.id,
										effectId: ef.id,
									}),
								);
								applied.push(
									`${action.enabled ? "Enabled" : "Disabled"} **${effectsRegistry.get(ef.type).name}**`,
								);
							}
						}
					}
				}
				break;
			}
			case "removeEffect": {
				const toDeleteTrackElements: Array<{ trackId: string; elementId: string }> = [];
				for (const track of tracks) {
					for (const el of track.elements) {
						if (el.type === "effect") {
							if (action.all || !action.effectType || el.effectType === action.effectType) {
								toDeleteTrackElements.push({ trackId: track.id, elementId: el.id });
							}
							continue;
						}
						if (!isVisualElement(el)) continue;
						for (const ef of el.effects ?? []) {
							if (action.all || !action.effectType || ef.type === action.effectType) {
								commands.push(
									new RemoveClipEffectCommand({
										trackId: track.id,
										elementId: el.id,
										effectId: ef.id,
									}),
								);
								applied.push(
									`Removed **${effectsRegistry.has(ef.type) ? effectsRegistry.get(ef.type).name : ef.type}**`,
								);
							}
						}
					}
				}
				if (toDeleteTrackElements.length > 0) {
					commands.push(
						new DeleteElementsCommand({ elements: toDeleteTrackElements }),
					);
					applied.push(
						`Removed ${toDeleteTrackElements.length} timeline effect block(s)`,
					);
				}
				break;
			}
			case "moveOrTrimEffect": {
				for (const track of tracks) {
					if (track.type !== "effect") continue;
					for (const el of track.elements) {
						if (el.type !== "effect" || el.effectType !== action.effectType) continue;
						const nextStartSec =
							typeof action.startSeconds === "number"
								? Math.max(0, action.startSeconds)
								: mediaTimeToSeconds({ time: el.startTime });
						if (typeof action.startSeconds === "number") {
							commands.push(
								new MoveElementCommand({
									moves: [
										{
											sourceTrackId: track.id,
											targetTrackId: track.id,
											elementId: el.id,
											newStartTime: roundMediaTime({
												time: mediaTimeFromSeconds({ seconds: nextStartSec }),
											}),
										},
									],
								}),
							);
							applied.push(`Moved **${action.effectType}** to ${nextStartSec}s`);
						}
						const nextDurationSec =
							typeof action.durationSeconds === "number" && action.durationSeconds > 0
								? action.durationSeconds
								: typeof action.endSeconds === "number" && action.endSeconds > nextStartSec
									? action.endSeconds - nextStartSec
									: undefined;
						if (typeof nextDurationSec === "number") {
							commands.push(
								new UpdateElementsCommand({
									updates: [
										{
											trackId: track.id,
											elementId: el.id,
											patch: {
												duration: roundMediaTime({
													time: mediaTimeFromSeconds({ seconds: nextDurationSec }),
												}),
											},
										},
									],
								}),
							);
							applied.push(
								`Set **${action.effectType}** duration to ${Number(nextDurationSec.toFixed(2))}s`,
							);
						}
					}
				}
				break;
			}
		}
	}

	if (commands.length === 1) {
		editor.command.execute({ command: commands[0] });
	} else if (commands.length > 1) {
		editor.command.execute({ command: new BatchCommand(commands) });
	}

	return applied;
}

export async function runEffectAiEditTurn({
	editor,
	prompt,
}: {
	editor: EditorCore;
	prompt: string;
}): Promise<{ summary: string; applied: string[] }> {
	registerDefaultEffects();
	const scene = editor.scenes.getActiveSceneOrNull();
	const activeEffects: Array<Record<string, unknown>> = [];
	const clips: Array<{
		index: number;
		id: string;
		name: string;
		type: string;
		startSeconds: number;
		durationSeconds: number;
	}> = [];
	let clipCounter = 0;
	if (scene) {
		for (const track of [scene.tracks.main, ...scene.tracks.overlay]) {
			for (const el of track.elements) {
				if (el.type === "effect") {
					activeEffects.push({
						id: el.id,
						type: el.effectType,
						params: el.params,
						enabled: true,
						startSeconds: mediaTimeToSeconds({ time: el.startTime }),
						durationSeconds: mediaTimeToSeconds({ time: el.duration }),
					});
				} else if (isVisualElement(el)) {
					clipCounter += 1;
					clips.push({
						index: clipCounter,
						id: el.id,
						name: el.name,
						type: el.type,
						startSeconds: mediaTimeToSeconds({ time: el.startTime }),
						durationSeconds: mediaTimeToSeconds({ time: el.duration }),
					});
					if (el.effects?.length) {
						for (const ef of el.effects) {
							activeEffects.push({
								id: ef.id,
								type: ef.type,
								params: ef.params,
								enabled: ef.enabled,
								clipId: el.id,
							});
						}
					}
				}
			}
		}
	}

	const res = await bavkFetch("/api/effects/ai-actions", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({
			prompt,
			activeEffects,
			clips,
			playheadSeconds: mediaTimeToSeconds({
				time: editor.playback.getCurrentTime(),
			}),
		}),
	});
	if (!res.ok) {
		throw new Error(`Effects AI failed (${res.status})`);
	}

	const data = (await res.json()) as {
		summary?: string;
		actions?: EffectAiAction[];
	};
	const actions = data.actions ?? [];
	const applied = executeEffectAiActions({ editor, actions });

	if (applied.length > 0) {
		toast.success(data.summary || "Effects updated", {
			action: {
				label: "Undo",
				onClick: () => editor.command.undo(),
			},
		});
	}

	return {
		summary: data.summary || "No effect changes matched.",
		applied,
	};
}
