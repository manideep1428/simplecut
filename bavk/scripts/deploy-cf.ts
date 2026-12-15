/**
 * Builds the `bavk` Worker, packages gitignored `.env` + `client_secrets.json` secrets
 * into an ephemeral `--secrets-file` without logging any credential values, deploys via `cf deploy`,
 * and cleans up the temporary secrets file immediately afterwards.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");

const NON_SECRET_VAR_KEYS = new Set([
  "NODE_ENV",
  "BAVK_ENV",
  "MEDIA_EDIT_MODE",
  "E2B_TEMPLATE",
  "E2B_EFFECTS_TEMPLATE",
  "E2B_HTML_TEMPLATE",
  "E2B_KEEP_IDLE",
  "E2B_TIMEOUT_MS",
  "E2B_MAX_SESSION_MS",
  "E2B_REQUEST_TIMEOUT_MS",
  "E2B_CPU_COUNT",
  "E2B_MEMORY_MB",
  "FRONTEND_URL",
  "FRONTEND_URL_PROD",
  "CORS_ORIGINS",
  "BUNNY_STORAGE_REGION",
  "BUNNY_ORIGINAL_RETENTION_DAYS",
  "PORT",
  "HOST",
]);

function parseDotEnv(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    const val = line
      .slice(eqIdx + 1)
      .split("#")[0]!
      .trim()
      .replace(/^["']|["']$/g, "");
    if (key && val) result[key] = val;
  }
  return result;
}

async function main() {
  const secrets: Record<string, string> = {};
  const envPath = join(root, ".env");
  if (existsSync(envPath)) {
    const parsed = parseDotEnv(readFileSync(envPath, "utf8"));
    for (const [k, v] of Object.entries(parsed)) {
      if (NON_SECRET_VAR_KEYS.has(k) || !v) continue;
      if (k.endsWith("_LOCAL")) continue;
      if (/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?/i.test(v)) continue;
      secrets[k] = v;
    }
  }

  const clientSecretsPath = join(root, "client_secrets.json");
  if (existsSync(clientSecretsPath)) {
    const rawJson = readFileSync(clientSecretsPath, "utf8").trim();
    if (rawJson.startsWith("{")) {
      secrets.GOOGLE_SERVICE_ACCOUNT_JSON = rawJson;
      delete secrets.GOOGLE_APPLICATION_CREDENTIALS;
    }
  }

  const tempSecretsPath = join(tmpdir(), `bavk-cf-secrets-${Date.now()}.json`);
  writeFileSync(tempSecretsPath, JSON.stringify(secrets), { mode: 0o600 });

  try {
    console.log(`[cf:deploy] Deploying bavk Worker with ${Object.keys(secrets).length} secret bindings...`);
    const cmd = process.platform === "win32" ? ["cmd", "/c", "npx", "--no-install", "cf", "deploy", "--secrets-file", tempSecretsPath] : ["npx", "--no-install", "cf", "deploy", "--secrets-file", tempSecretsPath];
    const proc = Bun.spawn(cmd, {
      cwd: root,
      stdout: "inherit",
      stderr: "inherit",
      stdin: "inherit",
    });
    const code = await proc.exited;
    if (code !== 0) {
      process.exitCode = code;
    }
  } finally {
    rmSync(tempSecretsPath, { force: true });
  }
}

void main();
