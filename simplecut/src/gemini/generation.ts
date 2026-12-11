import { useGeminiChatStore } from "./chat-store";
import { stopBackgroundEditJob } from "./edit-jobs";
import { sanitizeUserFacingError } from "@/lib/human-error";

let generationController: AbortController | null = null;
let activeServerEditJobId: string | null = null;

/**
 * Tracks a local UI watcher or foreground canvas edit controller.
 * Detaching the watcher NEVER stops a persistent server edit job — only explicit user Stop does.
 */
export function beginGeneration(): AbortController {
	generationController?.abort();
	const controller = new AbortController();
	generationController = controller;
	useGeminiChatStore.getState().setGenerating(true);
	return controller;
}

export function setActiveServerEditJobId(jobId: string | null): void {
	activeServerEditJobId = jobId;
	useGeminiChatStore.getState().setActiveEditJobId(jobId);
}

export function endGeneration({
	controller,
}: {
	controller: AbortController;
}): void {
	if (generationController !== controller) return;
	generationController = null;
	activeServerEditJobId = null;
	const state = useGeminiChatStore.getState();
	state.setActiveEditJobId(null);
	state.setGenerating(false);
}

/** Detaches client polling/UI listeners (e.g. on route or project switch) WITHOUT stopping the server job. */
export function detachGenerationWatcher(): void {
	generationController?.abort();
	generationController = null;
	activeServerEditJobId = null;
	const state = useGeminiChatStore.getState();
	state.setActiveEditJobId(null);
	state.setGenerating(false);
}

/**
 * Stops a background edit job ONLY when the user explicitly requests Stop.
 */
export async function stopEditJobByUser(jobId: string): Promise<void> {
	const store = useGeminiChatStore.getState();
	if (activeServerEditJobId === jobId || store.activeEditJobId === jobId) {
		generationController?.abort();
		generationController = null;
		activeServerEditJobId = null;
		store.setActiveEditJobId(null);
		store.setGenerating(false);
	}
	for (const msg of store.messages) {
		if (msg.role === "model" && msg.editJobId === jobId) {
			store.updateModelMessage({
				id: msg.id,
				update: (m) => ({
					...m,
					status: "stopped",
					liveProgress: undefined,
				}),
			});
		}
	}
	await stopBackgroundEditJob(jobId);
}

/** Explicitly invoked by the user's Stop button in chat controls. */
export function stopGenerating(): void {
	const jobId =
		activeServerEditJobId ?? useGeminiChatStore.getState().activeEditJobId;
	generationController?.abort();
	if (jobId) {
		void stopEditJobByUser(jobId).catch((err) => {
			console.warn("[generation] User stop request warning:", err);
		});
	}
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
