import { toast } from "sonner";

export interface MediaUploadToastResult {
	uploadedCount: number;
	assetNames?: string[];
	hasVideo?: boolean;
}

function getAssetLabel({ count }: { count: number }): string {
	return count === 1 ? "media asset" : "media assets";
}

function waitForNextPaint(): Promise<void> {
	return new Promise((resolve) => {
		requestAnimationFrame(() => {
			requestAnimationFrame(() => resolve());
		});
	});
}

export async function showMediaUploadToast<T extends MediaUploadToastResult>({
	filesCount,
	promise,
}: {
	filesCount: number;
	promise: Promise<T> | (() => Promise<T>);
}) {
	const run = typeof promise === "function" ? promise : () => promise;
	const toastPromise = toast.promise(async () => {
		await waitForNextPaint();
		return run();
	}, {
		loading: `Importing ${getAssetLabel({ count: filesCount })}...`,
		success: ({ uploadedCount, assetNames, hasVideo }) => {
			if (uploadedCount === 1) {
				const assetName = assetNames?.[0];
				if (hasVideo) {
					return assetName
						? `${assetName} added — uploading video to CDN...`
						: "Video added — uploading to CDN...";
				}
				return assetName
					? `${assetName} has been imported`
					: "1 media asset has been imported";
			}

			if (uploadedCount > 1) {
				return hasVideo
					? `${uploadedCount} media assets added — uploading video to CDN...`
					: `${uploadedCount} media assets have been imported`;
			}

			return "No media assets were imported";
		},
		error: `Failed to import ${getAssetLabel({ count: filesCount })}`,
	});

	return toastPromise.unwrap();
}
