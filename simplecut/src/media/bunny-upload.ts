import { toast } from "sonner";
import { api } from "@convex/_generated/api";
import { syncConvexHttpAuth } from "@/lib/convex";
import { uploadMediaToCloudAndStartJobs } from "@/captions/proxy-cache";
import type { MediaAsset } from "@/media/types";
import type { MediaAssetData } from "@/services/storage/types";
import { useMediaUploadStore } from "./upload-store";

interface UploadRegistration {
	projectId: string;
	asset: MediaAsset;
	onAssetPatched: (patch: Partial<MediaAssetData>) => void | Promise<void>;
}

const inFlightUploads = new Map<string, Promise<void>>();
const uploadRegistry = new Map<string, UploadRegistration>();

const VIDEO_EXTENSIONS = /\.(mp4|mov|webm|mkv|avi|m4v|3gp|wmv|flv|mpeg|mpg)$/i;

export function isVideoFile(file: File): boolean {
	return file.type.startsWith("video/") || VIDEO_EXTENSIONS.test(file.name);
}

export function shouldAutoUploadVideoAsset(asset: MediaAsset): boolean {
	if (typeof window === "undefined") return false;
	if (asset.type !== "video" || asset.ephemeral) return false;
	if (asset.cdnUrl || asset.originalUrl || asset.storageKey) return false;
	return asset.file instanceof File && asset.file.size > 0;
}

export function startPreparingVideoUploads({
	projectId,
	files,
}: {
	projectId: string;
	files: File[];
}): () => void {
	if (typeof window === "undefined") return () => {};
	const videoFiles = files.filter(isVideoFile);
	if (videoFiles.length === 0) return () => {};

	const store = useMediaUploadStore.getState();
	const prepIds = videoFiles.map((file) =>
		store.startPreparing({ projectId, filename: file.name }),
	);
	return () => {
		const currentStore = useMediaUploadStore.getState();
		for (const id of prepIds) {
			currentStore.finishPreparing(id);
		}
	};
}

function clearMatchingPreparingTasks(projectId: string, filename: string) {
	const store = useMediaUploadStore.getState();
	for (const task of Object.values(store.tasks)) {
		if (
			task.stage === "preparing" &&
			task.projectId === projectId &&
			task.filename === filename
		) {
			store.finishPreparing(task.id);
		}
	}
}

async function persistCdnUrlInClientConvex({
	projectId,
	mediaId,
	asset,
	storageProvider,
	storageKey,
	cdnUrl,
	proxyUrl,
	audioUrl,
}: {
	projectId: string;
	mediaId: string;
	asset: MediaAsset;
	storageProvider: "bunny" | "local";
	storageKey: string;
	cdnUrl: string;
	proxyUrl?: string;
	audioUrl?: string;
}): Promise<boolean> {
	if (typeof window === "undefined") return false;
	try {
		const client = await syncConvexHttpAuth();
		const now = new Date().toISOString();
		await client.mutation(api.backend.upsertMediaRecord, {
			recordId: `med_${projectId}_${mediaId}`,
			projectId,
			mediaId,
			title: asset.name,
			mediaType: asset.type,
			filename: asset.name,
			mimeType: asset.file.type || "video/mp4",
			size: asset.file.size,
			storageProvider,
			storageKey,
			cdnUrl,
			originalUrl: cdnUrl,
			...(proxyUrl ? { proxyUrl } : {}),
			...(audioUrl ? { audioUrl } : {}),
			streamUrl: cdnUrl,
			downloadUrl: cdnUrl,
			metadataJson: JSON.stringify({
				projectId,
				mediaId,
				storageProvider,
				storageKey,
				cdnUrl,
			}),
			createdAt: now,
			updatedAt: now,
		});
		return true;
	} catch {
		return false;
	}
}

export async function uploadVideoAssetToBunny({
	projectId,
	asset,
	onAssetPatched,
}: UploadRegistration): Promise<void> {
	if (typeof window === "undefined") return;
	const uploadKey = `${projectId}:${asset.id}`;
	uploadRegistry.set(uploadKey, { projectId, asset, onAssetPatched });

	const existing = inFlightUploads.get(uploadKey);
	if (existing) {
		return existing;
	}

	const taskId = asset.id;
	const store = useMediaUploadStore.getState();
	clearMatchingPreparingTasks(projectId, asset.name);

	store.upsertTask({
		id: taskId,
		projectId,
		mediaId: asset.id,
		filename: asset.name,
		stage: "init",
		progress: 5,
		updatedAt: Date.now(),
	});

	const run = (async () => {
		try {
			const res = await uploadMediaToCloudAndStartJobs({
				projectId,
				mediaId: asset.id,
				file: asset.file,
				autoTranscribe: false,
				onProgress: (state) => {
					const currentStore = useMediaUploadStore.getState();
					const pct =
						state.stage === "init"
							? 5
							: state.stage === "uploading"
								? Math.max(8, Math.min(88, Math.round(8 + state.uploadProgress * 80)))
								: state.stage === "saving"
									? 94
									: 100;
					currentStore.upsertTask({
						id: taskId,
						projectId,
						mediaId: asset.id,
						filename: asset.name,
						stage:
							state.stage === "processing" || state.stage === "transcribing"
								? "saving"
								: state.stage,
						progress: pct,
						storageProvider: state.storageProvider,
						cdnUrl: state.cdnUrl,
						updatedAt: Date.now(),
					});
				},
			});

			// Ensure browser-side Convex client also persists the Bunny CDN record
			// even if bavk's server-side Convex sync was unavailable or delayed.
			const clientSaved = res.savedToConvex
				? true
				: await persistCdnUrlInClientConvex({
						projectId,
						mediaId: asset.id,
						asset,
						storageProvider: res.storageProvider,
						storageKey: res.objectKey,
						cdnUrl: res.cdnUrl,
						proxyUrl: res.proxyUrl,
						audioUrl: res.audioUrl,
					});

			await onAssetPatched({
				storageProvider: res.storageProvider,
				storageKey: res.objectKey,
				cdnUrl: res.cdnUrl,
				originalUrl: res.originalUrl,
				...(res.proxyUrl ? { proxyUrl: res.proxyUrl, proxyStatus: "processing" } : {}),
				...(res.audioUrl ? { audioUrl: res.audioUrl } : {}),
				...(res.audioKey ? { audioKey: res.audioKey } : {}),
				...(res.jobId ? { mediaJobId: res.jobId } : {}),
			});

			useMediaUploadStore.getState().upsertTask({
				id: taskId,
				projectId,
				mediaId: asset.id,
				filename: asset.name,
				stage: "ready",
				progress: 100,
				storageProvider: res.storageProvider,
				cdnUrl: res.cdnUrl,
				updatedAt: Date.now(),
			});

			toast.success(
				res.storageProvider === "bunny"
					? `${asset.name} uploaded to Bunny CDN — ready to edit`
					: `${asset.name} uploaded${clientSaved ? " & saved to Convex" : ""} — ready to edit`,
			);

			setTimeout(() => {
				const latest = useMediaUploadStore.getState().tasks[taskId];
				if (latest?.stage === "ready") {
					useMediaUploadStore.getState().removeTask(taskId);
				}
			}, 1500);
		} catch (error) {
			const message =
				error instanceof Error && error.message
					? error.message
					: "Video upload failed.";
			useMediaUploadStore.getState().upsertTask({
				id: taskId,
				projectId,
				mediaId: asset.id,
				filename: asset.name,
				stage: "error",
				progress: 0,
				error: message,
				updatedAt: Date.now(),
			});
			toast.error(`Upload failed for ${asset.name}`, {
				description: message,
			});
		} finally {
			inFlightUploads.delete(uploadKey);
		}
	})();

	inFlightUploads.set(uploadKey, run);
	return run;
}

export async function retryVideoUpload({
	projectId,
	mediaId,
}: {
	projectId: string;
	mediaId: string;
}): Promise<void> {
	const entry = uploadRegistry.get(`${projectId}:${mediaId}`);
	if (!entry) return;
	await uploadVideoAssetToBunny(entry);
}
