import {
	GEMINI_MAX_AUDIO_SECONDS,
	GEMINI_MAX_FILE_BYTES,
	GEMINI_MAX_VIDEO_SECONDS,
} from "./constants";

export type GeminiMediaKind = "video" | "audio" | "image";

/** Video MIME types listed in the video understanding docs. */
export const GEMINI_VIDEO_MIME_TYPES = [
	"video/mp4",
	"video/mpeg",
	"video/mov",
	"video/avi",
	"video/x-flv",
	"video/mpg",
	"video/webm",
	"video/wmv",
	"video/3gpp",
] as const;

/** Audio MIME types listed in the audio understanding docs. */
export const GEMINI_AUDIO_MIME_TYPES = [
	"audio/wav",
	"audio/mp3",
	"audio/aiff",
	"audio/aac",
	"audio/ogg",
	"audio/flac",
	"audio/mpeg",
	"audio/m4a",
	"audio/l16",
	"audio/opus",
	"audio/alaw",
	"audio/mulaw",
	"audio/webm",
] as const;

export type GeminiVideoMimeType = (typeof GEMINI_VIDEO_MIME_TYPES)[number];
export type GeminiAudioMimeType = (typeof GEMINI_AUDIO_MIME_TYPES)[number];
export type GeminiMediaMimeType = GeminiVideoMimeType | GeminiAudioMimeType | GeminiImageMimeType;

/** Image MIME types Gemini reads, from the image understanding docs. */
export const GEMINI_IMAGE_MIME_TYPES = [
	"image/png",
	"image/jpeg",
	"image/webp",
	"image/heic",
	"image/heif",
] as const;

export type GeminiImageMimeType = (typeof GEMINI_IMAGE_MIME_TYPES)[number];
export type GeminiUploadMimeType = GeminiMediaMimeType;

export const GEMINI_SUPPORTED_FORMATS_LABEL =
	"MP4, MOV, WebM, AVI, MPEG, FLV, WMV or 3GP video, MP3, WAV, M4A, AAC, FLAC, OGG, Opus or AIFF audio, or PNG, JPEG, WebP, HEIC or HEIF photos";

export const GEMINI_LIMITS_LABEL = `Video up to ${GEMINI_MAX_VIDEO_SECONDS / 3600} h, audio up to ${GEMINI_MAX_AUDIO_SECONDS / 3600} h, ${GEMINI_MAX_FILE_BYTES / 1_000_000_000} GB per file`;

const VIDEO_MIME_TYPES: ReadonlySet<string> = new Set(GEMINI_VIDEO_MIME_TYPES);
const AUDIO_MIME_TYPES: ReadonlySet<string> = new Set(GEMINI_AUDIO_MIME_TYPES);
const IMAGE_MIME_TYPES: ReadonlySet<string> = new Set(GEMINI_IMAGE_MIME_TYPES);

// Browsers report some formats under names the Gemini docs don't list.
const MIME_ALIASES: Readonly<Record<string, GeminiMediaMimeType>> = {
	"video/quicktime": "video/mov",
	"video/x-msvideo": "video/avi",
	"video/msvideo": "video/avi",
	"video/x-ms-wmv": "video/wmv",
	"audio/x-wav": "audio/wav",
	"audio/wave": "audio/wav",
	"audio/vnd.wave": "audio/wav",
	"audio/x-mp3": "audio/mp3",
	"audio/x-mpeg": "audio/mpeg",
	"audio/mp4": "audio/m4a",
	"audio/x-m4a": "audio/m4a",
	"audio/x-aac": "audio/aac",
	"audio/aacp": "audio/aac",
	"audio/x-flac": "audio/flac",
	"audio/x-aiff": "audio/aiff",
};

// Files restored from project storage have no MIME type, only a name.
const EXTENSION_MIME_TYPES: Readonly<Record<string, GeminiMediaMimeType>> = {
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	png: "image/png",
	webp: "image/webp",
	heic: "image/heic",
	heif: "image/heif",
	mp4: "video/mp4",
	m4v: "video/mp4",
	mpeg: "video/mpeg",
	mpg: "video/mpg",
	mov: "video/mov",
	qt: "video/mov",
	avi: "video/avi",
	flv: "video/x-flv",
	webm: "video/webm",
	wmv: "video/wmv",
	"3gp": "video/3gpp",
	wav: "audio/wav",
	mp3: "audio/mp3",
	aif: "audio/aiff",
	aiff: "audio/aiff",
	aac: "audio/aac",
	ogg: "audio/ogg",
	oga: "audio/ogg",
	flac: "audio/flac",
	m4a: "audio/m4a",
	opus: "audio/opus",
	weba: "audio/webm",
};

// Containers that can hold audio without video.
const AUDIO_ONLY_TYPES: Readonly<Record<string, GeminiAudioMimeType>> = {
	"video/webm": "audio/webm",
	"video/mp4": "audio/m4a",
};

export function isGeminiMediaMimeType(
	value: string,
): value is GeminiMediaMimeType {
	return VIDEO_MIME_TYPES.has(value) || AUDIO_MIME_TYPES.has(value) || isGeminiImageMimeType(value);
}

export function isGeminiImageMimeType(
	value: string,
): value is GeminiImageMimeType {
	return IMAGE_MIME_TYPES.has(value);
}

export function isGeminiUploadMimeType(
	value: string,
): value is GeminiUploadMimeType {
	return isGeminiMediaMimeType(value);
}

function getKind({
	mimeType,
}: {
	mimeType: GeminiMediaMimeType;
}): GeminiMediaKind {
	return isGeminiImageMimeType(mimeType) ? "image" : VIDEO_MIME_TYPES.has(mimeType) ? "video" : "audio";
}

/**
 * The MIME type Gemini expects for a file, or null when Gemini can't read it.
 * `kind` is what the file is known to contain, such as a project asset's
 * type or the result of probing it.
 */
export function resolveGeminiMediaType({
	mimeType,
	fileName,
	kind,
}: {
	mimeType: string;
	fileName: string;
	kind?: GeminiMediaKind;
}): { kind: GeminiMediaKind; mimeType: GeminiMediaMimeType } | null {
	const baseType = mimeType.split(";")[0].trim().toLowerCase();
	const dot = fileName.lastIndexOf(".");
	const extension = dot > 0 ? fileName.slice(dot + 1).toLowerCase() : "";
	const resolved =
		(isGeminiMediaMimeType(baseType) ? baseType : MIME_ALIASES[baseType]) ??
		EXTENSION_MIME_TYPES[extension];

	if (!resolved) return null;

	const resolvedKind = getKind({ mimeType: resolved });
	if (kind === "audio" && resolvedKind === "video") {
		const audioType = AUDIO_ONLY_TYPES[resolved];
		return audioType ? { kind: "audio", mimeType: audioType } : null;
	}

	return { kind: resolvedKind, mimeType: resolved };
}

/** Why a file breaks a documented limit, or null when it fits. */
export function getGeminiLimitError({
	kind,
	sizeBytes,
	durationSeconds,
}: {
	kind: GeminiMediaKind;
	sizeBytes: number;
	durationSeconds?: number;
}): string | null {
	if (sizeBytes === 0) return "The file is empty.";
	if (sizeBytes > GEMINI_MAX_FILE_BYTES) {
		return `Files must be ${formatBytes({ bytes: GEMINI_MAX_FILE_BYTES })} or smaller (Files API limit).`;
	}

	if (kind === "image") return null;
	const maxSeconds =
		kind === "video" ? GEMINI_MAX_VIDEO_SECONDS : GEMINI_MAX_AUDIO_SECONDS;
	if (durationSeconds !== undefined && durationSeconds > maxSeconds) {
		return `Gemini accepts up to ${maxSeconds / 3600} hours of ${kind} per message.`;
	}

	return null;
}

export function formatBytes({ bytes }: { bytes: number }): string {
	if (bytes < 1_000) return `${bytes} B`;
	if (bytes < 1_000_000) return `${Math.round(bytes / 1_000)} KB`;
	if (bytes < 1_000_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
	return `${(bytes / 1_000_000_000).toFixed(2)} GB`;
}

/** 75 seconds becomes "1:15", 3,725 seconds becomes "1:02:05". */
export function formatClock({ seconds }: { seconds: number }): string {
	const total = Math.max(0, Math.round(seconds));
	const hours = Math.floor(total / 3600);
	const minutes = Math.floor((total % 3600) / 60);
	const secs = String(total % 60).padStart(2, "0");
	return hours > 0
		? `${hours}:${String(minutes).padStart(2, "0")}:${secs}`
		: `${minutes}:${secs}`;
}
