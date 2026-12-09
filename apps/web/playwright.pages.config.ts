import { defineConfig, devices } from "@playwright/test";

// pages-demo: checks the static demo (apps/web/out) served like GitHub Pages under /ai-council/.
// First `npm run build:pages` (default base path /ai-council), then `npm run e2e:pages`.
// Not part of `npm run e2e` (other testDir, no Next server, no stub).
const PORT = Number(process.env.PAGES_PORT || 3478);
const BASE = process.env.PAGES_BASE_PATH || "/ai-council";
process.env.PAGES_PORT = String(PORT);
process.env.PAGES_BASE_PATH = BASE;

export default defineConfig({
  testDir: "./tests/pages",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: { ...devices["Desktop Chrome"], baseURL: `http://127.0.0.1:${PORT}`, trace: "retain-on-failure" },
  webServer: {
    command: "node scripts/serve-pages.mjs",
    url: `http://127.0.0.1:${PORT}/__pages/health`,
    env: { PAGES_PORT: String(PORT), PAGES_BASE_PATH: BASE },
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
