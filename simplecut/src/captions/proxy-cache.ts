import { bavkFetch, fetchMedia } from "@/lib/bavk-client";
import { create } from "zustand";
import type { MediaAsset } from "@/media/types";

export type PreviewQualityMode = "auto" | "720p" | "original";

interface PreviewQualityStore {
	quality: PreviewQualityMode;
	isGenerating720p: boolean;
	setQuality: (quality: PreviewQualityMode) => void;
	setGenerating720p: (loading: boolean) => void;
}

export const usePreviewQualityStore = create<PreviewQualityStore>((set) => ({
	quality: "auto",
	isGenerating720p: false,
	setQuality: (quality) => set({ quality }),
	setGenerating720p: (isGenerating720p) => set({ isGenerating720p }),
}));

const fetchedProxyFiles = new Map<string, File>();

export function getCachedProxyFile(url: string): File | undefined {
	return fetchedProxyFiles.get(url);
}

export async function fetchProxyAsFile({
	url,
	filename,
}: {
	url: string;
	filename: string;
}): Promise<File> {
	const existing = fetchedProxyFiles.get(url);
	if (existing) return existing;

	const res = await fetchMedia(url);
	if (!res.ok) {
		throw new Error(`Failed to fetch proxy (${res.status})`);
	}
	const blob = await res.blob();
	const file = new File([blob], filename, { type: "video/mp4" });
	fetchedProxyFiles.set(url, file);
	return file;
}

/**
 * Resolves the video File to use in the preview player for a given MediaAsset and quality mode.
 * Final export NEVER calls this — export always uses `asset.file` (the untouched original).
 */
export function resolvePreviewMediaAsset({
	asset,
	quality,
}: {
	asset: MediaAsset;
	quality: PreviewQualityMode;
}): MediaAsset {
	if (asset.type !== "video" || quality === "original") {
		return asset;
	}

	if (quality === "720p" && asset.proxy720Url) {
		const cached = fetchedProxyFiles.get(asset.proxy720Url);
		if (cached) {
			return { ...asset, file: cached, url: asset.proxy720Url };
		}
	}

	if (asset.proxyUrl) {
		const cached = fetchedProxyFiles.get(asset.proxyUrl);
		if (cached) {
			return { ...asset, file: cached, url: asset.proxyUrl };
		}
	}

	return asset;
}

export interface DirectUploadProgress {
	stage: "init" | "uploading" | "saving" | "processing" | "transcribing" | "ready";
	uploadProgress: number;
	storageProvider?: "bunny" | "local";
	cdnUrl?: string;
	objectKey?: string;
	proxyReady: boolean;
	audioReady: boolean;
	transcriptionStatus: string;
	proxyUrl?: string;
	audioUrl?: string;
}

type UploadStrategy =
	| {
			kind: "presigned-put";
			uploadUrl: string;
			method: "PUT";
			headers: Record<string, string>;
			objectKey: string;
			cdnUrl: string;
	  }
	| {
			kind: "bunny-tus";
			tusEndpoint: string;
			libraryId: string;
			videoId: string;
			authorizationSignature: string;
			authorizationExpire: number;
			objectKey: string;
			cdnUrl: string;
	  }
	| {
			kind: "chunked-server";
			uploadId: string;
			chunkUrl: string;
			completeUrl: string;
			chunkSizeBytes: number;
			objectKey: string;
			cdnUrl: string;
	  };

function uploadViaXhrPut({
	url,
	file,
	headers,
	onProgress,
}: {
	url: string;
	file: File;
	headers: Record<string, string>;
	onProgress: (ratio: number) => void;
}): Promise<void> {
	return new Promise((resolve, reject) => {
		const xhr = new XMLHttpRequest();
		xhr.open("PUT", url);
		for (const [k, v] of Object.entries(headers)) {
			xhr.setRequestHeader(k, v);
		}
		xhr.upload.onprogress = (ev) => {
			if (ev.lengthComputable) onProgress(ev.loaded / ev.total);
		};
		xhr.onload = () => {
			if (xhr.status >= 200 && xhr.status < 300) resolve();
			else reject(new Error(`Direct upload failed (HTTP ${xhr.status})`));
		};
		xhr.onerror = () => reject(new Error("Network error during direct upload"));
		xhr.send(file);
	});
}

async function uploadChunkedWithRetry({
	file,
	uploadId,
	chunkSizeBytes,
	onProgress,
}: {
	file: File;
	uploadId: string;
	chunkSizeBytes: number;
	onProgress: (ratio: number) => void;
}): Promise<void> {
	const totalChunks = Math.max(1, Math.ceil(file.size / chunkSizeBytes));
	for (let idx = 0; idx < totalChunks; idx++) {
		const start = idx * chunkSizeBytes;
		const end = Math.min(file.size, start + chunkSizeBytes);
		const slice = file.slice(start, end);

		let lastError: unknown;
		for (let attempt = 0; attempt < 3; attempt++) {
			try {
				const res = await bavkFetch(
					`/api/media/upload-chunk?uploadId=${encodeURIComponent(uploadId)}&chunkIndex=${idx}`,
					{
						method: "PUT",
						body: slice,
					},
				);
				if (!res.ok) throw new Error(`Chunk ${idx} failed (${res.status})`);
				lastError = null;
				break;
			} catch (err) {
				lastError = err;
				await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
			}
		}
		if (lastError) throw lastError;
		onProgress((idx + 1) / totalChunks);
	}

	const completeRes = await bavkFetch("/api/media/upload-complete", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ uploadId, totalChunks }),
	});
	if (!completeRes.ok) {
		throw new Error(`Upload complete failed (${completeRes.status})`);
	}
}

/**
 * Uploads the original video using server-issued Bunny / Storage credentials
 * (never exposing the Bunny AccessKey to the browser), triggers background proxy +
 * 16 kHz mono audio extraction, and resolves as soon as the proxy is ready while
 * transcription continues asynchronously if desired.
 */
export async function uploadMediaToCloudAndStartJobs({
	projectId,
	mediaId,
	file,
	previewHeightHint,
	language = "auto",
	autoTranscribe = true,
	onProgress,
}: {
	projectId: string;
	mediaId: string;
	file: File;
	previewHeightHint?: number;
	language?: string;
	autoTranscribe?: boolean;
	onProgress?: (state: DirectUploadProgress) => void;
}) {
	onProgress?.({
		stage: "init",
		uploadProgress: 0,
		proxyReady: false,
		audioReady: false,
		transcriptionStatus: "pending",
	});

	const initRes = await bavkFetch("/api/media/upload-init", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({
			projectId,
			mediaId,
			filename: file.name,
			mimeType: file.type || "video/mp4",
			fileSize: file.size,
		}),
	});
	if (!initRes.ok) {
		throw new Error(`Upload init failed (${initRes.status})`);
	}
	const { strategy, storageProvider: rawProvider } = (await initRes.json()) as {
		strategy: UploadStrategy;
		storageProvider?: string;
	};
	const storageProvider: "bunny" | "local" =
		rawProvider === "bunny" ? "bunny" : "local";

	if (strategy.kind === "presigned-put") {
		await uploadViaXhrPut({
			url: strategy.uploadUrl,
			file,
			headers: strategy.headers,
			onProgress: (ratio) =>
				onProgress?.({
					stage: "uploading",
					uploadProgress: ratio,
					storageProvider,
					cdnUrl: strategy.cdnUrl,
					objectKey: strategy.objectKey,
					proxyReady: false,
					audioReady: false,
					transcriptionStatus: "pending",
				}),
		});
	} else if (strategy.kind === "chunked-server") {
		await uploadChunkedWithRetry({
			file,
			uploadId: strategy.uploadId,
			chunkSizeBytes: strategy.chunkSizeBytes,
			onProgress: (ratio) =>
				onProgress?.({
					stage: "uploading",
					uploadProgress: ratio,
					storageProvider,
					cdnUrl: strategy.cdnUrl,
					objectKey: strategy.objectKey,
					proxyReady: false,
					audioReady: false,
					transcriptionStatus: "pending",
				}),
		});
	} else {
		// Bunny Stream TUS resumable upload via chunked PATCH requests
		const chunkSize = 5 * 1024 * 1024;
		const createRes = await fetch(strategy.tusEndpoint, {
			method: "POST",
			headers: {
				"Tus-Resumable": "1.0.0",
				"Upload-Length": String(file.size),
				AuthorizationSignature: strategy.authorizationSignature,
				AuthorizationExpire: String(strategy.authorizationExpire),
				LibraryId: strategy.libraryId,
				VideoId: strategy.videoId,
			},
		});
		const uploadLocation =
			createRes.headers.get("location") || strategy.tusEndpoint;
		let offset = 0;
		while (offset < file.size) {
			const nextEnd = Math.min(file.size, offset + chunkSize);
			const patchRes = await fetch(uploadLocation, {
				method: "PATCH",
				headers: {
					"Tus-Resumable": "1.0.0",
					"Upload-Offset": String(offset),
					"Content-Type": "application/offset+octet-stream",
					AuthorizationSignature: strategy.authorizationSignature,
					AuthorizationExpire: String(strategy.authorizationExpire),
					LibraryId: strategy.libraryId,
					VideoId: strategy.videoId,
				},
				body: file.slice(offset, nextEnd),
			});
			if (!patchRes.ok) {
				throw new Error(`TUS chunk upload failed (${patchRes.status})`);
			}
			offset = nextEnd;
			onProgress?.({
				stage: "uploading",
				uploadProgress: offset / Math.max(1, file.size),
				storageProvider,
				cdnUrl: strategy.cdnUrl,
				objectKey: strategy.objectKey,
				proxyReady: false,
				audioReady: false,
				transcriptionStatus: "pending",
			});
		}
	}

	onProgress?.({
		stage: "saving",
		uploadProgress: 1,
		storageProvider,
		cdnUrl: strategy.cdnUrl,
		objectKey: strategy.objectKey,
		proxyReady: false,
		audioReady: false,
		transcriptionStatus: "pending",
	});

	let savedToConvex = false;
	try {
		const registerRes = await bavkFetch("/api/media/upload-register", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				projectId,
				mediaId,
				filename: file.name,
				mimeType: file.type || "video/mp4",
				size: file.size,
				mediaType: "video",
				objectKey: strategy.objectKey,
				cdnUrl: strategy.cdnUrl,
				storageProvider,
				originalUrl: strategy.cdnUrl,
			}),
		});
		if (registerRes.ok) {
			const regJson = (await registerRes.json()) as { savedToConvex?: boolean };
			savedToConvex = Boolean(regJson.savedToConvex);
		}
	} catch {
		// Client fallback will also persist to Convex when available
	}

	let job:
		| {
				jobId: string;
				originalKey: string;
				originalUrl: string;
				proxyUrl?: string;
				audioUrl?: string;
				audioKey?: string;
		  }
		| undefined;
	try {
		const procRes = await bavkFetch("/api/media/process", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				projectId,
				mediaId,
				filename: file.name,
				objectKey: strategy.objectKey,
				previewHeightHint,
				language,
				autoTranscribe,
			}),
		});
		if (procRes.ok) {
			const parsed = (await procRes.json()) as {
				job?: {
					jobId: string;
					originalKey: string;
					originalUrl: string;
					proxyUrl?: string;
					audioUrl?: string;
					audioKey?: string;
				};
			};
			job = parsed.job;
		}
	} catch {
		// Background proxy job failure should not block completed CDN upload
	}

	return {
		storageProvider,
		savedToConvex,
		jobId: job?.jobId,
		objectKey: strategy.objectKey,
		cdnUrl: strategy.cdnUrl,
		originalUrl: strategy.cdnUrl,
		proxyUrl: job?.proxyUrl,
		audioUrl: job?.audioUrl,
		audioKey: job?.audioKey,
	};
}
