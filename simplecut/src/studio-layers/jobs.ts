import { bavkFetch } from "@/lib/bavk-client";
import type { EditorCore } from "@/core";
import type { MotionAtlas, StudioMotion } from "./types";

interface JobResponse {
	attempt: string;
	status: StudioMotion["status"];
	atlas?: Omit<MotionAtlas, "url">;
	error?: string;
}

async function refreshLayer(motion: StudioMotion, signal: AbortSignal): Promise<StudioMotion> {
	const path = "/api/studio/layers/" + encodeURIComponent(motion.projectId) + "/" + encodeURIComponent(motion.layerId);
	const response = await bavkFetch(path + "?attempt=" + encodeURIComponent(motion.attempt), { signal, cache: "no-store" });
	const job = response.ok ? await response.json() as JobResponse : null;
	if (response.status === 404 || (job && job.attempt !== motion.attempt)) {
		const submitted = await bavkFetch(path, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ recipe: motion.recipe, attempt: motion.attempt }),
			signal,
		});
		if (submitted.status >= 400 && submitted.status < 500 && submitted.status !== 409 && submitted.status !== 429) {
			const error = await submitted.json().catch(() => ({}));
			return { ...motion, status: "failed", error: error.error || "Studio could not queue this animation." };
		}
		return motion;
	}
	if (response.status === 401 || response.status === 403) {
		return { ...motion, status: "failed", error: "You need project access to render this layer." };
	}
	if (!job) return motion;
	const atlas = job.atlas
		? { ...job.atlas, url: path + "/assets/" + encodeURIComponent(job.attempt) }
		: motion.atlas;
	if (job.status === motion.status && job.error === motion.error && atlas?.url === motion.atlas?.url) {
		return motion;
	}
	return { ...motion, status: job.status, error: job.error, atlas };
}

/** Queued layers persist on the scene. A reload resumes each render by its existing ID. */
export function monitorStudioLayerJobs(editor: EditorCore): () => void {
	const abort = new AbortController();
	let polling = false;
	const check = async () => {
		if (polling || abort.signal.aborted) return;
		const projectId = editor.project.getActiveOrNull()?.metadata.id;
		const scene = editor.scenes.getActiveSceneOrNull();
		if (!projectId || !scene) return;
		const jobs = scene.tracks.overlay.flatMap((track) => track.type === "graphic"
			? track.elements.flatMap((element) => {
				const motion = element.type === "graphic" ? element.studioMotion : undefined;
				return motion && (motion.status === "queued" || motion.status === "rendering")
					? [{ trackId: track.id, elementId: element.id, motion }]
					: [];
			})
			: []);
		if (!jobs.length) return;
		polling = true;
		try {
			const byAttempt = new Map<string, Promise<StudioMotion>>();
			const outcomes = await Promise.all(jobs.map(async (job) => {
				const existing = byAttempt.get(job.motion.attempt);
				const update = existing ?? refreshLayer(job.motion, abort.signal).catch(() => job.motion);
				byAttempt.set(job.motion.attempt, update);
				return { job, latest: await update };
			}));
			const activeScene = editor.scenes.getActiveSceneOrNull();
			if (abort.signal.aborted || activeScene?.id !== scene.id ||
				editor.project.getActiveOrNull()?.metadata.id !== projectId) return;
			const updates = outcomes.flatMap(({ job, latest }) => {
				if (latest === job.motion) return [];
				const track = activeScene.tracks.overlay.find((track) => track.id === job.trackId);
				const current = track?.elements.find((element) => element.id === job.elementId);
				if (current?.type !== "graphic" || current.studioMotion?.attempt !== job.motion.attempt) return [];
				return [{ trackId: job.trackId, elementId: job.elementId, patch: { studioMotion: latest } }];
			});
			editor.timeline.updateElements({ updates, pushHistory: false });
		} finally {
			polling = false;
		}
	};

	const timer = setInterval(() => { void check(); }, 1500);
	void check();
	return () => {
		abort.abort();
		clearInterval(timer);
	};
}
