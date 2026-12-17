import { toast } from "sonner";
import { useGeminiChatStore, type GeminiModelMessage } from "./chat-store";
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
	const watching = activeServerEditJobId === jobId || store.activeEditJobId === jobId;
	if (watching) {
		generationController?.abort();
		generationController = null;
		activeServerEditJobId = null;
		store.setActiveEditJobId(null);
		store.setGenerating(false);
	}
	const turns = store.messages.filter(
		(msg): msg is GeminiModelMessage => msg.role === "model" && msg.editJobId === jobId,
	);
	for (const msg of turns) {
		store.updateModelMessage({
			id: msg.id,
			update: (m) => ({
				...m,
				status: "stopped",
				liveProgress: undefined,
			}),
		});
	}
	try {
		await stopBackgroundEditJob(jobId);
	} catch (error) {
		// The job is still running. Show it again so Convex snapshots keep it current.
		const latest = useGeminiChatStore.getState();
		for (const msg of turns) {
			latest.updateModelMessage({
				id: msg.id,
				update: (m) => m.status === "stopped"
					? { ...m, status: msg.status, liveProgress: msg.liveProgress }
					: m,
			});
		}
		if (watching) {
			latest.setActiveEditJobId(jobId);
			latest.setGenerating(true);
		}
		throw error;
	}
}

export function notifyStopFailed(): void {
	toast.error("Could not stop the edit. It is still running.");
}

/** Explicitly invoked by the user's Stop button in chat controls. */
export function stopGenerating(): void {
	const jobId =
		activeServerEditJobId ?? useGeminiChatStore.getState().activeEditJobId;
	generationController?.abort();
	if (jobId) {
		void stopEditJobByUser(jobId).catch(notifyStopFailed);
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
