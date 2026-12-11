import { Hono } from "hono";

export const OPENVERSE_API_BASE = "https://api.openverse.org/v1";
const OPENVERSE_USER_AGENT = "SimpleCut/1.0 (https://simplecut.app)";

export const OPENVERSE_VALID_CATEGORIES = new Set([
  "sound_effect",
  "music",
  "podcast",
  "pronunciation",
  "news",
  "audiobook",
]);

export const OPENVERSE_VALID_LENGTHS = new Set([
  "shortest",
  "short",
  "medium",
  "long",
]);

export const OPENVERSE_VALID_LICENSE_TYPES = new Set([
  "commercial",
  "modification",
  "all-cc",
  "all",
]);

export const OPENVERSE_VALID_SOURCES = new Set([
  "freesound",
  "jamendo",
  "wikimedia_audio",
]);

export const OPENVERSE_VALID_EXTENSIONS = new Set([
  "mp3",
  "wav",
  "ogg",
  "flac",
]);

export interface OpenverseTag {
  name: string;
  accuracy?: number | null;
}

export interface OpenverseAudioSet {
  title?: string;
  foreign_landing_url?: string;
  creator?: string;
  creator_url?: string;
}

export interface OpenverseAudioItem {
  id: string;
  title: string;
  url: string;
  streamUrl: string;
  waveformUrl: string;
  upstreamWaveformUrl?: string;
  durationMs: number;
  durationSeconds: number;
  filetype?: string;
  filesize?: number;
  bitRate?: number;
  sampleRate?: number;
  creator?: string;
  creatorUrl?: string;
  license?: string;
  licenseVersion?: string;
  licenseUrl?: string;
  attribution?: string;
  foreignLandingUrl?: string;
  provider?: string;
  source?: string;
  category?: string | null;
  tags: string[];
  audioSetTitle?: string;
  mature: boolean;
}

export interface OpenverseSearchParams {
  q?: string;
  category?: string;
  source?: string;
  length?: string;
  licenseType?: string;
  license?: string;
  extension?: string;
  page?: number;
  pageSize?: number;
  mature?: boolean;
}

export interface OpenverseSearchResponse {
  resultCount: number;
  pageCount: number;
  pageSize: number;
  page: number;
  results: OpenverseAudioItem[];
  sourceFilter?: string;
}

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit
) => Promise<Response>;

const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 120;
const searchCache = new Map<
  string,
  { expiresAt: number; payload: OpenverseSearchResponse }
>();
const waveformCache = new Map<
  string,
  { expiresAt: number; payload: { len: number; points: number[] } }
>();

let cachedOAuthToken: { token: string; expiresAt: number } | null = null;

function setBoundedCache<K, V>(
  cache: Map<K, { expiresAt: number; payload: V }>,
  key: K,
  payload: V
): void {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, payload });
}

function getCachedValue<K, V>(
  cache: Map<K, { expiresAt: number; payload: V }>,
  key: K
): V | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    cache.delete(key);
    return null;
  }
  return hit.payload;
}

/** Exchanges optional Openverse OAuth client credentials for higher rate limits. */
async function getOpenverseAccessToken(
  fetchImpl: FetchLike = fetch
): Promise<string | null> {
  const clientId = process.env.OPENVERSE_CLIENT_ID?.trim();
  const clientSecret = process.env.OPENVERSE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;

  if (cachedOAuthToken && Date.now() < cachedOAuthToken.expiresAt - 60_000) {
    return cachedOAuthToken.token;
  }

  try {
    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: "client_credentials",
    });
    const res = await fetchImpl(`${OPENVERSE_API_BASE}/auth_tokens/token/`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": OPENVERSE_USER_AGENT,
      },
      body: body.toString(),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      access_token?: string;
      expires_in?: number;
    };
    if (!data.access_token) return null;
    cachedOAuthToken = {
      token: data.access_token,
      expiresAt: Date.now() + Math.max(60, data.expires_in ?? 3600) * 1000,
    };
    return cachedOAuthToken.token;
  } catch {
    return null;
  }
}

export function buildOpenverseAudioSearchUrl(
  params: OpenverseSearchParams
): string {
  const url = new URL(`${OPENVERSE_API_BASE}/audio/`);
  const q = params.q?.trim();
  if (q) url.searchParams.set("q", q);

  const category = params.category?.trim().toLowerCase();
  if (category && OPENVERSE_VALID_CATEGORIES.has(category)) {
    url.searchParams.set("category", category);
  }

  const source = params.source?.trim().toLowerCase();
  if (source && source !== "all" && OPENVERSE_VALID_SOURCES.has(source)) {
    url.searchParams.set("source", source);
  }

  const length = params.length?.trim().toLowerCase();
  if (length && OPENVERSE_VALID_LENGTHS.has(length)) {
    url.searchParams.set("length", length);
  }

  const licenseType = params.licenseType?.trim().toLowerCase();
  if (licenseType && OPENVERSE_VALID_LICENSE_TYPES.has(licenseType)) {
    url.searchParams.set("license_type", licenseType);
  }

  const license = params.license?.trim().toLowerCase();
  if (license && license !== "all") {
    url.searchParams.set("license", license);
  }

  const extension = params.extension?.trim().toLowerCase();
  if (extension && OPENVERSE_VALID_EXTENSIONS.has(extension)) {
    url.searchParams.set("extension", extension);
  }

  const page = Math.max(1, Math.min(20, Math.floor(params.page ?? 1)));
  const pageSize = Math.max(
    1,
    Math.min(20, Math.floor(params.pageSize ?? 20))
  );
  url.searchParams.set("page", String(page));
  url.searchParams.set("page_size", String(pageSize));
  url.searchParams.set("mature", params.mature ? "true" : "false");

  return url.toString();
}

export function normalizeOpenverseAudioItem(
  raw: Record<string, any>
): OpenverseAudioItem | null {
  const id = typeof raw?.id === "string" ? raw.id.trim() : "";
  const url = typeof raw?.url === "string" ? raw.url.trim() : "";
  if (!id || !url) return null;

  const durationMs =
    typeof raw.duration === "number" && Number.isFinite(raw.duration)
      ? Math.max(0, raw.duration)
      : 0;
  const durationSeconds =
    durationMs > 0 ? Math.max(0.25, Math.round((durationMs / 1000) * 100) / 100) : 1.5;

  const rawTags = Array.isArray(raw.tags) ? raw.tags : [];
  const tags = rawTags
    .map((tag: any) => (typeof tag === "string" ? tag : tag?.name))
    .filter((tag: unknown): tag is string => typeof tag === "string" && tag.trim().length > 0)
    .slice(0, 12);

  return {
    id,
    title:
      (typeof raw.title === "string" && raw.title.trim()) || "Sound Effect",
    url,
    streamUrl: `/api/audio/openverse/stream?url=${encodeURIComponent(url)}`,
    waveformUrl: `/api/audio/openverse/waveform/${encodeURIComponent(id)}`,
    ...(typeof raw.waveform === "string" ? { upstreamWaveformUrl: raw.waveform } : {}),
    durationMs,
    durationSeconds,
    ...(typeof raw.filetype === "string" ? { filetype: raw.filetype } : {}),
    ...(typeof raw.filesize === "number" ? { filesize: raw.filesize } : {}),
    ...(typeof raw.bit_rate === "number" ? { bitRate: raw.bit_rate } : {}),
    ...(typeof raw.sample_rate === "number" ? { sampleRate: raw.sample_rate } : {}),
    ...(typeof raw.creator === "string" ? { creator: raw.creator } : {}),
    ...(typeof raw.creator_url === "string" ? { creatorUrl: raw.creator_url } : {}),
    ...(typeof raw.license === "string" ? { license: raw.license } : {}),
    ...(typeof raw.license_version === "string"
      ? { licenseVersion: raw.license_version }
      : {}),
    ...(typeof raw.license_url === "string" ? { licenseUrl: raw.license_url } : {}),
    ...(typeof raw.attribution === "string" ? { attribution: raw.attribution } : {}),
    ...(typeof raw.foreign_landing_url === "string"
      ? { foreignLandingUrl: raw.foreign_landing_url }
      : {}),
    ...(typeof raw.provider === "string" ? { provider: raw.provider } : {}),
    ...(typeof raw.source === "string" ? { source: raw.source } : {}),
    category: typeof raw.category === "string" ? raw.category : null,
    tags,
    ...(typeof raw.audio_set?.title === "string" && raw.audio_set.title.trim()
      ? { audioSetTitle: raw.audio_set.title.trim() }
      : {}),
    mature: Boolean(raw.mature),
  };
}

/**
 * Searches Openverse `/v1/audio/`.
 * Note: Freesound sound effects in Openverse carry `category: null`, so SFX searches
 * default to `source=freesound` rather than filtering by `category=sound_effect`, and
 * automatically retry across all sources if Freesound returns 0 hits.
 */
export async function searchOpenverseAudio(
  params: OpenverseSearchParams,
  fetchImpl: FetchLike = fetch
): Promise<OpenverseSearchResponse> {
  const effectiveSource =
    params.source === undefined && !params.category
      ? "freesound"
      : params.source;

  const queryParams: OpenverseSearchParams = {
    ...params,
    source: effectiveSource,
    q: params.q?.trim() || "sfx",
  };

  const requestUrl = buildOpenverseAudioSearchUrl(queryParams);
  const cached = getCachedValue(searchCache, requestUrl);
  if (cached) return cached;

  const token = await getOpenverseAccessToken(fetchImpl);
  const headers: Record<string, string> = {
    Accept: "application/json",
    "User-Agent": OPENVERSE_USER_AGENT,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  const response = await fetchImpl(requestUrl, { headers });
  if (!response.ok) {
    const bodyText = await response.text().catch(() => "");
    throw new Error(
      `Openverse API error (${response.status}): ${bodyText.slice(0, 200) || response.statusText}`
    );
  }

  const json = (await response.json()) as Record<string, any>;
  let rawResults = Array.isArray(json.results) ? json.results : [];

  // Fallback across all Openverse sources if default `source=freesound` yielded 0 items
  if (
    rawResults.length === 0 &&
    params.source === undefined &&
    effectiveSource === "freesound"
  ) {
    const broadUrl = buildOpenverseAudioSearchUrl({
      ...queryParams,
      source: "all",
    });
    const broadCached = getCachedValue(searchCache, broadUrl);
    if (broadCached) return broadCached;

    const broadRes = await fetchImpl(broadUrl, { headers });
    if (broadRes.ok) {
      const broadJson = (await broadRes.json()) as Record<string, any>;
      rawResults = Array.isArray(broadJson.results) ? broadJson.results : [];
      const payload: OpenverseSearchResponse = {
        resultCount: Number(broadJson.result_count ?? rawResults.length),
        pageCount: Number(broadJson.page_count ?? 1),
        pageSize: Number(broadJson.page_size ?? queryParams.pageSize ?? 20),
        page: Number(broadJson.page ?? queryParams.page ?? 1),
        results: rawResults
          .map(normalizeOpenverseAudioItem)
          .filter((item): item is OpenverseAudioItem => item !== null),
        sourceFilter: "all",
      };
      setBoundedCache(searchCache, requestUrl, payload);
      return payload;
    }
  }

  const payload: OpenverseSearchResponse = {
    resultCount: Number(json.result_count ?? rawResults.length),
    pageCount: Number(json.page_count ?? 1),
    pageSize: Number(json.page_size ?? queryParams.pageSize ?? 20),
    page: Number(json.page ?? queryParams.page ?? 1),
    results: rawResults
      .map(normalizeOpenverseAudioItem)
      .filter((item): item is OpenverseAudioItem => item !== null),
    ...(effectiveSource ? { sourceFilter: effectiveSource } : {}),
  };

  setBoundedCache(searchCache, requestUrl, payload);
  return payload;
}

export async function fetchOpenverseWaveform(
  audioId: string,
  fetchImpl: FetchLike = fetch
): Promise<{ len: number; points: number[] }> {
  const safeId = audioId.trim();
  if (!/^[a-zA-Z0-9-]+$/.test(safeId)) {
    throw new Error("Invalid Openverse audio id.");
  }

  const cached = getCachedValue(waveformCache, safeId);
  if (cached) return cached;

  const token = await getOpenverseAccessToken(fetchImpl);
  const res = await fetchImpl(`${OPENVERSE_API_BASE}/audio/${safeId}/waveform/`, {
    headers: {
      Accept: "application/json",
      "User-Agent": OPENVERSE_USER_AGENT,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  if (!res.ok) {
    throw new Error(`Openverse waveform fetch failed (${res.status}).`);
  }

  const data = (await res.json()) as { len?: number; points?: unknown };
  const points = Array.isArray(data.points)
    ? data.points.filter((n): n is number => typeof n === "number" && Number.isFinite(n))
    : [];
  const payload = { len: Number(data.len ?? points.length), points };
  setBoundedCache(waveformCache, safeId, payload);
  return payload;
}

const PRIVATE_HOSTNAME_PATTERN =
  /^(localhost|.*\.localhost|127\..*|10\..*|192\.168\..*|169\.254\..*|0\.0\.0\.0|\[::1\]|::1|172\.(1[6-9]|2\d|3[0-1])\..*)$/i;

export function isAllowedAudioStreamUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return null;
    if (PRIVATE_HOSTNAME_PATTERN.test(parsed.hostname)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export const openverseRoutes = new Hono();

openverseRoutes.get("/audio/openverse/search", async (c) => {
  try {
    const pageRaw = Number(c.req.query("page") ?? "1");
    const pageSizeRaw = Number(c.req.query("pageSize") ?? c.req.query("page_size") ?? "20");
    const result = await searchOpenverseAudio({
      q: c.req.query("q"),
      category: c.req.query("category"),
      source: c.req.query("source"),
      length: c.req.query("length"),
      licenseType: c.req.query("licenseType") ?? c.req.query("license_type"),
      license: c.req.query("license"),
      extension: c.req.query("extension"),
      page: Number.isFinite(pageRaw) ? pageRaw : 1,
      pageSize: Number.isFinite(pageSizeRaw) ? pageSizeRaw : 20,
      mature: c.req.query("mature") === "true",
    });

    return c.json({ success: true, ...result });
  } catch (err: any) {
    const message = err?.message || String(err);
    const status = message.includes("(429)") ? 429 : 502;
    return c.json({ success: false, error: message }, status);
  }
});

openverseRoutes.get("/audio/openverse/waveform/:id", async (c) => {
  try {
    const data = await fetchOpenverseWaveform(c.req.param("id"));
    return c.json({ success: true, ...data });
  } catch (err: any) {
    const message = err?.message || String(err);
    return c.json({ success: false, error: message }, message.includes("Invalid") ? 400 : 502);
  }
});

openverseRoutes.get("/audio/openverse/stream", async (c) => {
  const rawUrl = c.req.query("url") || "";
  const targetUrl = isAllowedAudioStreamUrl(rawUrl);
  if (!targetUrl) {
    return c.json({ success: false, error: "Invalid or disallowed audio URL." }, 400);
  }

  try {
    const reqHeaders: Record<string, string> = {
      "User-Agent": OPENVERSE_USER_AGENT,
    };
    const range = c.req.header("range");
    if (range) reqHeaders["Range"] = range;

    const upstream = await fetch(targetUrl.toString(), { headers: reqHeaders });
    if (!upstream.ok && upstream.status !== 206) {
      return c.json(
        { success: false, error: `Upstream audio fetch failed (${upstream.status}).` },
        502
      );
    }

    const contentType = upstream.headers.get("content-type") || "audio/mpeg";
    if (
      !contentType.startsWith("audio/") &&
      contentType !== "application/ogg" &&
      contentType !== "video/ogg" &&
      contentType !== "application/octet-stream"
    ) {
      return c.json({ success: false, error: "Target URL did not return audio content." }, 415);
    }

    const headers = new Headers();
    headers.set("Content-Type", contentType);
    headers.set("Cache-Control", "public, max-age=86400");
    for (const key of ["accept-ranges", "content-length", "content-range"]) {
      const val = upstream.headers.get(key);
      if (val) headers.set(key, val);
    }

    return new Response(upstream.body, {
      status: upstream.status,
      headers,
    });
  } catch (err: any) {
    return c.json(
      { success: false, error: err?.message || "Failed to stream Openverse audio." },
      502
    );
  }
});
