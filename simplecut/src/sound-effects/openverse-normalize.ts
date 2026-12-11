import type { OpenverseSearchResponse, OpenverseSoundEffect } from "./types";

export const OPENVERSE_API_BASE = "https://api.openverse.org/v1";
export const OPENVERSE_USER_AGENT = "SimpleCut/1.0 (https://simplecut.app)";

const VALID_LENGTHS = new Set(["shortest", "short", "medium", "long"]);
const VALID_LICENSE_TYPES = new Set(["commercial", "modification", "all-cc", "all"]);
const VALID_SOURCES = new Set(["freesound", "jamendo", "wikimedia_audio"]);
const VALID_CATEGORIES = new Set([
	"sound_effect",
	"music",
	"podcast",
	"pronunciation",
	"news",
	"audiobook",
]);

const PRIVATE_HOSTNAME_PATTERN =
	/^(localhost|.*\.localhost|127\..*|10\..*|192\.168\..*|169\.254\..*|0\.0\.0\.0|\[::1\]|::1|172\.(1[6-9]|2\d|3[0-1])\..*)$/i;

export function buildOpenverseSearchUrl({
	q,
	category,
	source,
	length,
	licenseType,
	license,
	page = 1,
	pageSize = 20,
}: {
	q?: string;
	category?: string;
	source?: string;
	length?: string;
	licenseType?: string;
	license?: string;
	page?: number;
	pageSize?: number;
}): string {
	const url = new URL(`${OPENVERSE_API_BASE}/audio/`);
	const trimmedQuery = q?.trim();
	url.searchParams.set("q", trimmedQuery || "sfx");

	const normalizedCategory = category?.trim().toLowerCase();
	if (normalizedCategory && VALID_CATEGORIES.has(normalizedCategory)) {
		url.searchParams.set("category", normalizedCategory);
	}

	const normalizedSource = source?.trim().toLowerCase();
	if (normalizedSource && normalizedSource !== "all" && VALID_SOURCES.has(normalizedSource)) {
		url.searchParams.set("source", normalizedSource);
	}

	const normalizedLength = length?.trim().toLowerCase();
	if (normalizedLength && normalizedLength !== "all" && VALID_LENGTHS.has(normalizedLength)) {
		url.searchParams.set("length", normalizedLength);
	}

	const normalizedLicenseType = licenseType?.trim().toLowerCase();
	if (
		normalizedLicenseType &&
		normalizedLicenseType !== "all" &&
		VALID_LICENSE_TYPES.has(normalizedLicenseType)
	) {
		url.searchParams.set("license_type", normalizedLicenseType);
	}

	const normalizedLicense = license?.trim().toLowerCase();
	if (normalizedLicense && normalizedLicense !== "all") {
		url.searchParams.set("license", normalizedLicense);
	}

	url.searchParams.set("page", String(Math.max(1, Math.min(20, Math.floor(page)))));
	url.searchParams.set("page_size", String(Math.max(1, Math.min(20, Math.floor(pageSize)))));
	url.searchParams.set("mature", "false");
	return url.toString();
}

export function normalizeOpenverseResultItem(
	raw: Record<string, unknown>,
): OpenverseSoundEffect | null {
	const id = typeof raw?.id === "string" ? raw.id.trim() : "";
	const url = typeof raw?.url === "string" ? raw.url.trim() : "";
	if (!id || !url) return null;

	const durationMs =
		typeof raw.duration === "number" && Number.isFinite(raw.duration)
			? Math.max(0, raw.duration)
			: 0;
	const durationSeconds =
		durationMs > 0 ? Math.max(0.25, Math.round((durationMs / 1000) * 100) / 100) : 1.5;

	const rawTags = Array.isArray(raw.tags) ? raw.tags : [];
	const tags = rawTags
		.map((tag: unknown) => {
			if (typeof tag === "string") return tag;
			if (tag && typeof tag === "object" && "name" in tag) {
				const name = (tag as { name?: unknown }).name;
				return typeof name === "string" ? name : null;
			}
			return null;
		})
		.filter((tag): tag is string => typeof tag === "string" && tag.trim().length > 0)
		.slice(0, 12);

	const audioSet =
		raw.audio_set && typeof raw.audio_set === "object"
			? (raw.audio_set as { title?: unknown })
			: null;

	return {
		id,
		title:
			typeof raw.title === "string" && raw.title.trim() ? raw.title.trim() : "Sound Effect",
		url,
		streamUrl: `/api/audio/openverse/stream?url=${encodeURIComponent(url)}`,
		waveformUrl: `/api/audio/openverse/waveform/${encodeURIComponent(id)}`,
		...(typeof raw.waveform === "string" ? { upstreamWaveformUrl: raw.waveform } : {}),
		durationMs,
		durationSeconds,
		...(typeof raw.filetype === "string" ? { filetype: raw.filetype } : {}),
		...(typeof raw.filesize === "number" ? { filesize: raw.filesize } : {}),
		...(typeof raw.bit_rate === "number" ? { bitRate: raw.bit_rate } : {}),
		...(typeof raw.sample_rate === "number" ? { sampleRate: raw.sample_rate } : {}),
		...(typeof raw.creator === "string" ? { creator: raw.creator } : {}),
		...(typeof raw.creator_url === "string" ? { creatorUrl: raw.creator_url } : {}),
		...(typeof raw.license === "string" ? { license: raw.license } : {}),
		...(typeof raw.license_version === "string"
			? { licenseVersion: raw.license_version }
			: {}),
		...(typeof raw.license_url === "string" ? { licenseUrl: raw.license_url } : {}),
		...(typeof raw.attribution === "string" ? { attribution: raw.attribution } : {}),
		...(typeof raw.foreign_landing_url === "string"
			? { foreignLandingUrl: raw.foreign_landing_url }
			: {}),
		...(typeof raw.provider === "string" ? { provider: raw.provider } : {}),
		...(typeof raw.source === "string" ? { source: raw.source } : {}),
		category: typeof raw.category === "string" ? raw.category : null,
		tags,
		...(typeof audioSet?.title === "string" && audioSet.title.trim()
			? { audioSetTitle: audioSet.title.trim() }
			: {}),
		mature: Boolean(raw.mature),
	};
}

export function normalizeOpenverseApiPayload(
	json: Record<string, unknown>,
	{
		sourceFilter,
		page = 1,
		pageSize = 20,
	}: {
		sourceFilter?: string;
		page?: number;
		pageSize?: number;
	} = {},
): OpenverseSearchResponse {
	const rawResults = Array.isArray(json.results) ? json.results : [];
	const results = rawResults
		.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
		.map(normalizeOpenverseResultItem)
		.filter((item): item is OpenverseSoundEffect => item !== null);

	return {
		success: true,
		resultCount: Number(json.result_count ?? results.length),
		pageCount: Number(json.page_count ?? 1),
		pageSize: Number(json.page_size ?? pageSize),
		page: Number(json.page ?? page),
		results,
		...(sourceFilter ? { sourceFilter } : {}),
	};
}

export function validateOpenverseAudioStreamUrl(rawUrl: string): URL | null {
	try {
		const parsed = new URL(rawUrl);
		if (parsed.protocol !== "https:") return null;
		if (PRIVATE_HOSTNAME_PATTERN.test(parsed.hostname)) return null;
		return parsed;
	} catch {
		return null;
	}
}
