import { create } from "zustand";

export type MediaUploadStage =
	| "preparing"
	| "init"
	| "uploading"
	| "saving"
	| "ready"
	| "error";

export interface MediaUploadTask {
	id: string;
	projectId: string;
	mediaId?: string;
	filename: string;
	stage: MediaUploadStage;
	progress: number;
	storageProvider?: "bunny" | "local";
	cdnUrl?: string;
	error?: string;
	updatedAt: number;
}

interface MediaUploadStore {
	tasks: Record<string, MediaUploadTask>;
	startPreparing: (params: { projectId: string; filename: string }) => string;
	finishPreparing: (id: string) => void;
	upsertTask: (task: MediaUploadTask) => void;
	removeTask: (id: string) => void;
	clearProjectTasks: (projectId: string) => void;
}

let prepSeq = 0;

export function isUploadBlockingStage(stage: MediaUploadStage): boolean {
	return (
		stage === "preparing" ||
		stage === "init" ||
		stage === "uploading" ||
		stage === "saving"
	);
}

export function getProjectUploadTasks(
	tasks: Record<string, MediaUploadTask>,
	projectId?: string | null,
): MediaUploadTask[] {
	const values = Object.values(tasks);
	const filtered = projectId
		? values.filter((t) => t.projectId === projectId)
		: values;
	return filtered.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function isEditLockedByUpload(
	tasks: Record<string, MediaUploadTask>,
	projectId?: string | null,
): boolean {
	return getProjectUploadTasks(tasks, projectId).some((t) =>
		isUploadBlockingStage(t.stage),
	);
}

export function hasActiveVideoUpload(projectId?: string | null): boolean {
	return isEditLockedByUpload(useMediaUploadStore.getState().tasks, projectId);
}

export const useMediaUploadStore = create<MediaUploadStore>((set) => ({
	tasks: {},
	startPreparing: ({ projectId, filename }) => {
		const id = `prep_${Date.now()}_${++prepSeq}`;
		set((state) => ({
			tasks: {
				...state.tasks,
				[id]: {
					id,
					projectId,
					filename,
					stage: "preparing",
					progress: 2,
					updatedAt: Date.now(),
				},
			},
		}));
		return id;
	},
	finishPreparing: (id) => {
		set((state) => {
			if (!(id in state.tasks)) return state;
			const next = { ...state.tasks };
			delete next[id];
			return { tasks: next };
		});
	},
	upsertTask: (task) => {
		set((state) => ({
			tasks: {
				...state.tasks,
				[task.id]: task,
			},
		}));
	},
	removeTask: (id) => {
		set((state) => {
			if (!(id in state.tasks)) return state;
			const next = { ...state.tasks };
			delete next[id];
			return { tasks: next };
		});
	},
	clearProjectTasks: (projectId) => {
		set((state) => {
			const next: Record<string, MediaUploadTask> = {};
			for (const [key, val] of Object.entries(state.tasks)) {
				if (val.projectId !== projectId) {
					next[key] = val;
				}
			}
			return { tasks: next };
		});
	},
}));
