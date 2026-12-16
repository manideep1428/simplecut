"use client";

import { useEffect, useState } from "react";
import { resolveMediaSource } from "./bavk-client";
import { bavkApiUrl, isPublicBavkPath } from "./env-config";

/** Keep temporary playback URLs out of project history and release them on unmount. */
export function useMediaSource(url?: string, attempt = 0) {
	const [loaded, setLoaded] = useState<{ url: string; attempt: number; src?: string } | null>(null);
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
				setLoaded({ url: privateUrl, attempt, src: source.src });
			})
			.catch(() => {
				if (!controller.signal.aborted) setLoaded({ url: privateUrl, attempt });
			});
		return () => {
			controller.abort();
			release?.();
		};
	}, [privateUrl, attempt]);

	if (!privateUrl) return { src: target?.href ?? url, failed: false };
	const current = loaded?.url === privateUrl && loaded.attempt === attempt;
	return { src: current ? loaded.src : undefined, failed: current && !loaded.src };
}
