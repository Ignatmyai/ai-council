#!/usr/bin/env node
// Static build for GitHub Pages: API routes are server-only, so they are moved
// aside for the export and restored afterwards (even if the build fails).
import { execSync } from "node:child_process";
import { existsSync, renameSync } from "node:fs";

const api = "app/api";
const parked = "app/_api_parked";
if (existsSync(api)) renameSync(api, parked);
try {
  execSync("next build", {
    stdio: "inherit",
    env: { ...process.env, COUNCIL_STATIC: "1", COUNCIL_BASE_PATH: process.env.COUNCIL_BASE_PATH ?? "/ai-council" },
  });
} finally {
  if (existsSync(parked)) renameSync(parked, api);
}
