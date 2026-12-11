import type { NextConfig } from "next"

// Written to .env.local by `convex dev` (local backend on this machine).
const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL ?? "http://127.0.0.1:3210"

// Hostnames you open the dev server with besides localhost, comma separated,
// e.g. your server's DNS name. Without this, Next blocks its dev scripts on
// that hostname and the page never becomes interactive.
const allowedDevOrigins = (process.env.ALLOWED_DEV_ORIGINS ?? "")
  .split(",")
  .map((host) => host.trim())
  .filter(Boolean)

const nextConfig: NextConfig = {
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
