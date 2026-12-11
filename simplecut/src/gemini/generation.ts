import { useGeminiChatStore } from "./chat-store";
import { sanitizeUserFacingError } from "@/lib/human-error";

let generationController: AbortController | null = null;

/** Marks Gemini as busy. The stop button aborts the returned controller. */
export function beginGeneration(): AbortController {
	generationController?.abort();
	const controller = new AbortController();
	generationController = controller;
	useGeminiChatStore.getState().setGenerating(true);
	return controller;
}

export function endGeneration({
	controller,
}: {
	controller: AbortController;
}): void {
	if (generationController !== controller) return;
	generationController = null;
	useGeminiChatStore.getState().setGenerating(false);
}

/** Stops the chat reply or edit in progress. */
export function stopGenerating(): void {
	generationController?.abort();
}

export function getErrorMessage({
	error,
	fallback,
}: {
	error: unknown;
	fallback: string;
}): string {
	return sanitizeUserFacingError({ error, fallback });
}
