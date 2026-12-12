/**
 * Environment-aware configuration for `bavk` (Local dev vs Production main).
 *
 * Local runs automatically use local defaults (`http://localhost:3000`, local/dev env vars),
 * while Production (`NODE_ENV=production` or `BAVK_ENV=production`) selects `_PROD`/`_MAIN`
 * overrides first and cleanly scopes CORS and internal proxy trust.
 */

export type BavkEnvironment = "local" | "production";

export function getBavkEnvironment(): BavkEnvironment {
  const explicit = process.env.BAVK_ENV?.trim().toLowerCase();
  if (explicit === "local" || explicit === "development") return "local";
  if (explicit === "production" || explicit === "main") return "production";
  return process.env.NODE_ENV === "production" ? "production" : "local";
}

function pickEnvValue(keys: string[]): string | undefined {
  for (const key of keys) {
    const val = process.env[key]?.trim();
    if (val) return val;
  }
  return undefined;
}

function normalizeOrigin(raw: string): string | null {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return null;
  try {
    return new URL(trimmed).origin;
  } catch {
    return trimmed;
  }
}

export function getBavkFrontendUrl(): string | undefined {
  if (getBavkEnvironment() === "production") {
    const raw = pickEnvValue([
      "FRONTEND_URL_PROD",
      "FRONTEND_URL_MAIN",
      "SIMPLECUT_URL_PROD",
      "FRONTEND_URL",
      "SIMPLECUT_URL",
      "APP_URL",
    ]);
    return raw ? normalizeOrigin(raw) ?? undefined : undefined;
  }
  const raw = pickEnvValue([
    "FRONTEND_URL_LOCAL",
    "SIMPLECUT_URL_LOCAL",
    "FRONTEND_URL",
    "SIMPLECUT_URL",
    "APP_URL",
  ]);
  return (raw ? normalizeOrigin(raw) : null) ?? "http://localhost:3000";
}

export function getAllowedCorsOrigins(): string[] {
  const env = getBavkEnvironment();
  const candidates: string[] = [];

  if (env === "local") {
    candidates.push(
      "http://localhost:3000",
      "http://127.0.0.1:3000",
      "http://localhost:3001",
      "http://127.0.0.1:3001",
    );
  }

  const singleKeys =
    env === "production"
      ? [
          "FRONTEND_URL_PROD",
          "FRONTEND_URL_MAIN",
          "SIMPLECUT_URL_PROD",
          "FRONTEND_URL",
          "SIMPLECUT_URL",
          "APP_URL",
        ]
      : [
          "FRONTEND_URL_LOCAL",
          "SIMPLECUT_URL_LOCAL",
          "FRONTEND_URL",
          "SIMPLECUT_URL",
          "APP_URL",
        ];

  for (const key of singleKeys) {
    const val = process.env[key]?.trim();
    if (val) candidates.push(val);
  }

  const listKeys =
    env === "production"
      ? ["CORS_ORIGINS_PROD", "ALLOWED_ORIGINS_PROD", "CORS_ORIGINS", "ALLOWED_ORIGINS"]
      : ["CORS_ORIGINS_LOCAL", "CORS_ORIGINS", "ALLOWED_ORIGINS"];

  for (const key of listKeys) {
    const raw = process.env[key]?.trim();
    if (!raw) continue;
    for (const part of raw.split(",")) {
      if (part.trim()) candidates.push(part.trim());
    }
  }

  const unique = new Set<string>();
  for (const candidate of candidates) {
    const normalized = normalizeOrigin(candidate);
    if (normalized) unique.add(normalized);
  }
  return [...unique];
}

export function isCorsOriginAllowed(origin: string | undefined): string | null {
  if (!origin) return null;
  const normalized = normalizeOrigin(origin);
  if (!normalized) return null;
  const allowed = getAllowedCorsOrigins();
  if (allowed.includes(normalized)) return origin;
  if (getBavkEnvironment() === "local") {
    if (/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(normalized)) {
      return origin;
    }
  }
  return null;
}

export function getBavkInternalSecret(): string | undefined {
  if (getBavkEnvironment() === "production") {
    return pickEnvValue([
      "BAVK_INTERNAL_SECRET_PROD",
      "BAVK_INTERNAL_SECRET_MAIN",
      "BAVK_INTERNAL_SECRET",
    ]);
  }
  return pickEnvValue(["BAVK_INTERNAL_SECRET_LOCAL", "BAVK_INTERNAL_SECRET"]);
}

export function getEnvScopedConvexUrl(): string | null {
  if (getBavkEnvironment() === "production") {
    return (
      pickEnvValue([
        "CONVEX_URL_PROD",
        "CONVEX_URL_MAIN",
        "NEXT_PUBLIC_CONVEX_URL_PROD",
        "CONVEX_URL",
        "NEXT_PUBLIC_CONVEX_URL",
      ]) ?? null
    );
  }
  return (
    pickEnvValue([
      "CONVEX_URL_LOCAL",
      "NEXT_PUBLIC_CONVEX_URL_LOCAL",
      "CONVEX_URL",
      "NEXT_PUBLIC_CONVEX_URL",
    ]) ?? null
  );
}

export function getEnvScopedConvexSiteUrl(): string | null {
  if (getBavkEnvironment() === "production") {
    return (
      pickEnvValue([
        "CONVEX_SITE_URL_PROD",
        "CONVEX_SITE_URL_MAIN",
        "NEXT_PUBLIC_CONVEX_SITE_URL_PROD",
        "CONVEX_SITE_URL",
        "NEXT_PUBLIC_CONVEX_SITE_URL",
      ]) ?? null
    );
  }
  return (
    pickEnvValue([
      "CONVEX_SITE_URL_LOCAL",
      "NEXT_PUBLIC_CONVEX_SITE_URL_LOCAL",
      "CONVEX_SITE_URL",
      "NEXT_PUBLIC_CONVEX_SITE_URL",
    ]) ?? null
  );
}
