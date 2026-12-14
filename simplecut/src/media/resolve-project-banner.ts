import { bavkFetch } from "@/lib/bavk-client";
import { api } from "@convex/_generated/api";
import { syncConvexHttpAuth } from "@/lib/convex";
import { storageService } from "@/services/storage/service";
import {
	captureVideoFrameFromUrl,
	getFirstVideoUrlCandidates,
	isBlankThumbnailDataUrl,
} from "./project-thumbnail";

export interface ResolvedProjectBanner {
	thumbnail: string | null;
	fallbackVideoUrl: string | null;
}

/**
 * Resolve a non-black banner frame for a project from its first video asset:
 * 1) Local IndexedDB/OPFS media metadata or local file (if present on this device)
 * 2) Convex `backendMedia` records (`proxyUrl` / Bunny CDN `.mp4` / `originalUrl`)
 */
export async function resolveFirstProjectVideoThumbnail({
	projectId,
}: {
	projectId: string;
}): Promise<ResolvedProjectBanner> {
	const candidateUrls: string[] = [];

	// 1. Check local browser storage metadata first (fast IndexedDB read).
	try {
		const localAssets = await storageService.loadMediaAssetMetadata({ projectId });
		const firstLocalVideo = localAssets.find((a) => a.type === "video");
		if (firstLocalVideo) {
			if (
				firstLocalVideo.thumbnailUrl?.startsWith("data:") &&
				!(await isBlankThumbnailDataUrl(firstLocalVideo.thumbnailUrl))
			) {
				return { thumbnail: firstLocalVideo.thumbnailUrl, fallbackVideoUrl: null };
			}
			for (const url of [
				firstLocalVideo.proxyUrl,
				firstLocalVideo.proxy720Url,
				firstLocalVideo.cdnUrl,
				firstLocalVideo.originalUrl,
			]) {
				if (url) candidateUrls.push(url);
			}
			// Also decode directly from the local OPFS file if stored locally without a valid thumbnail.
			const loaded = await storageService.loadMediaAsset({
				projectId,
				id: firstLocalVideo.id,
			});
			if (loaded?.url) {
				try {
					const captured = await captureVideoFrameFromUrl({
						videoUrl: loaded.url,
					});
					if (captured.dataUrl) {
						return { thumbnail: captured.dataUrl, fallbackVideoUrl: null };
					}
				} finally {
					if (loaded.url.startsWith("blob:")) {
						URL.revokeObjectURL(loaded.url);
					}
				}
			}
		}
	} catch {
		// Ignore local lookup failures on browsers/devices without OPFS/IDB media.
	}

	// 2. Check Convex cloud media records for this project's first video.
	try {
		const records = await (await syncConvexHttpAuth()).query(
			api.backend.listMediaRecords,
			{ projectId },
		);
		candidateUrls.push(
			...getFirstVideoUrlCandidates({
				records: records.map((r) => ({
					mediaId: r.mediaId,
					mediaType: r.mediaType,
					filename: r.filename,
					title: r.title,
					mimeType: r.mimeType,
					cdnUrl: r.cdnUrl,
					proxyUrl: r.proxyUrl,
					proxy720Url: r.proxy720Url,
					originalUrl: r.originalUrl,
					streamUrl: r.streamUrl,
				})),
			}),
		);
	} catch {
		// Fallback to API proxy if Convex HTTP client failed.
		if (typeof fetch === "function") {
			try {
				const res = await bavkFetch(
					`/api/convex/media?projectId=${encodeURIComponent(projectId)}`,
				);
				if (res.ok) {
					const data = (await res.json()) as { media?: unknown[] };
					if (Array.isArray(data.media)) {
						candidateUrls.push(
							...getFirstVideoUrlCandidates({
								records: data.media as never[],
							}),
						);
					}
				}
			} catch {
				// Ignore
			}
		}
	}

	const uniqueUrls = [...new Set(candidateUrls)];
	let corsFallbackUrl: string | null = null;
	for (const url of uniqueUrls) {
		const { dataUrl, corsBlocked } = await captureVideoFrameFromUrl({
			videoUrl: url,
		});
		if (dataUrl) {
			return { thumbnail: dataUrl, fallbackVideoUrl: null };
		}
		if (corsBlocked && !corsFallbackUrl) {
			corsFallbackUrl = url;
		}
	}

	return {
		thumbnail: null,
		fallbackVideoUrl: corsFallbackUrl,
	};
}
