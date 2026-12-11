import { proxyToBavk } from "@/lib/bavk-proxy";
import {
	OPENVERSE_API_BASE,
	OPENVERSE_USER_AGENT,
} from "@/sound-effects/openverse-normalize";

export async function GET(
	request: Request,
	{ params }: { params: Promise<{ id: string }> },
) {
	const { id } = await params;
	if (!/^[a-zA-Z0-9-]+$/.test(id)) {
		return Response.json(
			{ success: false, error: "Invalid Openverse audio id." },
			{ status: 400 },
		);
	}

	const proxied = await proxyToBavk({
		request,
		targetPath: `/api/audio/openverse/waveform/${encodeURIComponent(id)}`,
		requireAuth: false,
		includeSuccessFalse: true,
	});
	if (proxied.status !== 502) {
		return proxied;
	}

	try {
		const res = await fetch(`${OPENVERSE_API_BASE}/audio/${encodeURIComponent(id)}/waveform/`, {
			headers: {
				Accept: "application/json",
				"User-Agent": OPENVERSE_USER_AGENT,
			},
			cache: "force-cache",
		});
		if (!res.ok) {
			return Response.json(
				{ success: false, error: `Openverse waveform error (${res.status})` },
				{ status: 502 },
			);
		}
		const data = (await res.json()) as { len?: number; points?: number[] };
		return Response.json({
			success: true,
			len: Number(data.len ?? data.points?.length ?? 0),
			points: Array.isArray(data.points) ? data.points : [],
		});
	} catch (error) {
		return Response.json(
			{
				success: false,
				error: error instanceof Error ? error.message : "Waveform fetch failed",
			},
			{ status: 502 },
		);
	}
}
