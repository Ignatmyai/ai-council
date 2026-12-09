// Test sandbox for engine unit tests (engine-tests).
//
// The engine modules compute their data paths ONCE, at import time, from
// process.cwd() (".data/council-budget", ".data/council-executions", ...).
// So a test must:
//   1. create a temporary folder (os.tmpdir + mkdtemp),
//   2. make process.cwd() return it (vi.spyOn),
//   3. reset the module registry and import the engine modules dynamically
//      AFTER that, so their path constants point into the temporary folder.
// cleanup() restores cwd and env, deletes the folder and fails loudly if
// apps/web/.data appeared during the test (the engine must never write there
// from unit tests).

import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { vi } from "vitest";

export const WEB_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
);

export const REAL_DATA_DIR = path.join(WEB_ROOT, ".data");

const ENV_PREFIXES = ["OPENROUTER_", "COUNCIL_", "BRIEF_COUNCIL_"];

export type Sandbox = {
  dir: string;
  dataDir: string;
  cleanup: () => Promise<void>;
};

export async function createSandbox(
  extraEnv: Record<string, string> = {},
): Promise<Sandbox> {
  const realDataExisted = existsSync(REAL_DATA_DIR);
  const dir = await mkdtemp(path.join(os.tmpdir(), "council-engine-test-"));

  const savedEnv: Record<string, string | undefined> = {};

  for (const key of Object.keys(process.env)) {
    if (ENV_PREFIXES.some((prefix) => key.startsWith(prefix))) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
  }

  const testEnv: Record<string, string> = {
    // Never a real key. fetch is mocked in every test anyway.
    OPENROUTER_API_KEY: "stub-key",
    OPENROUTER_BASE_URL: "http://stub-openrouter.invalid/api/v1",
    ...extraEnv,
  };

  for (const [key, value] of Object.entries(testEnv)) {
    if (!(key in savedEnv)) {
      savedEnv[key] = process.env[key];
    }

    process.env[key] = value;
  }

  const cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(dir);

  vi.resetModules();

  return {
    dir,
    dataDir: path.join(dir, ".data"),

    async cleanup() {
      // Let fire-and-forget writes (brief progress) settle inside the sandbox.
      await new Promise((resolve) => setTimeout(resolve, 100));

      cwdSpy.mockRestore();

      for (const [key, value] of Object.entries(savedEnv)) {
        if (value === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = value;
        }
      }

      await rm(dir, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 100,
      });

      if (!realDataExisted && existsSync(REAL_DATA_DIR)) {
        throw new Error(
          `Engine unit test wrote into ${REAL_DATA_DIR}; it must only use the temporary sandbox.`,
        );
      }
    },
  };
}
