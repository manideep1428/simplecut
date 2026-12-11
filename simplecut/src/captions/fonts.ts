import { bumpFontLoadRevision } from "@/fonts/google-fonts";

export interface BundledCaptionFont {
	family: string;
	label: string;
	weights: number[];
	license: string;
	sources: Array<{
		url: string;
		weight: string;
	}>;
}

/**
 * Commercial-use fonts bundled in `/public/fonts/captions/` (and `bavk/assets/fonts/`).
 * All files are SIL Open Font License (OFL) from Google Fonts.
 */
export const CAPTION_FONTS: readonly BundledCaptionFont[] = [
	{
		family: "Montserrat",
		label: "Montserrat",
		weights: [400, 600, 700, 800, 900],
		license: "SIL OFL 1.1",
		sources: [{ url: "/fonts/captions/Montserrat.ttf", weight: "100 900" }],
	},
	{
		family: "Anton",
		label: "Anton",
		weights: [400],
		license: "SIL OFL 1.1",
		sources: [{ url: "/fonts/captions/Anton-Regular.ttf", weight: "400" }],
	},
	{
		family: "Bangers",
		label: "Bangers",
		weights: [400],
		license: "SIL OFL 1.1",
		sources: [{ url: "/fonts/captions/Bangers-Regular.ttf", weight: "400" }],
	},
	{
		family: "Bebas Neue",
		label: "Bebas Neue",
		weights: [400],
		license: "SIL OFL 1.1",
		sources: [{ url: "/fonts/captions/BebasNeue-Regular.ttf", weight: "400" }],
	},
	{
		family: "Poppins",
		label: "Poppins",
		weights: [400, 700, 800],
		license: "SIL OFL 1.1",
		sources: [
			{ url: "/fonts/captions/Poppins-Regular.ttf", weight: "400" },
			{ url: "/fonts/captions/Poppins-Bold.ttf", weight: "700" },
			{ url: "/fonts/captions/Poppins-ExtraBold.ttf", weight: "800" },
		],
	},
	{
		family: "Inter",
		label: "Inter",
		weights: [400, 500, 600, 700, 800],
		license: "SIL OFL 1.1",
		sources: [{ url: "/fonts/captions/Inter.ttf", weight: "100 900" }],
	},
	{
		family: "Roboto",
		label: "Roboto",
		weights: [400, 500, 700, 900],
		license: "SIL OFL 1.1",
		sources: [{ url: "/fonts/captions/Roboto-Regular.ttf", weight: "100 900" }],
	},
];

let fontsLoadPromise: Promise<void> | null = null;

/**
 * Loads all bundled commercial caption fonts via FontFace so both DOM preview
 * and Canvas2D / WebCodecs export render identical glyphs without network calls.
 */
export function ensureCaptionFontsLoaded(): Promise<void> {
	if (typeof window === "undefined" || typeof FontFace === "undefined") {
		return Promise.resolve();
	}
	if (fontsLoadPromise) return fontsLoadPromise;

	fontsLoadPromise = (async () => {
		const tasks: Promise<void>[] = [];
		for (const font of CAPTION_FONTS) {
			for (const src of font.sources) {
				const face = new FontFace(font.family, `url("${src.url}")`, {
					weight: src.weight,
					style: "normal",
				});
				tasks.push(
					face
						.load()
						.then((loaded) => {
							document.fonts.add(loaded);
						})
						.catch((err) => {
							console.warn(`[captions] Failed to load font ${font.family}:`, err);
						}),
				);
			}
		}
		await Promise.all(tasks);
		bumpFontLoadRevision();
	})();

	return fontsLoadPromise;
}
