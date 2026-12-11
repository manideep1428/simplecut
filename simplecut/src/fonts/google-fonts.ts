import type { FontAtlas } from "@/fonts/types";
import { SYSTEM_FONTS } from "@/fonts/system-fonts";

const GOOGLE_FONTS_CSS = "https://fonts.googleapis.com/css2";
const FONT_ATLAS_PATH = "/fonts/font-atlas.json";
const FONT_CHUNK_PATH_PREFIX = "/fonts/font-chunk-";
const FONT_LOAD_TIMEOUT_MS = 3500;

const fullLoaded = new Set<string>();
const inFlightLoads = new Map<string, Promise<void>>();
const fontLoadListeners = new Set<() => void>();

let fontLoadRevision = 0;
let cachedAtlas: FontAtlas | null = null;
let atlasFetchPromise: Promise<FontAtlas | null> | null = null;

function encodeGoogleFontsFamily(family: string): string {
	return family.replace(/ /g, "+");
}

export function getFontLoadRevision(): number {
	return fontLoadRevision;
}

export function bumpFontLoadRevision(): void {
	fontLoadRevision += 1;
	for (const listener of fontLoadListeners) {
		try {
			listener();
		} catch {
			// ignore listener failures
		}
	}
}

export function subscribeFontLoaded(listener: () => void): () => void {
	fontLoadListeners.add(listener);
	return () => {
		fontLoadListeners.delete(listener);
	};
}

export function getCachedFontAtlas(): FontAtlas | null {
	return cachedAtlas;
}

export function clearFontAtlasCache(): void {
	cachedAtlas = null;
	atlasFetchPromise = null;
	fullLoaded.clear();
	inFlightLoads.clear();
}

export function loadFontAtlas(): Promise<FontAtlas | null> {
	if (cachedAtlas) return Promise.resolve(cachedAtlas);
	if (atlasFetchPromise) return atlasFetchPromise;

	atlasFetchPromise = fetch(FONT_ATLAS_PATH)
		.then(async (response) => {
			if (!response.ok) return null;
			const data: FontAtlas = await response.json();
			cachedAtlas = data;
			preloadChunkImages({ atlas: data });
			return data;
		})
		.catch(() => null);

	return atlasFetchPromise;
}

function preloadChunkImages({ atlas }: { atlas: FontAtlas }): void {
	const maxChunk = Math.max(
		...Object.values(atlas.fonts).map((entry) => entry.ch),
	);
	for (let i = 0; i <= maxChunk; i++) {
		const img = new Image();
		img.src = `${FONT_CHUNK_PATH_PREFIX}${i}.avif`;
	}
}

function resolveRequestedWeights(family: string, requested?: number[]): number[] {
	const atlasEntry = cachedAtlas?.fonts[family];
	if (atlasEntry?.s && atlasEntry.s.length > 0) {
		const parsed = atlasEntry.s
			.map((token) => Number.parseInt(token, 10))
			.filter((n) => Number.isFinite(n) && n >= 100 && n <= 1000);
		if (parsed.length > 0) {
			const unique = [...new Set(parsed)].sort((a, b) => a - b);
			return unique;
		}
	}
	return requested && requested.length > 0 ? requested : [400, 700];
}

function loadStylesheet(href: string): Promise<boolean> {
	if (typeof document === "undefined") return Promise.resolve(false);
	const existing = Array.from(document.head.querySelectorAll('link[rel="stylesheet"]')).find(
		(el) => el.getAttribute("href") === href,
	);
	if (existing) return Promise.resolve(true);

	return new Promise<boolean>((resolve) => {
		let settled = false;
		const finish = (ok: boolean) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve(ok);
		};
		const timer = setTimeout(() => finish(false), FONT_LOAD_TIMEOUT_MS);
		const link = document.createElement("link");
		link.rel = "stylesheet";
		link.href = href;
		link.addEventListener("load", () => finish(true), { once: true });
		link.addEventListener("error", () => finish(false), { once: true });
		document.head.appendChild(link);
	});
}

export async function loadFullFont({
	family,
	weights,
}: {
	family: string;
	weights?: number[];
}): Promise<void> {
	if (!family || SYSTEM_FONTS.has(family) || typeof document === "undefined") {
		return;
	}
	if (fullLoaded.has(family)) return;
	const activePromise = inFlightLoads.get(family);
	if (activePromise) return activePromise;

	const task = (async () => {
		const resolvedWeights = resolveRequestedWeights(family, weights);
		const encoded = encodeGoogleFontsFamily(family);
		const withWeightsUrl = `${GOOGLE_FONTS_CSS}?family=${encoded}:wght@${resolvedWeights.join(";")}&display=swap`;
		const ok = await loadStylesheet(withWeightsUrl);
		if (!ok) {
			// Fallback URL without :wght@ works for variable/italic/irregular Google Font families.
			await loadStylesheet(`${GOOGLE_FONTS_CSS}?family=${encoded}&display=swap`);
		}

		const safeFamily = family.replace(/"/g, '\\"');
		const primaryWeight = resolvedWeights.includes(400)
			? 400
			: resolvedWeights[0] ?? 400;
		await Promise.race([
			Promise.allSettled([
				document.fonts.load(`${primaryWeight} 16px "${safeFamily}"`),
				...(resolvedWeights.includes(700)
					? [document.fonts.load(`700 16px "${safeFamily}"`)]
					: []),
			]),
			new Promise((resolve) => setTimeout(resolve, FONT_LOAD_TIMEOUT_MS)),
		]);

		fullLoaded.add(family);
		bumpFontLoadRevision();
	})().finally(() => {
		inFlightLoads.delete(family);
	});

	inFlightLoads.set(family, task);
	return task;
}

export async function loadFonts({
	families,
}: {
	families: string[];
}): Promise<void> {
	const googleFonts = families.filter((family) => !SYSTEM_FONTS.has(family));
	await Promise.all(googleFonts.map((family) => loadFullFont({ family })));
}
