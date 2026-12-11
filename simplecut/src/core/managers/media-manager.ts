import type { EditorCore } from "@/core";
import { toast } from "sonner";
import type { MediaAsset } from "@/media/types";
import type { MediaAssetData } from "@/services/storage/types";
import { storageService } from "@/services/storage/service";
import { generateUUID } from "@/utils/id";
import { videoCache } from "@/services/video-cache/service";
import { waveformCache } from "@/services/waveform-cache/service";
import { BatchCommand, RemoveMediaAssetCommand } from "@/commands";
import {
	shouldAutoUploadVideoAsset,
	uploadVideoAssetToBunny,
} from "@/media/bunny-upload";

export class MediaManager {
	private assets: MediaAsset[] = [];
	private isLoading = false;
	private listeners = new Set<() => void>();
	private triggeredUploadIds = new Set<string>();

	constructor(private editor: EditorCore) {}

	async addMediaAsset({
		projectId,
		asset,
	}: {
		projectId: string;
		asset: Omit<MediaAsset, "id">;
	}): Promise<MediaAsset | null> {
		const newAsset: MediaAsset = {
			...asset,
			id: generateUUID(),
		};

		this.assets = [...this.assets, newAsset];
		this.notify();

		try {
			await storageService.saveMediaAsset({ projectId, mediaAsset: newAsset });
			this.editor.project.ratchetFpsForImportedMedia({
				importedAssets: [newAsset],
			});
			void this.editor.project.ensureThumbnailFromAsset({ asset: newAsset });
			this.triggerAutoUpload({ projectId, asset: newAsset });
			return newAsset;
		} catch (error) {
			console.error("Failed to save media asset:", error);
			this.assets = this.assets.filter((asset) => asset.id !== newAsset.id);
			this.notify();

			if (storageService.isQuotaExceededError({ error })) {
				toast.error("Not enough browser storage", {
					description: error instanceof Error ? error.message : undefined,
				});
			}

			return null;
		}
	}

	removeMediaAsset({ projectId, id }: { projectId: string; id: string }): void {
		this.removeMediaAssets({ projectId, ids: [id] });
	}

	removeMediaAssets({
		projectId,
		ids,
	}: {
		projectId: string;
		ids: string[];
	}): void {
		const uniqueIds = [...new Set(ids)];
		if (uniqueIds.length === 0) {
			return;
		}

		const command =
			uniqueIds.length === 1
				? new RemoveMediaAssetCommand({
						projectId,
						assetId: uniqueIds[0],
					})
				: new BatchCommand(
						uniqueIds.map((id) =>
							new RemoveMediaAssetCommand({
								projectId,
								assetId: id,
							}),
						),
					);

		this.editor.command.execute({ command });
	}

	async loadProjectMedia({ projectId }: { projectId: string }): Promise<void> {
		this.isLoading = true;
		this.notify();

		try {
			const mediaAssets = await storageService.loadAllMediaAssets({
				projectId,
			});
			this.assets = mediaAssets;
			this.notify();
		} catch (error) {
			console.error("Failed to load media assets:", error);
		} finally {
			this.isLoading = false;
			this.notify();
		}
	}

	async clearProjectMedia({ projectId }: { projectId: string }): Promise<void> {
		waveformCache.clearAll();

		this.assets.forEach((asset) => {
			if (asset.url) {
				URL.revokeObjectURL(asset.url);
			}
			if (asset.thumbnailUrl) {
				URL.revokeObjectURL(asset.thumbnailUrl);
			}
		});

		const mediaIds = this.assets.map((asset) => asset.id);
		this.assets = [];
		this.notify();

		try {
			await Promise.all(
				mediaIds.map((id) =>
					storageService.deleteMediaAsset({ projectId, id }),
				),
			);
		} catch (error) {
			console.error("Failed to clear media assets from storage:", error);
		}
	}

	clearAllAssets(): void {
		videoCache.clearAll();
		waveformCache.clearAll();
		this.triggeredUploadIds.clear();

		this.assets.forEach((asset) => {
			if (asset.url) {
				URL.revokeObjectURL(asset.url);
			}
			if (asset.thumbnailUrl) {
				URL.revokeObjectURL(asset.thumbnailUrl);
			}
		});

		this.assets = [];
		this.notify();
	}

	getAssets(): MediaAsset[] {
		return this.assets;
	}

	setAssets({ assets }: { assets: MediaAsset[] }): void {
		const prevIds = new Set(this.assets.map((asset) => asset.id));
		this.assets = assets;
		this.notify();

		const activeProjectId = this.editor.project.getActiveOrNull()?.metadata.id;
		if (activeProjectId) {
			for (const asset of assets) {
				if (!prevIds.has(asset.id)) {
					this.triggerAutoUpload({ projectId: activeProjectId, asset });
				}
			}
		}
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
		let updated = false;
		this.assets = this.assets.map((asset) => {
			if (asset.id !== id) return asset;
			updated = true;
			return {
				...asset,
				...patch,
				id: asset.id,
			};
		});
		if (updated) {
			this.notify();
		}
		await storageService
			.updateMediaAssetMetadata({ projectId, id, patch })
			.catch((error) => {
				console.warn("Failed to update media asset metadata:", error);
			});
	}

	private triggerAutoUpload({
		projectId,
		asset,
	}: {
		projectId: string;
		asset: MediaAsset;
	}): void {
		if (!shouldAutoUploadVideoAsset(asset)) return;
		if (this.triggeredUploadIds.has(asset.id)) return;
		this.triggeredUploadIds.add(asset.id);
		void uploadVideoAssetToBunny({
			projectId,
			asset,
			onAssetPatched: (patch) =>
				this.updateMediaAssetMetadata({ projectId, id: asset.id, patch }),
		});
	}

	isLoadingMedia(): boolean {
		return this.isLoading;
	}

	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	private notify(): void {
		this.listeners.forEach((fn) => {
			fn();
		});
	}
}
