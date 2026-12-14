import type { NextConfig } from "next"
import { getBavkBackendUrl } from "./src/lib/env-config"

// Written to .env.local by `convex dev` (local backend on this machine),
// with optional `_PROD` / `_LOCAL` overrides for production vs local environments.
const isProdEnv =
  process.env.SIMPLECUT_ENV === "production" ||
  process.env.APP_ENV === "production" ||
  (process.env.NODE_ENV === "production" &&
    process.env.SIMPLECUT_ENV !== "local" &&
    process.env.APP_ENV !== "local")

const convexUrl = isProdEnv
  ? (
      process.env.NEXT_PUBLIC_CONVEX_URL_PROD?.trim() ||
      process.env.NEXT_PUBLIC_CONVEX_URL?.trim() ||
      "http://127.0.0.1:3210"
    ).replace(/\/+$/, "")
  : (
      process.env.NEXT_PUBLIC_CONVEX_URL_LOCAL?.trim() ||
      process.env.NEXT_PUBLIC_CONVEX_URL?.trim() ||
      "http://127.0.0.1:3210"
    ).replace(/\/+$/, "")

// Hostnames you open the dev server with besides localhost, comma separated,
// e.g. your server's DNS name. Without this, Next blocks its dev scripts on
// that hostname and the page never becomes interactive.
const allowedDevOrigins = (process.env.ALLOWED_DEV_ORIGINS ?? "")
  .split(",")
  .map((host) => host.trim())
  .filter(Boolean)

// Only the public origin is compiled into browser code. Existing deployments
// can keep using HONO_BACKEND_URL[_PROD] during the transition.
const bavkOrigin = new URL(getBavkBackendUrl())

const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_BAVK_URL: bavkOrigin.origin },
  // Turbopack's dynamic WASM path traces all of node_modules for each
  // server page. Keep the runtime and editor WASM, but omit build tools
  // and browser-only packages from the server deployment traces.
  outputFileTracingExcludes: {
    "/*": [
      "node_modules/{onnxruntime-*,@huggingface,@napi-rs,mediabunny}/**/*",
      "node_modules/{@next/swc-*,@esbuild,lightningcss-*,@tailwindcss}/**/*",
      "node_modules/{typescript,@ts-morph,bun-types,prettier*,eslint*,@typescript-eslint}/**/*",
      "node_modules/{@hugeicons,@phosphor-icons,lucide-react,@base-ui,recharts}/**/*",
      "node_modules/next/dist/{docs,bundle-analyzer}/**/*",
      "node_modules/{@babel,axe-core,es-abstract,@modelcontextprotocol,date-fns,framer-motion}/**/*",
    ],
  },
  compiler: {
    removeConsole: process.env.NODE_ENV === "production",
  },
  reactStrictMode: true,
  productionBrowserSourceMaps: true,
  allowedDevOrigins,
  images: {
    // Platform logos in the preview's safe-area guides (TikTok, YouTube, ...).
    remotePatterns: [{ protocol: "https", hostname: "cdn.brandfetch.io" }],
  },
  async rewrites() {
    // The browser talks to Convex through this app's own origin, so the
    // backend can stay on 127.0.0.1. Only the client API is forwarded.
    return [
      {
        source: "/convex/api/:path*",
        destination: `${convexUrl}/api/:path*`,
      },
    ]
  },
  async redirects() {
    return [
      { source: "/gemini", destination: "/", permanent: false },
    ]
  },
}

export default nextConfig
