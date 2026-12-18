import { bavkApiUrl, toClientBackendUrl } from "@/lib/env-config";
import { bavkFetch, fetchMedia } from "@/lib/bavk-client";
import { AddMediaAssetCommand, AddTrackCommand, BatchCommand, InsertElementCommand } from "@/commands";
import type { EditorCore } from "@/core";
import { processMediaAssets, type ProcessedMediaAsset } from "@/media/processing";
import { toLibraryAttribution } from "@/sound-effects/timeline-insert";
import { toElementDurationTicks } from "@/timeline/creation";
import { buildElementFromMedia, buildGraphicElement, buildLibraryAudioElement, buildTextElement } from "@/timeline/element-utils";
import type { CreateTimelineElement } from "@/timeline";
import { generateUUID } from "@/utils/id";
import { ZERO_MEDIA_TIME, mediaTimeFromSeconds, type MediaTime } from "@/wasm";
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

export interface InsertRenderedVideoOptions {
	audioUrl?: string;
	fallbackUrls?: string[];
	audioFallbackUrls?: string[];
	durationSeconds?: number;
	name?: string;
	startTime?: MediaTime;
	preferMainTrack?: boolean;
	expectedProjectId?: string;
	expectedSceneId?: string;
	storageKey?: string;
}

export interface InsertRenderedVideoResult {
	trackId: string;
	elementId: string;
	mediaId: string;
	audioTrackId?: string | null;
	audioElementId?: string;
	audioMediaId?: string;
}

const VIDEO_EXT_PATTERN = /\.(mp4|mov|webm|mkv|m4v|avi)$/i;
const AUDIO_EXT_PATTERN = /\.(mp3|wav|m4a|aac|ogg|flac|webm)$/i;
const VIDEO_MIME_BY_EXT: Record<string, string> = {
	mp4: "video/mp4",
	m4v: "video/mp4",
	webm: "video/webm",
	mov: "video/quicktime",
	mkv: "video/x-matroska",
	avi: "video/x-msvideo",
};
const AUDIO_MIME_BY_EXT: Record<string, string> = {
	mp3: "audio/mpeg",
	wav: "audio/wav",
	m4a: "audio/mp4",
	aac: "audio/aac",
	ogg: "audio/ogg",
	flac: "audio/flac",
	webm: "audio/webm",
};

function savedEditMediaSource(url: string): string | undefined {
	const path = URL.canParse(url) ? new URL(url).pathname : "";
	const edit = /^\/users\/[\w-]+\/projects\/[\w-]+\/edits\/neon_[a-f0-9-]+\/[\w-][\w.-]*$/i;
	return edit.test(path) ? "/api/media/cdn" + path : undefined;
}

function isSupportedMediaUrl(url: string): boolean {
	if (!url || typeof url !== "string") return false;
	const trimmed = url.trim();
	if (!trimmed) return false;
	if (bavkApiUrl(trimmed)) return true;
	if (!URL.canParse(trimmed)) return false;
	const protocol = new URL(trimmed).protocol;
	return protocol === "http:" || protocol === "https:" || protocol === "blob:";
}

function buildCandidateUrls(primaryUrl: string, extraUrls?: string[]): string[] {
	const seen = new Set<string>();
	const candidates: string[] = [];
	const push = (value?: string) => {
		const trimmed = value?.trim();
		if (!trimmed || seen.has(trimmed) || !isSupportedMediaUrl(trimmed)) return;
		seen.add(trimmed);
		candidates.push(trimmed);
	};
	push(primaryUrl);
	for (const extra of extraUrls ?? []) push(extra);
	push(savedEditMediaSource(primaryUrl));
	return candidates;
}

function inferMediaFileSpec({
	url,
	blobType,
	kind,
	fallbackName,
}: {
	url: string;
	blobType: string;
	kind: "video" | "audio";
	fallbackName?: string;
}): { filename: string; mimeType: string } {
	const extPattern = kind === "video" ? VIDEO_EXT_PATTERN : AUDIO_EXT_PATTERN;
	const mimeByExt = kind === "video" ? VIDEO_MIME_BY_EXT : AUDIO_MIME_BY_EXT;
	const defaultExt = kind === "video" ? "mp4" : "mp3";
	const defaultMime = kind === "video" ? "video/mp4" : "audio/mpeg";

	let rawSegment = "";
	try {
		const base = typeof window !== "undefined" ? window.location.origin : "http://localhost";
		const parsed = new URL(url, base);
		const segment = parsed.pathname.split("/").filter(Boolean).pop() ?? "";
		rawSegment = decodeURIComponent(segment).replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").trim();
	} catch {
		rawSegment = "";
	}

	const cleanFallback = fallbackName?.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").trim();
	let filename = rawSegment || cleanFallback || (kind === "video" ? "rendered-video.mp4" : "rendered-audio.mp3");
	const normalizedBlobMime = blobType.split(";")[0]?.trim().toLowerCase() ?? "";

	if (!extPattern.test(filename)) {
		const extFromMime = Object.entries(mimeByExt).find(([, mime]) => mime === normalizedBlobMime)?.[0];
		filename = `${filename}.${extFromMime ?? defaultExt}`;
	}

	const ext = filename.split(".").pop()?.toLowerCase() ?? defaultExt;
	const mimeType = normalizedBlobMime.startsWith(`${kind}/`)
		? normalizedBlobMime
		: (mimeByExt[ext] ?? defaultMime);

	return { filename, mimeType };
}

async function isNonPlaceholderMediaBlob(blob: Blob, kind: "video" | "audio"): Promise<boolean> {
	if (blob.size <= 0) return false;
	const mime = blob.type.toLowerCase();
	if (mime.startsWith("text/") || mime.includes("json") || mime.includes("html")) {
		return false;
	}
	if (kind === "audio" && blob.size <= 2048) {
		const bytes = new Uint8Array(await blob.slice(0, 2048).arrayBuffer());
		return bytes.some((b) => b !== 0);
	}
	return true;
}

async function fetchRenderedMediaBlob({
	primaryUrl,
	fallbackUrls,
	kind,
}: {
	primaryUrl: string;
	fallbackUrls?: string[];
	kind: "video" | "audio";
}): Promise<{ blob: Blob; sourceUrl: string }> {
	const candidates = buildCandidateUrls(primaryUrl, fallbackUrls);
	if (candidates.length === 0) {
		throw new Error(
			kind === "video"
				? "This result did not include a Studio-compatible video."
				: "This result did not include Studio-compatible audio.",
		);
	}

	for (const candidate of candidates) {
		try {
			const apiTarget = bavkApiUrl(candidate);
			const response = apiTarget
				? await bavkFetch(apiTarget.pathname + apiTarget.search)
				: await fetchMedia(candidate);
			if (!response.ok) continue;
			const blob = await response.blob();
			if (!(await isNonPlaceholderMediaBlob(blob, kind))) continue;
			return { blob, sourceUrl: candidate };
		} catch {
			// Try the next recovery URL if available.
		}
	}

	throw new Error(
		kind === "video"
			? "Could not retrieve the rendered video."
			: "Could not retrieve the rendered audio.",
	);
}

function probeVideoMetadataFromDom(
	file: File,
): Promise<{ duration?: number; width?: number; height?: number }> {
	if (typeof document === "undefined" || typeof URL.createObjectURL !== "function") {
		return Promise.resolve({});
	}
	return new Promise((resolve) => {
		const element = document.createElement("video");
		const url = URL.createObjectURL(file);
		const finish = (meta: { duration?: number; width?: number; height?: number }) => {
			window.clearTimeout(timer);
			URL.revokeObjectURL(url);
			element.removeAttribute("src");
			element.load?.();
			resolve(meta);
		};
		const timer = window.setTimeout(() => finish({}), 5000);
		element.preload = "metadata";
		element.muted = true;
		element.onloadedmetadata = () =>
			finish({
				duration: Number.isFinite(element.duration) && element.duration > 0 ? element.duration : undefined,
				width: element.videoWidth > 0 ? element.videoWidth : undefined,
				height: element.videoHeight > 0 ? element.videoHeight : undefined,
			});
		element.onerror = () => finish({});
		element.src = url;
	});
}

function isPersistedMediaUrl(url: string): boolean {
	if (url.startsWith("http://") || url.startsWith("https://")) return true;
	const apiPath = bavkApiUrl(url)?.pathname;
	return Boolean(apiPath?.startsWith("/api/media/cdn/"));
}

async function importOptionalSidecarAudio({
	audioUrl,
	fallbackUrls,
	fallbackDuration,
	fallbackName,
}: {
	audioUrl: string;
	fallbackUrls?: string[];
	fallbackDuration: number;
	fallbackName: string;
}): Promise<ProcessedMediaAsset | null> {
	try {
		const { blob, sourceUrl } = await fetchRenderedMediaBlob({
			primaryUrl: audioUrl,
			fallbackUrls,
			kind: "audio",
		});
		const { filename, mimeType } = inferMediaFileSpec({
			url: sourceUrl,
			blobType: blob.type,
			kind: "audio",
			fallbackName,
		});
		const file = new File([blob], filename, { type: mimeType });
		if (typeof document !== "undefined") {
			const [processed] = await processMediaAssets({ files: [file] });
			if (processed && processed.type === "audio") {
				const duration =
					typeof processed.duration === "number" && Number.isFinite(processed.duration) && processed.duration > 0
						? processed.duration
						: fallbackDuration;
				return {
					...processed,
					duration,
					...(isPersistedMediaUrl(sourceUrl) ? { cdnUrl: sourceUrl, originalUrl: sourceUrl } : {}),
				};
			}
		}
		const url = typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : undefined;
		return {
			name: file.name,
			type: "audio",
			file,
			url,
			duration: fallbackDuration,
			...(isPersistedMediaUrl(sourceUrl) ? { cdnUrl: sourceUrl, originalUrl: sourceUrl } : {}),
		};
	} catch {
		return null;
	}
}

/**
 * Downloads a rendered video (and optional separate audio) from any Studio-supported
 * backend or CDN URL, registers it as a project media asset, and inserts it onto
 * the active Studio timeline in one undoable batch command.
 */
export async function insertRenderedVideoLayer(
	editor: EditorCore,
	streamUrl: string,
	options?: InsertRenderedVideoOptions,
): Promise<InsertRenderedVideoResult> {
	const project = editor.project.getActiveOrNull();
	const projectId = project?.metadata.id;
	const scene = editor.scenes.getActiveSceneOrNull();
	const sceneId = scene?.id;
	if (!projectId || !sceneId) throw new Error("Open a Studio scene to add the clip.");
	if (options?.expectedProjectId && projectId !== options.expectedProjectId) {
		throw new Error("The active project changed while importing the clip.");
	}
	if (options?.expectedSceneId && sceneId !== options.expectedSceneId) {
		throw new Error("The active scene changed while importing the clip.");
	}

	const source = editor.timeline.getElementsWithTracks({ elements: editor.selection.getSelectedElements() })
		.find(({ element }) => element.type === "video")?.element;

	const { blob, sourceUrl } = await fetchRenderedMediaBlob({
		primaryUrl: streamUrl,
		fallbackUrls: options?.fallbackUrls,
		kind: "video",
	});
	const { filename, mimeType } = inferMediaFileSpec({
		url: sourceUrl,
		blobType: blob.type,
		kind: "video",
		fallbackName: options?.name,
	});
	const videoFile = new File([blob], filename, { type: mimeType });
	const [processed] = await processMediaAssets({ files: [videoFile] });
	if (!processed || processed.type !== "video") {
		throw new Error("Could not import the rendered clip.");
	}

	let duration =
		typeof processed.duration === "number" && Number.isFinite(processed.duration) && processed.duration > 0
			? processed.duration
			: undefined;
	let width = processed.width;
	let height = processed.height;

	if (!duration) {
		const domMeta = await probeVideoMetadataFromDom(videoFile);
		duration = domMeta.duration ?? (
			typeof options?.durationSeconds === "number" && Number.isFinite(options.durationSeconds) && options.durationSeconds > 0
				? options.durationSeconds
				: undefined
		);
		width = width ?? domMeta.width;
		height = height ?? domMeta.height;
	}

	if (!duration) throw new Error("Could not import the rendered clip.");

	const videoAsset: ProcessedMediaAsset = {
		...processed,
		fps: undefined,
		duration,
		width,
		height,
		...(isPersistedMediaUrl(sourceUrl)
			? {
					cdnUrl: sourceUrl,
					originalUrl: sourceUrl,
					...(options?.storageKey ? { storageKey: options.storageKey } : {}),
				}
			: {}),
	};

	const sidecarAudio =
		options?.audioUrl && videoAsset.hasAudio !== true
			? await importOptionalSidecarAudio({
					audioUrl: options.audioUrl,
					fallbackUrls: options.audioFallbackUrls,
					fallbackDuration: duration,
					fallbackName: filename.replace(VIDEO_EXT_PATTERN, "") + "_audio",
				})
			: null;

	const currentProject = editor.project.getActiveOrNull();
	const currentScene = editor.scenes.getActiveSceneOrNull();
	if (currentProject?.metadata.id !== projectId || currentScene?.id !== sceneId) {
		throw new Error("The active scene changed while importing the clip.");
	}

	const shouldUseMainTrack =
		(options?.preferMainTrack ?? true) && currentScene.tracks.main.elements.length === 0;
	const startTime =
		options?.startTime ?? (shouldUseMainTrack ? ZERO_MEDIA_TIME : editor.playback.getCurrentTime());

	const hasExistingVisuals =
		currentScene.tracks.main.elements.length > 0 ||
		currentScene.tracks.overlay.some((track) => track.elements.length > 0);
	if (
		!hasExistingVisuals &&
		!currentProject.settings.originalCanvasSize &&
		videoAsset.width &&
		videoAsset.height
	) {
		const nextCanvasSize = { width: videoAsset.width, height: videoAsset.height };
		void editor.project.updateSettings({
			settings: { canvasSize: nextCanvasSize, originalCanvasSize: nextCanvasSize },
			pushHistory: false,
		});
	}

	const addVideoAsset = new AddMediaAssetCommand({ projectId, asset: videoAsset });
	const addVideoTrack = shouldUseMainTrack ? null : new AddTrackCommand({ type: "video", index: 0 });
	const clip = buildElementFromMedia({
		mediaId: addVideoAsset.getAssetId(),
		mediaType: "video",
		name: videoAsset.name,
		duration: toElementDurationTicks({ seconds: duration }),
		startTime,
	});
	if (clip.type !== "video") throw new Error("Could not create the rendered clip.");

	const targetVideoTrackId = addVideoTrack ? addVideoTrack.getTrackId() : currentScene.tracks.main.id;
	const insertVideo = new InsertElementCommand({
		element: { ...clip, renderedFromMediaId: source?.type === "video" ? source.mediaId : undefined },
		placement: { mode: "explicit", trackId: targetVideoTrackId },
	});

	const commands: Array<AddMediaAssetCommand | AddTrackCommand | InsertElementCommand> = [
		addVideoAsset,
		...(addVideoTrack ? [addVideoTrack] : []),
		insertVideo,
	];

	let addAudioAsset: AddMediaAssetCommand | null = null;
	let insertAudio: InsertElementCommand | null = null;
	if (sidecarAudio) {
		addAudioAsset = new AddMediaAssetCommand({ projectId, asset: sidecarAudio });
		const audioClip = buildElementFromMedia({
			mediaId: addAudioAsset.getAssetId(),
			mediaType: "audio",
			name: sidecarAudio.name,
			duration: toElementDurationTicks({ seconds: sidecarAudio.duration ?? duration }),
			startTime,
		});
		insertAudio = new InsertElementCommand({
			element: audioClip,
			placement: { mode: "auto", trackType: "audio" },
		});
		commands.push(addAudioAsset, insertAudio);
	}

	editor.command.execute({ command: new BatchCommand(commands) });

	return {
		trackId: insertVideo.getTrackId() ?? targetVideoTrackId,
		elementId: insertVideo.getElementId(),
		mediaId: addVideoAsset.getAssetId(),
		...(insertAudio && addAudioAsset
			? {
					audioTrackId: insertAudio.getTrackId(),
					audioElementId: insertAudio.getElementId(),
					audioMediaId: addAudioAsset.getAssetId(),
				}
			: {}),
	};
}
