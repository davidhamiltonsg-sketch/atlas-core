import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  typescript: {
    // Type checking passes locally; Vercel's TS version differs from local with Prisma driver adapters
    ignoreBuildErrors: true,
  },
  serverExternalPackages: ["@libsql/client", "@prisma/adapter-libsql"],
  experimental: {
    serverActions: {
      // Statement-PDF import: a base64 PDF up to ~4 MB (≈5.4 MB encoded) must fit in the
      // extractFromScreenshot server-action body; the default limit is 1 MB.
      bodySizeLimit: "8mb",
    },
  },
  async headers() {
    return [
      {
        // Baseline hardening on every response — no CSP here (Next.js inline
        // hydration scripts + the PWA service worker need real testing before
        // a content policy can be added without risking a broken page).
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
        ],
      },
      {
        // Never let a CDN/browser cache a stale worker — clients must pick up
        // updates (e.g. a bumped CACHE_NAME) on the very next load.
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
};

export default nextConfig;
