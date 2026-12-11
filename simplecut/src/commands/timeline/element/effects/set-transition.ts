import { Command, type CommandResult } from "@/commands/base-command";
import { EditorCore } from "@/core";
import { buildDefaultClipTransition, effectsRegistry } from "@/effects";
import { updateElementInSceneTracks } from "@/timeline";
import type { ImageElement, SceneTracks, TimelineElement, VideoElement } from "@/timeline";
import type { ClipTransition } from "@/effects/types";
import type { ParamValues } from "@/params";
import { mediaTimeFromSeconds } from "@/wasm";

function isTransitionableClip(
	element: TimelineElement,
): element is VideoElement | ImageElement {
	return element.type === "video" || element.type === "image";
}

export class SetClipTransitionCommand extends Command {
	private savedState: SceneTracks | null = null;
	private transitionId: string | null = null;
	private readonly trackId: string;
	private readonly elementId: string;
	private readonly transitionType: string;
	private readonly durationSeconds?: number;
	private readonly params?: Partial<ParamValues>;
	private readonly enabled?: boolean;

	constructor({
		trackId,
		elementId,
		transitionType,
		durationSeconds,
		params,
		enabled,
	}: {
		trackId: string;
		elementId: string;
		transitionType: string;
		durationSeconds?: number;
		params?: Partial<ParamValues>;
		enabled?: boolean;
	}) {
		super();
		this.trackId = trackId;
		this.elementId = elementId;
		this.transitionType = transitionType;
		this.durationSeconds = durationSeconds;
		this.params = params;
		this.enabled = enabled;
	}

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		this.savedState = editor.scenes.getActiveScene().tracks;

		const updatedTracks = updateElementInSceneTracks({
			tracks: this.savedState,
			trackId: this.trackId,
			elementId: this.elementId,
			elementPredicate: isTransitionableClip,
			update: (el) => {
				const clip = el as VideoElement | ImageElement;
				const def = effectsRegistry.get(this.transitionType);
				const base: ClipTransition =
					clip.transitionIn?.type === this.transitionType
						? clip.transitionIn
						: buildDefaultClipTransition({ transitionType: this.transitionType });
				const nextParams: ParamValues = { ...base.params };
				for (const [k, v] of Object.entries(this.params ?? {})) {
					if (v !== undefined) {
						nextParams[k] = v;
					}
				}
				if (typeof this.durationSeconds === "number" && this.durationSeconds > 0) {
					nextParams.duration = this.durationSeconds;
				}
				const durSec =
					typeof nextParams.duration === "number" && nextParams.duration > 0
						? nextParams.duration
						: 0.5;
				const clampedDurSec = Math.max(0.1, Math.min(3, durSec));
				if (def.params.some((p) => p.key === "duration")) {
					nextParams.duration = clampedDurSec;
				}
				const nextTransition: ClipTransition = {
					id: base.id,
					type: this.transitionType,
					duration: mediaTimeFromSeconds({ seconds: clampedDurSec }),
					params: nextParams,
					enabled: this.enabled ?? base.enabled,
				};
				this.transitionId = nextTransition.id;
				return { ...clip, transitionIn: nextTransition };
			},
		});

		editor.timeline.updateTracks(updatedTracks);
		return undefined;
	}

	undo(): void {
		if (this.savedState) {
			EditorCore.getInstance().timeline.updateTracks(this.savedState);
		}
	}

	getTransitionId(): string | null {
		return this.transitionId;
	}
}

export class RemoveClipTransitionCommand extends Command {
	private savedState: SceneTracks | null = null;
	private readonly trackId: string;
	private readonly elementId: string;

	constructor({
		trackId,
		elementId,
	}: {
		trackId: string;
		elementId: string;
	}) {
		super();
		this.trackId = trackId;
		this.elementId = elementId;
	}

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		this.savedState = editor.scenes.getActiveScene().tracks;

		const updatedTracks = updateElementInSceneTracks({
			tracks: this.savedState,
			trackId: this.trackId,
			elementId: this.elementId,
			elementPredicate: isTransitionableClip,
			update: (el) => {
				const clip = el as VideoElement | ImageElement;
				const { transitionIn: _removed, ...rest } = clip;
				return rest;
			},
		});

		editor.timeline.updateTracks(updatedTracks);
		return undefined;
	}

	undo(): void {
		if (this.savedState) {
			EditorCore.getInstance().timeline.updateTracks(this.savedState);
		}
	}
}
