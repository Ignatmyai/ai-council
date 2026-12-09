import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { defineConfig, devices } from "@playwright/test";

// Ports: E2E_APP_PORT / E2E_STUB_PORT, defaults 3100 / 4100 (see docs/TESTING.md).
const APP_PORT = Number(process.env.E2E_APP_PORT || 3100);
const STUB_PORT = Number(process.env.E2E_STUB_PORT || 4100);
// Workers read these to reach the stub control API.
process.env.E2E_APP_PORT = String(APP_PORT);
process.env.E2E_STUB_PORT = String(STUB_PORT);
const STUB_API = `http://127.0.0.1:${STUB_PORT}/api/v1`;
// byok: a second Next server (same build) in COUNCIL_MODE=byok for tests/e2e/byok*.spec.ts.
// Port E2E_BYOK_APP_PORT (default APP_PORT + 2; APP_PORT + 1 is the budget spec's own server).
const BYOK_PORT = Number(process.env.E2E_BYOK_APP_PORT || APP_PORT + 2);
process.env.E2E_BYOK_APP_PORT = String(BYOK_PORT);

const webDir = __dirname;
// Next is started with this folder as its working directory, so the app's JSON data
// (process.cwd()/.data) lands in apps/web/.e2e-run/.data instead of apps/web/.data.
const e2eRunDir = path.join(webDir, ".e2e-run");
// byok server: working directory .e2e-run/byok (data in .e2e-run/byok/.data), stdout+stderr in
// .e2e-run/byok/server.log — the byok spec scans both for the visitor's key.
const byokRunDir = path.join(e2eRunDir, "byok");
const redirectPreload = pathToFileURL(
  path.join(webDir, "tests", "stub-openrouter", "redirect-openrouter.mjs"),
).href;

// Fresh data for every run. Only in the main Playwright process (workers re-read this file).
if (!process.env.TEST_WORKER_INDEX) {
  fs.rmSync(path.join(e2eRunDir, ".data"), { recursive: true, force: true });
  fs.mkdirSync(e2eRunDir, { recursive: true });
  fs.rmSync(path.join(byokRunDir, ".data"), { recursive: true, force: true });
  fs.rmSync(path.join(byokRunDir, "server.log"), { force: true });
  fs.mkdirSync(byokRunDir, { recursive: true });
}

const nextBin = path.join("..", "node_modules", "next", "dist", "bin", "next");
const buildStep = process.env.E2E_SKIP_BUILD ? "" : "npm --prefix .. run build && ";

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: `http://127.0.0.1:${APP_PORT}`,
    trace: "retain-on-failure",
  },
  projects: [
    // Owner mode (default): every spec except the byok ones (the file name, not the folder: the
    // worktree itself may be called byok).
    { name: "chromium", use: { ...devices["Desktop Chrome"] }, testIgnore: /(^|[\\/])byok[^\\/]*\.spec\.ts$/ },
    // byok mode (byok): only tests/e2e/byok*.spec.ts, against the byok server.
    {
      name: "byok",
      use: { ...devices["Desktop Chrome"], baseURL: `http://127.0.0.1:${BYOK_PORT}` },
      testMatch: /(^|[\\/])byok[^\\/]*\.spec\.ts$/,
    },
  ],
  webServer: [
    {
      command: "node tests/stub-openrouter/server.mjs",
      url: `http://127.0.0.1:${STUB_PORT}/__stub/health`,
      env: { STUB_PORT: String(STUB_PORT), STUB_MODE: "ok" },
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      // Production build + start: same code path as the live service, no dev overlay / on-demand compile.
      command: `${buildStep}node ${nextBin} start .. -p ${APP_PORT} -H 127.0.0.1`,
      cwd: e2eRunDir,
      url: `http://127.0.0.1:${APP_PORT}/`,
      env: {
        OPENROUTER_API_KEY: "stub-key",
        OPENROUTER_BASE_URL: STUB_API,
        // Hard-coded https://openrouter.ai/api/v1 calls in lib/ are redirected to the stub too.
        STUB_OPENROUTER_REDIRECT: STUB_API,
        NODE_OPTIONS: `--import=${redirectPreload}`,
      },
      reuseExistingServer: false,
      timeout: 300_000,
      stdout: "pipe",
      stderr: "pipe",
    },
    {
      // byok: started after the server above (Playwright starts webServers one by one), so the
      // build is ready. The owner's key is a sentinel: it must never reach the stub in byok mode.
      command: `node ${path.join("..", nextBin)} start ${path.join("..", "..")} -p ${BYOK_PORT} -H 127.0.0.1 > server.log 2>&1`,
      cwd: byokRunDir,
      url: `http://127.0.0.1:${BYOK_PORT}/api/config`,
      env: {
        COUNCIL_MODE: "byok",
        OPENROUTER_API_KEY: "sk-or-v1-OWNERSENTINEL0000000000000000",
        OPENROUTER_BASE_URL: STUB_API,
        STUB_OPENROUTER_REDIRECT: STUB_API,
        NODE_OPTIONS: `--import=${redirectPreload}`,
      },
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
