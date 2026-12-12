import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./worker.ts" with { type: "cf-worker" };

export default defineConfig({
  accountId: "fb74ac743b44f2b6b448abd8ca76a3f9",
  worker: {
    name: "bavk",
    entrypoint,
    compatibilityDate: "2026-12-07",
    workersDev: true,
    observability: {
      enabled: true,
      headSamplingRate: 1,
      logs: {
        enabled: true,
        headSamplingRate: 1,
      },
      traces: {
        enabled: true,
        headSamplingRate: 1,
      },
    },
    env: {
      NODE_ENV: bindings.text("production"),
      BAVK_ENV: bindings.text("production"),
      MEDIA_EDIT_MODE: bindings.text("e2b"),
      E2B_TEMPLATE: bindings.text("simplecut-media"),
      E2B_EFFECTS_TEMPLATE: bindings.text("simplecut-media"),
      E2B_HTML_TEMPLATE: bindings.text("simplecut-media"),
      E2B_TIMEOUT_MS: bindings.text("3600000"),
      E2B_MAX_SESSION_MS: bindings.text("86400000"),
      E2B_REQUEST_TIMEOUT_MS: bindings.text("900000"),
      E2B_CPU_COUNT: bindings.text("4"),
      E2B_MEMORY_MB: bindings.text("4096"),
      FRONTEND_URL: bindings.text("https://simplecut-eqxs.vercel.app"),
      FRONTEND_URL_PROD: bindings.text("https://simplecut-eqxs.vercel.app"),
      CORS_ORIGINS: bindings.text("https://simplecut-eqxs.vercel.app"),
      BUNNY_STORAGE_REGION: bindings.text("de"),
      BUNNY_ORIGINAL_RETENTION_DAYS: bindings.text("30"),
    },
  },
});
