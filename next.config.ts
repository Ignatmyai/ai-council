import type { NextConfig } from "next";

// `npm run build:pages` produces a fully static site (GitHub Pages / any CDN).
// The council then runs in the visitor's browser with their own OpenRouter key.
const isPages = process.env.COUNCIL_STATIC === "1";
const basePath = process.env.COUNCIL_BASE_PATH ?? "";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  ...(isPages ? { output: "export", basePath, images: { unoptimized: true }, trailingSlash: true } : {}),
};

export default nextConfig;
