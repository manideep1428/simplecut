import { bavkApiUrl, toClientBackendUrl } from "@/lib/env-config";
import { bavkFetch } from "@/lib/bavk-client";
import { AddMediaAssetCommand, AddTrackCommand, BatchCommand, InsertElementCommand } from "@/commands";
import type { EditorCore } from "@/core";
import { processMediaAssets } from "@/media/processing";
import { toLibraryAttribution } from "@/sound-effects/timeline-insert";
import { toElementDurationTicks } from "@/timeline/creation";
import { buildElementFromMedia, buildGraphicElement, buildLibraryAudioElement, buildTextElement } from "@/timeline/element-utils";
import type { CreateTimelineElement } from "@/timeline";
import { generateUUID } from "@/utils/id";
import { mediaTimeFromSeconds, type MediaTime } from "@/wasm";
import { STUDIO_MOTION_DEFINITION, type StudioLayer, type StudioMotion } from "./types";

export function queueMotion(projectId: string, recipe: StudioMotion["recipe"], atlas?: StudioMotion["atlas"]): StudioMotion {
	return {
		projectId,
		layerId: generateUUID(),
		attempt: generateUUID(),
		status: "queued",
		recipe,
		atlas,
	};
}

export function insertStudioLayers({
	editor,
	projectId,
	sceneId,
	playhead,
	layers,
}: {
	editor: EditorCore;
	projectId: string;
	sceneId: string;
	playhead: MediaTime;
	layers: StudioLayer[];
}): { count: number; queued: number; errors: string[] } {
	const project = editor.project.getActiveOrNull();
	if (project?.metadata.id !== projectId || editor.scenes.getActiveSceneOrNull()?.id !== sceneId) {
		return { count: 0, queued: 0, errors: ["Open the scene where you requested the layers."] };
	}
	const { width, height } = project.settings.canvasSize;
	const errors: string[] = [];
	const commands: Array<AddTrackCommand | InsertElementCommand> = [];
	let count = 0;
	let queued = 0;
	for (const layer of layers) {
		const startTime = typeof layer.startSeconds === "number" && Number.isFinite(layer.startSeconds)
			? mediaTimeFromSeconds({ seconds: Math.max(0, layer.startSeconds) })
			: playhead;
		let element: CreateTimelineElement;
		if (layer.kind === "sound") {
			const effect = layer.effect;
			if (!effect?.streamUrl && !effect?.url) {
				errors.push(layer.error || "No sound found for " + layer.query + ".");
				continue;
			}
			element = buildLibraryAudioElement({
				sourceUrl: toClientBackendUrl(effect.streamUrl) || effect.url,
				name: layer.name || effect.title,
				duration: toElementDurationTicks({ seconds: effect.durationSeconds }),
				startTime,
				attribution: toLibraryAttribution(effect),
			});
			element.params.volume = layer.gainDb ?? -18;
		} else {
			const scale = layer.scale ?? (layer.kind === "graphic" ? 0.35 : 1);
			const params = {
				"transform.positionX": ((layer.x ?? 0.5) - 0.5) * width,
				"transform.positionY": ((layer.y ?? 0.5) - 0.5) * height,
				"transform.scaleX": scale,
				"transform.scaleY": scale,
			};
			if (layer.kind === "text") {
				element = buildTextElement({
					startTime,
					raw: {
						name: layer.name || layer.text,
						duration: toElementDurationTicks({ seconds: layer.duration }),
						params: {
							...params,
							content: layer.text,
							...(layer.color ? { color: layer.color } : {}),
							...(layer.fontFamily ? { fontFamily: layer.fontFamily } : {}),
							...(layer.fontSize ? { fontSize: layer.fontSize } : {}),
						},
					},
				});
			} else if (layer.kind === "graphic") {
				const duration = toElementDurationTicks({ seconds: layer.duration });
				element = {
					...buildGraphicElement({
						definitionId: layer.shape,
						name: layer.name,
						startTime,
						params: { ...params, ...(layer.color ? { fill: layer.color } : {}) },
					}),
					duration,
					sourceDuration: duration,
				};
			} else {
				const duration = toElementDurationTicks({ seconds: layer.recipe.duration });
				element = {
					...buildGraphicElement({
						definitionId: STUDIO_MOTION_DEFINITION,
						name: layer.name || "HTML animation",
						startTime,
						params,
					}),
					duration,
					sourceDuration: duration,
					studioMotion: queueMotion(projectId, layer.recipe),
				};
				queued += 1;
			}
		}
		if (element.type === "audio") {
			commands.push(new InsertElementCommand({ element, placement: { mode: "auto", trackType: "audio" } }));
		} else {
			const track = new AddTrackCommand({ type: element.type === "graphic" ? "graphic" : "text", index: 0 });
			commands.push(track, new InsertElementCommand({
				element,
				placement: { mode: "explicit", trackId: track.getTrackId() },
			}));
		}
		count += 1;
	}
	if (commands.length > 0) editor.command.execute({ command: new BatchCommand(commands) });
	return { count, queued, errors };
}

export async function insertRenderedVideoLayer(editor: EditorCore, streamUrl: string) {
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	const sceneId = editor.scenes.getActiveSceneOrNull()?.id;
	if (!projectId || !sceneId) throw new Error("Open a Studio scene to add the clip.");
	const startTime = editor.playback.getCurrentTime();
	const source = editor.timeline.getElementsWithTracks({ elements: editor.selection.getSelectedElements() })
		.find(({ element }) => element.type === "video")?.element;
	const path = bavkApiUrl(streamUrl)?.pathname;
	const filename = path && /^\/api\/(?:stream\/video|media\/cdn\/users\/[\w-]+\/projects\/[\w-]+\/edits\/neon_[a-f0-9-]+)\/([A-Za-z0-9_.-]+\.mp4)$/i.exec(path)?.[1];
	if (!path || !filename) throw new Error("This result did not include a Studio-compatible video.");
	const response = await bavkFetch(path);
	if (!response.ok) throw new Error("Could not retrieve the rendered video.");
	const [asset] = await processMediaAssets({
		files: [new File([await response.blob()], filename, { type: "video/mp4" })],
	});
	if (!asset || asset.type !== "video" || !asset.duration) throw new Error("Could not import the rendered clip.");
	if (editor.project.getActiveOrNull()?.metadata.id !== projectId || editor.scenes.getActiveSceneOrNull()?.id !== sceneId) {
		throw new Error("The active scene changed while importing the clip.");
	}
	const addAsset = new AddMediaAssetCommand({ projectId, asset: { ...asset, fps: undefined } });
	const addTrack = new AddTrackCommand({ type: "video", index: 0 });
	const clip = buildElementFromMedia({
		mediaId: addAsset.getAssetId(),
		mediaType: "video",
		name: asset.name,
		duration: toElementDurationTicks({ seconds: asset.duration }),
		startTime,
	});
	if (clip.type !== "video") throw new Error("Could not create the rendered clip.");
	editor.command.execute({ command: new BatchCommand([
		addAsset,
		addTrack,
		new InsertElementCommand({
			element: { ...clip, renderedFromMediaId: source?.type === "video" ? source.mediaId : undefined },
			placement: { mode: "explicit", trackId: addTrack.getTrackId() },
		}),
	]) });
}
