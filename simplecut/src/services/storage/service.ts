import { bavkFetch } from "@/lib/bavk-client";
import { api } from "@convex/_generated/api";
import { syncConvexHttpAuth } from "@/lib/convex";
import type { TProject, TProjectMetadata } from "@/project/types";
import { getProjectDurationFromScenes } from "@/timeline/scenes";
import type { MediaAsset } from "@/media/types";
import { IndexedDBAdapter } from "./indexeddb-adapter";
import { OPFSAdapter } from "./opfs-adapter";
import {
	type StorageCapacityCheckResult,
	StorageQuotaExceededError,
	evaluateStorageCapacity,
	isStorageQuotaExceededError,
	readStorageQuotaStatus,
} from "./quota";
import type {
	MediaAssetData,
	StorageConfig,
	SerializedProject,
	SerializedScene,
} from "./types";
import {
	migrations,
	runStorageMigrations,
} from "@/services/storage/migrations";
import type { Bookmark, SceneTracks, TScene } from "@/timeline";
import { roundMediaTime } from "@/wasm";

function normalizeBookmarks({ raw }: { raw: unknown }): Bookmark[] {
	if (!Array.isArray(raw)) return [];
	return raw
		.map((item): Bookmark | null => {
			if (typeof item === "number") {
				return { time: roundMediaTime({ time: item }) };
			}
			const obj = item as Record<string, unknown>;
			if (
				typeof obj !== "object" ||
				obj === null ||
				typeof obj.time !== "number"
			) {
				return null;
			}
			return {
				time: roundMediaTime({ time: obj.time }),
				...(typeof obj.note === "string" && { note: obj.note }),
				...(typeof obj.color === "string" && { color: obj.color }),
				...(typeof obj.duration === "number" && {
					duration: roundMediaTime({ time: obj.duration }),
				}),
			};
		})
		.filter((b): b is Bookmark => b !== null);
}


// Project thumbnails are stored on the Convex project row; data URLs longer
// than this are dropped (the editor makes a new, smaller one on exit).
const MAX_THUMBNAIL_LENGTH = 400_000;

function fitThumbnail({ thumbnail }: { thumbnail: string | undefined }) {
	return thumbnail && thumbnail.length <= MAX_THUMBNAIL_LENGTH
		? thumbnail
		: undefined;
}

function toTimestamp({ iso }: { iso: string | undefined }): number {
	const time = iso ? Date.parse(iso) : Number.NaN;
	return Number.isFinite(time) ? time : Date.now();
}

function isSerializedProject(value: unknown): value is SerializedProject {
	if (typeof value !== "object" || value === null) return false;
	const { metadata } = value as { metadata?: unknown };
	return (
		typeof metadata === "object" &&
		metadata !== null &&
		typeof (metadata as { id?: unknown }).id === "string"
	);
}

/**
 * Projects (metadata, scenes, timelines, settings) are stored in Convex.
 * Media files stay in this browser: file contents in OPFS, file details in
 * IndexedDB, one store per project.
 */
class StorageService {
	private config: StorageConfig;
	private migrationsPromise: Promise<void> | null = null;

	constructor() {
		this.config = {
			legacyProjectsDb: "video-editor-projects",
			mediaDb: "video-editor-media",
			version: 1,
		};
	}

	private async ensureMigrations(): Promise<void> {
		this.migrationsPromise ??= (async () => {
			await runStorageMigrations({ migrations });
			await this.purgeLegacyUnownedBrowserProjects();
		})().catch((error) => {
			// Let the next call retry instead of caching the failure.
			this.migrationsPromise = null;
			throw error;
		});
		await this.migrationsPromise;
	}

	/**
	 * Clears legacy unauthenticated browser-only IndexedDB project/media caches
	 * so old local drafts are not imported into a newly authenticated workspace.
	 */
	private async purgeLegacyUnownedBrowserProjects(): Promise<void> {
		if (typeof window === "undefined") return;
		const cleanupMarker = "simplecut:legacy-projects-purged-v1";
		try {
			if (window.localStorage.getItem(cleanupMarker) === "1") return;
		} catch {
			return;
		}

		try {
			const legacyProjects = new IndexedDBAdapter<SerializedProject & { id?: string }>({
				dbName: this.config.legacyProjectsDb,
				storeName: "projects",
				version: this.config.version,
			});
			const legacyIds = await legacyProjects.list();
			await legacyProjects.clear();

			for (const id of legacyIds) {
				await this.deleteProjectMedia({ projectId: id }).catch(() => {});
			}
			window.localStorage.setItem(cleanupMarker, "1");
		} catch (error) {
			console.warn("[storage] Legacy browser cleanup skipped:", error);
		}
	}


	private getProjectMediaAdapters({ projectId }: { projectId: string }) {
		const mediaMetadataAdapter = new IndexedDBAdapter<MediaAssetData>({
			dbName: `${this.config.mediaDb}-${projectId}`,
			storeName: "media-metadata",
			version: this.config.version,
		});

		const mediaAssetsAdapter = new OPFSAdapter(`media-files-${projectId}`);

		return { mediaMetadataAdapter, mediaAssetsAdapter };
	}

	async canStoreFile({
		size,
	}: {
		size: number;
	}): Promise<StorageCapacityCheckResult> {
		const quotaStatus = await readStorageQuotaStatus();
		return evaluateStorageCapacity({
			requiredBytes: size,
			quotaStatus,
		});
	}

	isQuotaExceededError({ error }: { error: unknown }): boolean {
		return isStorageQuotaExceededError({ error });
	}

	private stripAudioBuffers({ tracks }: { tracks: SceneTracks }): SceneTracks {
		return {
			...tracks,
			audio: tracks.audio.map((track) => ({
				...track,
				elements: track.elements.map((element) => {
					const { buffer: _buffer, ...rest } = element;
					return rest;
				}),
			})),
		};
	}

	async saveProject({ project, completedEditJobIds }: { project: TProject; completedEditJobIds?: string[] }): Promise<void> {
		const duration =
			project.metadata.duration ??
			getProjectDurationFromScenes({ scenes: project.scenes });
		const serializedScenes: SerializedScene[] = project.scenes.map((scene) => ({
			id: scene.id,
			name: scene.name,
			isMain: scene.isMain,
			tracks: this.stripAudioBuffers({ tracks: scene.tracks }),
			bookmarks: scene.bookmarks,
			...(scene.captions ? { captions: scene.captions } : {}),
			createdAt: scene.createdAt.toISOString(),
			updatedAt: scene.updatedAt.toISOString(),
		}));

		const serializedProject: SerializedProject = {
			metadata: {
				id: project.metadata.id,
				name: project.metadata.name,
				thumbnail: project.metadata.thumbnail,
				duration,
				createdAt: project.metadata.createdAt.toISOString(),
				updatedAt: project.metadata.updatedAt.toISOString(),
			},
			scenes: serializedScenes,
			currentSceneId: project.currentSceneId,
			settings: project.settings,
			version: project.version,
			appliedEditTools: project.appliedEditTools,
			timelineViewState: project.timelineViewState,
		};

		await this.writeProject({ serializedProject, completedEditJobIds });
	}

	private async writeProject({
		serializedProject, completedEditJobIds,
	}: {
		serializedProject: SerializedProject;
		completedEditJobIds?: string[];
	}): Promise<void> {
		const { thumbnail, ...metadata } = serializedProject.metadata;
		const duration =
			metadata.duration ??
			getProjectDurationFromScenes({
				scenes: (serializedProject.scenes ?? []) as unknown as TScene[],
			});

		const client = await syncConvexHttpAuth();
		await client.mutation(api.projects.save, {
			...(completedEditJobIds?.length ? { completedEditJobIds } : {}),
			metadata: {
				projectId: metadata.id,
				name: metadata.name,
				createdAt: toTimestamp({ iso: metadata.createdAt }),
				updatedAt: toTimestamp({ iso: metadata.updatedAt }),
				duration,
				thumbnail: fitThumbnail({ thumbnail }),
			},
			// The thumbnail lives on the project row, not in the timeline JSON.
			data: JSON.stringify({ ...serializedProject, metadata }),
		});
	}

	async loadProject({
		id,
	}: {
		id: string;
	}): Promise<{ project: TProject } | null> {
		await this.ensureMigrations();
		const client = await syncConvexHttpAuth();
		const stored = await client.query(api.projects.get, {
			projectId: id,
		});
		if (!stored) return null;

		let serializedProject: unknown;
		try {
			serializedProject = JSON.parse(stored.data);
		} catch (error) {
			console.warn("[storage] Skipping project with unreadable data:", { id, error });
			return null;
		}
		if (!isSerializedProject(serializedProject)) {
			console.warn(
				"[storage] Skipping malformed project entry (missing metadata):",
				{ id },
			);
			return null;
		}

		const scenes =
			serializedProject.scenes?.map((scene) => ({
				id: scene.id,
				name: scene.name,
				isMain: scene.isMain,
				tracks: scene.tracks,
				bookmarks: normalizeBookmarks({ raw: scene.bookmarks }),
				...(scene.captions ? { captions: scene.captions } : {}),
				createdAt: new Date(scene.createdAt),
				updatedAt: new Date(scene.updatedAt),
			})) ?? [];

		const project: TProject = {
			metadata: {
				id: stored.metadata.projectId,
				name: stored.metadata.name,
				thumbnail: stored.metadata.thumbnail,
				duration: roundMediaTime({ time: stored.metadata.duration }),
				createdAt: new Date(stored.metadata.createdAt),
				updatedAt: new Date(stored.metadata.updatedAt),
			},
			scenes,
			currentSceneId: serializedProject.currentSceneId || "",
			settings: serializedProject.settings,
			version: serializedProject.version,
			appliedEditTools: serializedProject.appliedEditTools,
			timelineViewState: serializedProject.timelineViewState,
		};

		return { project };
	}

	async loadAllProjectsMetadata(): Promise<TProjectMetadata[]> {
		await this.ensureMigrations();
		const client = await syncConvexHttpAuth();
		const projects = await client.query(api.projects.list, {});

		return projects.map((project) => ({
			id: project.projectId,
			name: project.name,
			thumbnail: project.thumbnail,
			duration: roundMediaTime({ time: project.duration }),
			createdAt: new Date(project.createdAt),
			updatedAt: new Date(project.updatedAt),
		}));
	}

	async repairProjectThumbnail({
		projectId,
		thumbnail,
	}: {
		projectId: string;
		thumbnail: string | undefined;
	}): Promise<void> {
		const client = await syncConvexHttpAuth();
		const stored = await client.query(api.projects.get, {
			projectId,
		});
		if (!stored) return;
		await client.mutation(api.projects.save, {
			metadata: {
				...stored.metadata,
				thumbnail: fitThumbnail({ thumbnail }),
			},
			data: stored.data,
		});
	}

	async deleteProject({ id }: { id: string }): Promise<void> {
		const client = await syncConvexHttpAuth();
		await client.mutation(api.projects.remove, { projectId: id });
		if (typeof fetch === "function") {
			void bavkFetch(`/api/media/project/${encodeURIComponent(id)}?deleteAll=1`, {
				method: "DELETE",
			}).catch(() => {});
		}
	}


	async saveMediaAsset({
		projectId,
		mediaAsset,
	}: {
		projectId: string;
		mediaAsset: MediaAsset;
	}): Promise<void> {
		const { mediaMetadataAdapter, mediaAssetsAdapter } =
			this.getProjectMediaAdapters({ projectId });

		const metadata: MediaAssetData = {
			id: mediaAsset.id,
			name: mediaAsset.name,
			type: mediaAsset.type,
			size: mediaAsset.file.size,
			lastModified: mediaAsset.file.lastModified,
			width: mediaAsset.width,
			height: mediaAsset.height,
			duration: mediaAsset.duration,
			thumbnailUrl: mediaAsset.thumbnailUrl,
			ephemeral: mediaAsset.ephemeral,
			storageProvider: mediaAsset.storageProvider,
			storageKey: mediaAsset.storageKey,
			cdnUrl: mediaAsset.cdnUrl,
			proxyUrl: mediaAsset.proxyUrl,
			proxy720Url: mediaAsset.proxy720Url,
			originalUrl: mediaAsset.originalUrl,
			audioUrl: mediaAsset.audioUrl,
			audioKey: mediaAsset.audioKey,
			proxyStatus: mediaAsset.proxyStatus,
			transcriptionStatus: mediaAsset.transcriptionStatus,
			mediaJobId: mediaAsset.mediaJobId,
		};

		try {
			await mediaAssetsAdapter.set({
				key: mediaAsset.id,
				value: mediaAsset.file,
			});
			await mediaMetadataAdapter.set({
				key: mediaAsset.id,
				value: metadata,
			});
		} catch (error) {
			try {
				await mediaAssetsAdapter.remove(mediaAsset.id);
			} catch {
				// Ignore cleanup failures so the original storage error is preserved.
			}

			if (this.isQuotaExceededError({ error })) {
				throw new StorageQuotaExceededError({
					requiredBytes: mediaAsset.file.size,
				});
			}

			throw error;
		}
	}

	async loadMediaAsset({
		projectId,
		id,
	}: {
		projectId: string;
		id: string;
	}): Promise<MediaAsset | null> {
		const { mediaMetadataAdapter, mediaAssetsAdapter } =
			this.getProjectMediaAdapters({ projectId });

		const [file, metadata] = await Promise.all([
			mediaAssetsAdapter.get(id),
			mediaMetadataAdapter.get(id),
		]);

		if (!file || !metadata) return null;

		let url: string;
		if (metadata.type === "image" && (!file.type || file.type === "")) {
			try {
				const text = await file.text();
				if (text.trim().startsWith("<svg")) {
					const svgBlob = new Blob([text], { type: "image/svg+xml" });
					url = URL.createObjectURL(svgBlob);
				} else {
					url = URL.createObjectURL(file);
				}
			} catch {
				url = URL.createObjectURL(file);
			}
		} else {
			url = URL.createObjectURL(file);
		}

		return {
			id: metadata.id,
			name: metadata.name,
			type: metadata.type,
			file,
			url,
			width: metadata.width,
			height: metadata.height,
			duration: metadata.duration,
			thumbnailUrl: metadata.thumbnailUrl,
			ephemeral: metadata.ephemeral,
			storageProvider: metadata.storageProvider,
			storageKey: metadata.storageKey,
			cdnUrl: metadata.cdnUrl,
			proxyUrl: metadata.proxyUrl,
			proxy720Url: metadata.proxy720Url,
			originalUrl: metadata.originalUrl,
			audioUrl: metadata.audioUrl,
			audioKey: metadata.audioKey,
			proxyStatus: metadata.proxyStatus,
			transcriptionStatus: metadata.transcriptionStatus,
			mediaJobId: metadata.mediaJobId,
		};
	}

	async updateMediaAssetMetadata({
		projectId,
		id,
		patch,
	}: {
		projectId: string;
		id: string;
		patch: Partial<MediaAssetData>;
	}): Promise<void> {
		const { mediaMetadataAdapter } = this.getProjectMediaAdapters({
			projectId,
		});
		const existing = await mediaMetadataAdapter.get(id);
		if (!existing) return;
		await mediaMetadataAdapter.set({
			key: id,
			value: {
				...existing,
				...patch,
				id: existing.id,
			},
		});
	}

	async loadMediaAssetMetadata({
		projectId,
	}: {
		projectId: string;
	}): Promise<MediaAssetData[]> {
		const { mediaMetadataAdapter } = this.getProjectMediaAdapters({
			projectId,
		});
		const mediaIds = await mediaMetadataAdapter.list();
		const records = await Promise.all(
			mediaIds.map((id) => mediaMetadataAdapter.get(id)),
		);
		return records.filter((item): item is MediaAssetData => item !== null);
	}

	async loadAllMediaAssets({
		projectId,
	}: {
		projectId: string;
	}): Promise<MediaAsset[]> {
		const { mediaMetadataAdapter } = this.getProjectMediaAdapters({
			projectId,
		});

		const mediaIds = await mediaMetadataAdapter.list();
		const mediaItems: MediaAsset[] = [];

		for (const id of mediaIds) {
			const item = await this.loadMediaAsset({ projectId, id });
			if (item) {
				mediaItems.push(item);
			}
		}

		return mediaItems;
	}

	async deleteMediaAsset({
		projectId,
		id,
	}: {
		projectId: string;
		id: string;
	}): Promise<void> {
		const { mediaMetadataAdapter, mediaAssetsAdapter } =
			this.getProjectMediaAdapters({ projectId });

		await Promise.all([
			mediaAssetsAdapter.remove(id),
			mediaMetadataAdapter.remove(id),
		]);
	}

	async deleteProjectMedia({
		projectId,
	}: {
		projectId: string;
	}): Promise<void> {
		const { mediaMetadataAdapter, mediaAssetsAdapter } =
			this.getProjectMediaAdapters({ projectId });

		await Promise.all([
			mediaMetadataAdapter.clear(),
			mediaAssetsAdapter.clear(),
		]);
	}


	isOPFSSupported(): boolean {
		return OPFSAdapter.isSupported();
	}

	isIndexedDBSupported(): boolean {
		return "indexedDB" in window;
	}

	isFullySupported(): boolean {
		return this.isIndexedDBSupported() && this.isOPFSSupported();
	}
}

export const storageService = new StorageService();
export { StorageService };
