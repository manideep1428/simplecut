"use client";

import { useEffect, useState } from "react";
import { resolveMediaSource } from "./bavk-client";
import { bavkApiUrl, isPublicBavkPath } from "./env-config";

/** Keep temporary playback URLs out of project history and release them on unmount. */
export function useMediaSource(url?: string) {
	const [loaded, setLoaded] = useState<{ url: string; src: string } | null>(null);
	const target = url ? bavkApiUrl(url) : null;
	const privateUrl = target && !isPublicBavkPath(target.pathname) ? target.href : null;
	useEffect(() => {
		if (!privateUrl) return;
		const controller = new AbortController();
		let release: (() => void) | undefined;
		resolveMediaSource(privateUrl, controller.signal)
			.then((source) => {
				if (controller.signal.aborted) return source.release();
				release = source.release;
				setLoaded({ url: privateUrl, src: source.src });
			})
			.catch(() => {
				if (!controller.signal.aborted) setLoaded(null);
			});
		return () => {
			controller.abort();
			release?.();
		};
	}, [privateUrl]);

	if (privateUrl) return loaded?.url === privateUrl ? loaded.src : undefined;
	return target?.href ?? url;
}
