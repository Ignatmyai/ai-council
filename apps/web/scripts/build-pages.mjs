#!/usr/bin/env node
// pages-demo: static demo for GitHub Pages -> apps/web/out (run from apps/web: npm run build:pages).
// Taken from the old public repo (scripts/build-pages.mjs, MIT, same owner) and extended:
// - a static export can have no API routes and no Proxy, so app/api and proxy.ts are moved aside for
//   the build and ALWAYS moved back (finally), even when the build fails;
// - the export build writes its own .next; the normal build (`npm run build`) is moved aside too and
//   restored, so `next start` / `E2E_SKIP_BUILD=1 npm run e2e` keep working after build:pages;
// - a run that was killed half-way (no finally) is repaired at the start of the next run.
// Env: COUNCIL_BASE_PATH (default /ai-council; the workflow passes /<repository name>).
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const at = (relative) => path.join(webDir, relative);

// [original, parked]. Parked names are invisible to Next: "_" folders are private, ".parked" is not a source file.
const PARKED = [
  ["app/api", "app/_api_parked"],
  ["proxy.ts", "proxy.ts.parked"],
  [".next", ".next-owner-build"],
];

function restore() {
  for (const [original, parked] of PARKED) {
    if (!existsSync(at(parked))) continue;
    if (original === ".next") rmSync(at(original), { recursive: true, force: true });
    if (existsSync(at(original))) {
      throw new Error(`build-pages: both ${original} and ${parked} exist; move ${parked} back by hand.`);
    }
    renameSync(at(parked), at(original));
  }
}

// Next 16.4 on Windows: the export names prefetch files with path.relative (backslashes) and then
// replaces only "/" by ".", so out/history/__next.history.__PAGE__.txt lands as
// out/history/__next.history/__PAGE__.txt and the client router gets 404. On Linux (GitHub Actions)
// the names are right and this finds nothing. Flattens every "__next.*" folder into dotted file names.
function flattenSegmentFolders(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const full = path.join(dir, entry.name);
    if (!entry.name.startsWith("__next.")) {
      flattenSegmentFolders(full);
      continue;
    }
    const move = (folder, prefix) => {
      for (const item of readdirSync(folder, { withFileTypes: true })) {
        const source = path.join(folder, item.name);
        if (item.isDirectory()) move(source, `${prefix}.${item.name}`);
        else renameSync(source, path.join(dir, `${prefix}.${item.name}`));
      }
    };
    move(full, entry.name);
    rmSync(full, { recursive: true, force: true });
  }
}

// A previous run was killed before its finally: put everything back first.
restore();

const basePath = process.env.COUNCIL_BASE_PATH ?? "/ai-council";
if (basePath && (!basePath.startsWith("/") || basePath.endsWith("/"))) {
  console.error(`build-pages: COUNCIL_BASE_PATH must start with "/" and not end with "/" (got "${basePath}").`);
  process.exit(1);
}

let status = 1;
try {
  for (const [original, parked] of PARKED) {
    if (existsSync(at(original))) renameSync(at(original), at(parked));
  }
  rmSync(at("out"), { recursive: true, force: true });

  const result = spawnSync(process.execPath, [at("node_modules/next/dist/bin/next"), "build"], {
    cwd: webDir,
    stdio: "inherit",
    env: {
      ...process.env,
      COUNCIL_STATIC: "1",
      COUNCIL_BASE_PATH: basePath,
      NEXT_PUBLIC_COUNCIL_DEMO: "1",
      // "Как это работает" describes the public mode (visitor's own key), as the banner says.
      COUNCIL_MODE: "byok",
    },
  });
  status = result.status ?? 1;
  if (status === 0) {
    flattenSegmentFolders(at("out"));
    // GitHub Pages: serve folders that start with "_" (_next/...) as they are.
    writeFileSync(at("out/.nojekyll"), "");
    console.log(`build-pages: static demo in ${at("out")} (base path "${basePath}").`);
  }
} finally {
  restore();
}

process.exit(status);
