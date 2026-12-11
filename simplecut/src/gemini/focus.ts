export const GEMINI_PROMPT_INPUT_ID = "gemini-prompt-input";

/** Focuses the Gemini message field once it's on screen. */
export function focusGeminiPrompt(): void {
	requestAnimationFrame(() =>
		document.getElementById(GEMINI_PROMPT_INPUT_ID)?.focus(),
	);
}
