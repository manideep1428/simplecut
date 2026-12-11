import { proxyToBavk } from "@/lib/bavk-proxy";
import {
	OPENVERSE_USER_AGENT,
	buildOpenverseSearchUrl,
	normalizeOpenverseApiPayload,
} from "@/sound-effects/openverse-normalize";

export async function GET(request: Request) {
	const proxied = await proxyToBavk({
		request,
		targetPath: "/api/audio/openverse/search",
		requireAuth: false,
		includeSuccessFalse: true,
	});

	if (proxied.status !== 502) {
		return proxied;
	}

	// Direct Openverse API fallback when bavk backend is offline during frontend dev.
	const { searchParams } = new URL(request.url);
	const q = searchParams.get("q") ?? undefined;
	const category = searchParams.get("category") ?? undefined;
	const rawSource = searchParams.get("source");
	const source = rawSource ?? (!category ? "freesound" : undefined);
	const length = searchParams.get("length") ?? undefined;
	const licenseType =
		searchParams.get("licenseType") ?? searchParams.get("license_type") ?? undefined;
	const license = searchParams.get("license") ?? undefined;
	const page = Number(searchParams.get("page") ?? "1") || 1;
	const pageSize =
		Number(searchParams.get("pageSize") ?? searchParams.get("page_size") ?? "20") || 20;

	try {
		const upstreamUrl = buildOpenverseSearchUrl({
			q,
			category,
			source,
			length,
			licenseType,
			license,
			page,
			pageSize,
		});
		const headers = {
			Accept: "application/json",
			"User-Agent": OPENVERSE_USER_AGENT,
		};
		let res = await fetch(upstreamUrl, { headers, cache: "no-store" });
		if (!res.ok) {
			return Response.json(
				{ success: false, error: `Openverse API returned ${res.status}` },
				{ status: res.status === 429 ? 429 : 502 },
			);
		}
		let json = (await res.json()) as Record<string, unknown>;
		let effectiveSource = source;

		if (
			(!Array.isArray(json.results) || json.results.length === 0) &&
			!rawSource &&
			source === "freesound"
		) {
			const broadUrl = buildOpenverseSearchUrl({
				q,
				category,
				source: "all",
				length,
				licenseType,
				license,
				page,
				pageSize,
			});
			const broadRes = await fetch(broadUrl, { headers, cache: "no-store" });
			if (broadRes.ok) {
				json = (await broadRes.json()) as Record<string, unknown>;
				effectiveSource = "all";
			}
		}

		return Response.json(
			normalizeOpenverseApiPayload(json, {
				sourceFilter: effectiveSource,
				page,
				pageSize,
			}),
		);
	} catch (error) {
		return Response.json(
			{
				success: false,
				error:
					error instanceof Error
						? error.message
						: "Failed to query Openverse audio search.",
			},
			{ status: 502 },
		);
	}
}
