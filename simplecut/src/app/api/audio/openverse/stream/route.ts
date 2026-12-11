import { proxyToBavk } from "@/lib/bavk-proxy";
import {
	OPENVERSE_USER_AGENT,
	validateOpenverseAudioStreamUrl,
} from "@/sound-effects/openverse-normalize";

export async function GET(request: Request) {
	const proxied = await proxyToBavk({
		request,
		targetPath: "/api/audio/openverse/stream",
		requireAuth: false,
		includeSuccessFalse: true,
	});
	if (proxied.status !== 502) {
		return proxied;
	}

	const rawUrl = new URL(request.url).searchParams.get("url") || "";
	const targetUrl = validateOpenverseAudioStreamUrl(rawUrl);
	if (!targetUrl) {
		return Response.json(
			{ success: false, error: "Invalid or disallowed audio URL." },
			{ status: 400 },
		);
	}

	try {
		const headers: Record<string, string> = {
			"User-Agent": OPENVERSE_USER_AGENT,
		};
		const range = request.headers.get("range");
		if (range) headers["Range"] = range;

		const upstream = await fetch(targetUrl.toString(), { headers });
		if (!upstream.ok && upstream.status !== 206) {
			return Response.json(
				{ success: false, error: `Upstream audio fetch failed (${upstream.status}).` },
				{ status: 502 },
			);
		}

		const contentType = upstream.headers.get("content-type") || "audio/mpeg";
		if (
			!contentType.startsWith("audio/") &&
			contentType !== "application/ogg" &&
			contentType !== "video/ogg" &&
			contentType !== "application/octet-stream"
		) {
			return Response.json(
				{ success: false, error: "Target URL did not return audio content." },
				{ status: 415 },
			);
		}

		const outHeaders = new Headers();
		outHeaders.set("Content-Type", contentType);
		outHeaders.set("Cache-Control", "public, max-age=86400");
		for (const key of ["accept-ranges", "content-length", "content-range"]) {
			const val = upstream.headers.get(key);
			if (val) outHeaders.set(key, val);
		}

		return new Response(upstream.body, {
			status: upstream.status,
			headers: outHeaders,
		});
	} catch (error) {
		return Response.json(
			{
				success: false,
				error:
					error instanceof Error ? error.message : "Failed to stream Openverse audio.",
			},
			{ status: 502 },
		);
	}
}
