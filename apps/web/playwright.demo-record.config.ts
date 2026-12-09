import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { defineConfig, devices } from "@playwright/test";

// pages-demo: records the demo example (lib/demo/recorded-example.json) from the normal app on
// the local OpenRouter stub. Run from apps/web: `npm run demo:record` (needs a fresh `npm run build`
// unless DEMO_RECORD_BUILD=1). Not part of `npm run e2e` (other testDir).
// Ports: E2E_APP_PORT / E2E_STUB_PORT (defaults 3100 / 4100), the same pair as the main e2e run.
const APP_PORT = Number(process.env.E2E_APP_PORT || 3100);
const STUB_PORT = Number(process.env.E2E_STUB_PORT || 4100);
process.env.E2E_APP_PORT = String(APP_PORT);
process.env.E2E_STUB_PORT = String(STUB_PORT);
const STUB_API = `http://127.0.0.1:${STUB_PORT}/api/v1`;

const webDir = __dirname;
// Fresh app data for the recording, never apps/web/.data.
const runDir = path.join(webDir, ".e2e-run", "demo-record");
if (!process.env.TEST_WORKER_INDEX) {
  fs.rmSync(path.join(runDir, ".data"), { recursive: true, force: true });
  fs.mkdirSync(runDir, { recursive: true });
}
const nextBin = path.join("..", "..", "node_modules", "next", "dist", "bin", "next");
const buildStep = process.env.DEMO_RECORD_BUILD ? "npm --prefix ../.. run build && " : "";
const redirectPreload = pathToFileURL(
  path.join(webDir, "tests", "stub-openrouter", "redirect-openrouter.mjs"),
).href;

export default defineConfig({
  testDir: "./tests/demo",
  timeout: 180_000,
  expect: { timeout: 15_000 },
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: { ...devices["Desktop Chrome"], baseURL: `http://127.0.0.1:${APP_PORT}` },
  webServer: [
    {
      command: "node tests/stub-openrouter/server.mjs",
      url: `http://127.0.0.1:${STUB_PORT}/__stub/health`,
      env: { STUB_PORT: String(STUB_PORT), STUB_MODE: "ok" },
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      command: `${buildStep}node ${nextBin} start ../.. -p ${APP_PORT} -H 127.0.0.1`,
      cwd: runDir,
      url: `http://127.0.0.1:${APP_PORT}/`,
      env: {
        OPENROUTER_API_KEY: "stub-key",
        OPENROUTER_BASE_URL: STUB_API,
        STUB_OPENROUTER_REDIRECT: STUB_API,
        NODE_OPTIONS: `--import=${redirectPreload}`,
      },
      reuseExistingServer: false,
      timeout: 300_000,
    },
  ],
});
