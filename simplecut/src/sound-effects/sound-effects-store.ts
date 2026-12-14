import { bavkFetch, fetchMedia } from "@/lib/bavk-client";
import { create } from "zustand";
import {
	SOUND_EFFECT_PRESETS,
	type OpenverseLengthFilter,
	type OpenverseLicenseTypeFilter,
	type OpenverseSearchResponse,
	type OpenverseSoundEffect,
	type OpenverseSourceFilter,
} from "./types";

let activeRequestToken = 0;

interface SoundEffectsState {
	query: string;
	presetId: string;
	source: OpenverseSourceFilter;
	length: OpenverseLengthFilter;
	licenseType: OpenverseLicenseTypeFilter;
	page: number;
	pageCount: number;
	resultCount: number;
	results: OpenverseSoundEffect[];
	waveforms: Record<string, number[]>;
	isLoading: boolean;
	error: string | null;
	hasLoadedInitial: boolean;
	playingId: string | null;

	setQuery: (query: string) => void;
	setPreset: (presetId: string) => void;
	setSource: (source: OpenverseSourceFilter) => void;
	setLength: (length: OpenverseLengthFilter) => void;
	setLicenseType: (licenseType: OpenverseLicenseTypeFilter) => void;
	setPlayingId: (id: string | null) => void;
	search: (opts?: { page?: number }) => Promise<void>;
	loadWaveform: (effect: OpenverseSoundEffect) => Promise<void>;
}

export const useSoundEffectsStore = create<SoundEffectsState>()((set, get) => ({
	query: "",
	presetId: "popular",
	source: "freesound",
	length: "shortest",
	licenseType: "all",
	page: 1,
	pageCount: 1,
	resultCount: 0,
	results: [],
	waveforms: {},
	isLoading: false,
	error: null,
	hasLoadedInitial: false,
	playingId: null,

	setQuery: (query) => set({ query }),

	setPreset: (presetId) => {
		const preset = SOUND_EFFECT_PRESETS.find((item) => item.id === presetId);
		set({
			presetId,
			query: preset ? preset.query : get().query,
			page: 1,
		});
		void get().search({ page: 1 });
	},

	setSource: (source) => {
		set({ source, page: 1 });
		void get().search({ page: 1 });
	},

	setLength: (length) => {
		set({ length, page: 1 });
		void get().search({ page: 1 });
	},

	setLicenseType: (licenseType) => {
		set({ licenseType, page: 1 });
		void get().search({ page: 1 });
	},

	setPlayingId: (playingId) => set({ playingId }),

	search: async (opts) => {
		const state = get();
		const targetPage = opts?.page ?? state.page;
		const preset = SOUND_EFFECT_PRESETS.find((item) => item.id === state.presetId);
		const effectiveQuery =
			state.query.trim() || preset?.query || "whoosh";

		const requestToken = ++activeRequestToken;
		set({ isLoading: true, error: null, page: targetPage });

		try {
			const params = new URLSearchParams({
				q: effectiveQuery,
				source: state.source,
				page: String(targetPage),
				pageSize: "16",
			});
			if (state.length !== "all") params.set("length", state.length);
			if (state.licenseType !== "all") {
				params.set("licenseType", state.licenseType);
			}

			const response = await bavkFetch(
				`/api/audio/openverse/search?${params.toString()}`,
				{ cache: "no-store" },
			);
			const json = (await response.json()) as OpenverseSearchResponse;
			if (requestToken !== activeRequestToken) return;

			if (!response.ok || json.success === false) {
				set({
					isLoading: false,
					hasLoadedInitial: true,
					error: json.error || `Openverse search failed (${response.status})`,
				});
				return;
			}

			const items = Array.isArray(json.results) ? json.results : [];
			set({
				results: items,
				resultCount: json.resultCount ?? items.length,
				pageCount: Math.max(1, json.pageCount ?? 1),
				page: json.page ?? targetPage,
				isLoading: false,
				hasLoadedInitial: true,
				error: null,
			});
		} catch (error) {
			if (requestToken !== activeRequestToken) return;
			set({
				isLoading: false,
				hasLoadedInitial: true,
				error:
					error instanceof Error
						? error.message
						: "Failed to load sound effects from Openverse API.",
			});
		}
	},

	loadWaveform: async (effect) => {
		if (get().waveforms[effect.id] || !effect.waveformUrl) return;
		try {
			const res = await fetchMedia(effect.waveformUrl);
			if (!res.ok) return;
			const data = (await res.json()) as { points?: number[] };
			if (!Array.isArray(data.points) || data.points.length === 0) return;
			set((prev) => ({
				waveforms: {
					...prev.waveforms,
					[effect.id]: downsampleWaveform(data.points!, 32),
				},
			}));
		} catch {
			// Waveform preview is progressive enhancement; keep clean fallback bars.
		}
	},
}));

function downsampleWaveform(points: number[], bucketCount: number): number[] {
	if (points.length === 0) return [];
	if (points.length <= bucketCount) return points;
	const buckets: number[] = [];
	for (let i = 0; i < bucketCount; i++) {
		const start = Math.floor((i * points.length) / bucketCount);
		const end = Math.max(start + 1, Math.floor(((i + 1) * points.length) / bucketCount));
		let peak = 0;
		for (let j = start; j < end; j++) {
			const val = Math.abs(points[j] ?? 0);
			if (val > peak) peak = val;
		}
		buckets.push(peak);
	}
	return buckets;
}
