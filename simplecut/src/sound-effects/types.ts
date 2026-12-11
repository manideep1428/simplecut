export type OpenverseLengthFilter = "all" | "shortest" | "short" | "medium" | "long";
export type OpenverseLicenseTypeFilter = "all" | "commercial" | "modification" | "all-cc";
export type OpenverseSourceFilter = "freesound" | "all" | "jamendo" | "wikimedia_audio";

export interface OpenverseSoundEffect {
	id: string;
	title: string;
	url: string;
	streamUrl: string;
	waveformUrl: string;
	upstreamWaveformUrl?: string;
	durationMs: number;
	durationSeconds: number;
	filetype?: string;
	filesize?: number;
	bitRate?: number;
	sampleRate?: number;
	creator?: string;
	creatorUrl?: string;
	license?: string;
	licenseVersion?: string;
	licenseUrl?: string;
	attribution?: string;
	foreignLandingUrl?: string;
	provider?: string;
	source?: string;
	category?: string | null;
	tags: string[];
	audioSetTitle?: string;
	mature: boolean;
}

export interface OpenverseSearchResponse {
	success: boolean;
	resultCount: number;
	pageCount: number;
	pageSize: number;
	page: number;
	results: OpenverseSoundEffect[];
	sourceFilter?: string;
	error?: string;
}

export interface SoundEffectPresetCategory {
	id: string;
	label: string;
	query: string;
}

export const SOUND_EFFECT_PRESETS: readonly SoundEffectPresetCategory[] = [
	{ id: "popular", label: "Popular", query: "whoosh" },
	{ id: "pop-ui", label: "Pop & UI", query: "pop click ui" },
	{ id: "impact", label: "Impact", query: "boom impact hit" },
	{ id: "riser", label: "Riser", query: "riser build up" },
	{ id: "transition", label: "Swoosh", query: "swoosh transition" },
	{ id: "ambience", label: "Ambience", query: "ambient rain wind" },
	{ id: "foley", label: "Foley", query: "footsteps shutter paper" },
	{ id: "retro", label: "Retro", query: "retro 8bit synth" },
] as const;
