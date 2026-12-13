/**
 * Pure prompt detection helpers for Gemini editor actions and tools.
 * Kept separate from UI and audio side-effects for safe execution in tests and scripts.
 */

export function isTimelinePluginPrompt(text: string): boolean {
	return /\b(zoom(?:ing)?[ -](?:in|out|punch)|(?:slow|snap|punch) zoom|punch[ -]in|push[ -]in|pull[ -]out|ken burns)\b/i.test(text) ||
		(/\b(fade|fades|fading|duck|ducking|lower .+ (?:under|from|during))\b/i.test(text) &&
			/\b(audio|music|soundtrack|voice|volume|bgm)\b/i.test(text));
}

export function isTransformPrompt(text: string, routeMode?: string): boolean {
	if (
		routeMode === "transform" ||
		routeMode === "faceswap" ||
		routeMode === "veo" ||
		routeMode === "caption" ||
		routeMode === "music" ||
		routeMode === "sound_effects" ||
		routeMode === "remove_audio"
	) {
		return true;
	}
	const t = text.toLowerCase();
	return /\b(video\s*transformation|transform\s*video|transform|faceswap|face\s*swap|swap\s*face|replace\s*face|veo|generate\s*video|create\s*video|ai\s*video|cinematic|hono\s*backend|depth\s*mask|genjutsu|caption|captions|subtitle|subtitles|transcribe|transcription|music|create\s*music|generate\s*music|lyria|lira|musicfx|soundtrack|lo-fi|lofi|synthwave|ambient\s*music|sound\s*effects?|sfx|foley|openverse|remove\s*audio|mute|strip\s*audio|silent\s*video)\b/i.test(t);
}

/**
 * Detects if audio captioning or speech transcription is requested.
 */
export function isCaptionPrompt(text: string, routeMode?: string): boolean {
	if (routeMode === "caption") return true;
	return /\b(caption|captions|subtitle|subtitles|transcribe|transcription|speech to text|audio to text)\b/i.test(text);
}

/**
 * Detects if Lyria AI background music creation is requested.
 */
export function isMusicPrompt(text: string, routeMode?: string): boolean {
	if (routeMode === "music") return true;
	const lower = text.toLowerCase();
	if (/\b(zoom[\s-]*punch|glitch|shake|vignette|blur|rgb[\s-]*split|neon[\s-]*glow)\b/i.test(lower)) {
		if (!/\b(music|soundtrack|lyria|lira|musicfx|background\s*music|bgm)\b/i.test(lower)) {
			return false;
		}
	}
	return /\b(music|create\s*music|generate\s*music|make\s*music|lyria|lira|musicfx|soundtrack|background\s*music|bgm|beat|beats|lo-fi|lofi|synthwave|ambient\s*music)\b/i.test(text);
}

/**
 * Detects if audio removal / muting is requested.
 */
export function isRemoveAudioPrompt(text: string, routeMode?: string): boolean {
	if (routeMode === "remove_audio") return true;
	return /\b(mute|remove\s*audio|remove\s*sound|strip\s*audio|strip\s*sound|silent\s*video|no\s*sound|no\s*audio)\b/i.test(text);
}

/**
 * Detects if Openverse sound effects search / insertion is requested.
 */
export function isSoundEffectPrompt(text: string, routeMode?: string): boolean {
	if (routeMode === "sound_effects" || routeMode === "sfx") return true;
	if (/\b(remove\s*sound|strip\s*sound|no\s*sound|mute)\b/i.test(text)) {
		return false;
	}
	return /\b(sound\s*effects?|sfx|foley|openverse)\b/i.test(text);
}

/**
 * Detects if faceswap is specifically requested.
 * ONLY when faceswap is specified should Colab / Python be started!
 */
export function isFaceswapPrompt(text: string, routeMode?: string): boolean {
	if (routeMode === "faceswap") return true;
	return /\b(faceswap|face\s*swap|swap\s*face|replace\s*face)\b/i.test(text);
}
