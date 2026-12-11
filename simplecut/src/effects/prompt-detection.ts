/**
 * Pure prompt detector for timeline visual effects & clip transitions.
 * Kept side-effect-free for fast unit tests.
 */

const EFFECT_ACTION_KEYWORDS =
	/\b(zoom[\s-]*punch|camera[\s-]*shake|shake|glitch[\s-]*cut|glitch|rgb[\s-]*split|chromatic[\s-]*aberration|vignette|gaussian\s*blur|blur|sharpen|film\s*grain|grain|black\s*(?:and|&)\s*white|monochrome|grayscale|noir|scanlines?|crt|vhs|flash|strobe|neon\s*glow|color\s*adjust|colour\s*adjust|brightness|contrast|saturation|spin|bounce|fade\s*in|fade\s*out|cross\s*fade|crossfade|dissolve|wipe|slide\s*cut|zoom\s*transition|effects?)\b/i;

const EFFECT_VERB_OR_MODIFIER =
	/\b(add|apply|put|set|make|increase|boost|stronger|more|reduce|decrease|weaker|less|remove|delete|clear|disable|enable|turn\s+off|turn\s+on|at\s+\d+(?:\.\d+)?\s*(?:s|sec|secs|seconds?))\b/i;

export function isEffectEditPrompt(prompt: string): boolean {
	const trimmed = prompt.trim();
	if (!trimmed) return false;

	// Never intercept caption styling / caption generation prompts.
	if (/\b(captions?|subtitles?|transcribe|transcription)\b/i.test(trimmed)) {
		return false;
	}
	// Never intercept audio mute / music / faceswap / Veo prompts unless paired with an effect keyword.
	if (
		/\b(faceswap|face\s*swap|remove\s*audio|mute\s*video|create\s*music|generate\s*music|lyria)\b/i.test(
			trimmed,
		)
	) {
		return false;
	}

	return EFFECT_ACTION_KEYWORDS.test(trimmed) && EFFECT_VERB_OR_MODIFIER.test(trimmed);
}
