import type { NextConfig } from "next";

// pages-demo: `npm run build:pages` (scripts/build-pages.mjs) sets COUNCIL_STATIC=1 and builds a
// fully static demo (GitHub Pages) into out/ under COUNCIL_BASE_PATH (e.g. /ai-council). Static export
// has no API routes, no Proxy and no response headers; without COUNCIL_STATIC nothing changes.
const isPages = process.env.COUNCIL_STATIC === "1";

const pagesConfig: NextConfig = {
  output: "export",
  basePath: process.env.COUNCIL_BASE_PATH ?? "",
  trailingSlash: true,
  images: { unoptimized: true },
  // Unit tests import the API routes, which are moved aside for the export: type-check the app only.
  typescript: { tsconfigPath: "tsconfig.pages.json" },
};

const nextConfig: NextConfig = {
  // abuse-guard: safe response headers for every page and API answer (no CSP on purpose).
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
        ],
      },
    ];
  },
};

export default isPages ? pagesConfig : nextConfig;
