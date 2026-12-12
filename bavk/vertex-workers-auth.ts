/**
 * Zero-dependency WebCrypto GCP Service Account OAuth2 & Vertex AI client helper
 * for Cloudflare Workers (`workerd`), where `@google/genai`'s browser bundle
 * rejects `{ project, location }` and `google-auth-library` Node auth.
 */
import { GoogleGenAI } from "@google/genai";

interface ServiceAccountJson {
  client_email: string;
  private_key: string;
  project_id?: string;
  token_uri?: string;
}

const tokenCache = new Map<string, { token: string; expiresAt: number }>();

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlEncodeJson(value: unknown): string {
  return base64UrlEncodeBytes(new TextEncoder().encode(JSON.stringify(value)));
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const clean = pem
    .replace(/-----BEGIN (?:RSA )?PRIVATE KEY-----/g, "")
    .replace(/-----END (?:RSA )?PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export async function mintGcpAccessToken(
  secrets: ServiceAccountJson,
  scope = "https://www.googleapis.com/auth/cloud-platform"
): Promise<string> {
  const cacheKey = `${secrets.client_email}|${scope}`;
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + 60_000) {
    return cached.token;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const tokenUri = secrets.token_uri || "https://oauth2.googleapis.com/token";
  const unsignedJwt = `${base64UrlEncodeJson({
    alg: "RS256",
    typ: "JWT",
  })}.${base64UrlEncodeJson({
    iss: secrets.client_email,
    scope,
    aud: tokenUri,
    iat: nowSec,
    exp: nowSec + 3600,
  })}`;

  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(secrets.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    cryptoKey,
    new TextEncoder().encode(unsignedJwt)
  );
  const assertion = `${unsignedJwt}.${base64UrlEncodeBytes(new Uint8Array(sig))}`;

  const res = await fetch(tokenUri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  const payload = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error_description?: string;
    error?: string;
  };
  if (!res.ok || !payload.access_token) {
    throw new Error(
      payload.error_description ||
        payload.error ||
        `Google OAuth token exchange failed (${res.status})`
    );
  }

  const expiresInMs = Math.max(60, Number(payload.expires_in) || 3600) * 1000;
  tokenCache.set(cacheKey, {
    token: payload.access_token,
    expiresAt: Date.now() + expiresInMs,
  });
  return payload.access_token;
}

export function buildVertexOAuthGenAiClientForWorkers({
  secrets,
  projectId,
  location,
}: {
  secrets: ServiceAccountJson;
  projectId: string;
  location: string;
}): GoogleGenAI {
  const baseUrl =
    location === "global"
      ? "https://aiplatform.googleapis.com"
      : `https://${location}-aiplatform.googleapis.com`;
  const apiVersion = `v1beta1/projects/${encodeURIComponent(projectId)}/locations/${encodeURIComponent(location)}`;

  const client = new GoogleGenAI({
    vertexai: true,
    apiKey: "worker-oauth-bearer",
    apiVersion,
    httpOptions: {
      baseUrl,
      apiVersion,
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        const token = await mintGcpAccessToken(secrets);
        const headers = new Headers(
          init?.headers ?? (input instanceof Request ? input.headers : undefined)
        );
        headers.delete("x-goog-api-key");
        headers.set("Authorization", `Bearer ${token}`);
        return fetch(input, { ...init, headers });
      },
    },
  });

  // Preserve `vertexai` indicator for logging/inspection helpers without triggering browser constructor checks
  return client;
}
