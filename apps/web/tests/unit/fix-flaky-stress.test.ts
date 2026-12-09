// fix-flaky: stress for the brief progress file on Windows.
//
// Defect: "Brief progress write failed" (rename EPERM) appeared in 2 of 5 full `npm test` runs.
// Here many brief progress writes run at once in a temporary folder, like 5 roles finishing
// together, plus the final clearProgress() that the brief builder calls right after its
// fire-and-forget writes. No write may fail and no progress file may be left behind.

import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import { createSandbox, type Sandbox } from "./helpers/sandbox";

type ProgressModule = typeof import("@/lib/briefs/progress-store");

let sandbox: Sandbox;
let store: ProgressModule;
let warnSpy: MockInstance<typeof console.warn>;

beforeEach(async () => {
  sandbox = await createSandbox();
  store = await import("@/lib/briefs/progress-store");
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await sandbox.cleanup();
});

const ROUNDS = Number(process.env.FIX_FLAKY_ROUNDS ?? 40);
const BRIEFS_PER_ROUND = 4;
const ROLES = 5;

function progress(completed: number) {
  return {
    total: ROLES,
    completed,
    roles: Array.from({ length: ROLES }, (_, index) => ({
      roleId: `role_${index}`,
      roleName: `Role ${index}`,
      status: index < completed ? ("completed" as const) : ("running" as const),
    })),
    startedAt: new Date(0).toISOString(),
  };
}

describe("fix-flaky: brief progress under parallel load", () => {
  it(`${ROUNDS} rounds x ${BRIEFS_PER_ROUND} briefs x ${ROLES + 1} writes + clear: no failed write, no leftover file`, async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      await Promise.all(
        Array.from({ length: BRIEFS_PER_ROUND }, async (_, briefIndex) => {
          const text = `stress round ${round} brief ${briefIndex}`;
          // Same order as prepareCouncilBrief: initial write and one write per finished role
          // are fire-and-forget, then clearProgress() is awaited.
          void store.writeProgress(text, progress(0));
          for (let role = 1; role <= ROLES; role += 1) {
            void store.writeProgress(text, progress(role));
          }
          await store.clearProgress(text);
        }),
      );
    }

    await new Promise((resolve) => setTimeout(resolve, 200));

    const failures = warnSpy.mock.calls.filter((args: unknown[]) =>
      String(args[0]).startsWith("Brief progress"),
    );
    expect(failures.map((args) => `${String(args[0])} ${String(args[1])}`)).toEqual([]);

    const directory = path.join(sandbox.dataDir, "brief-progress");
    const left = existsSync(directory) ? await readdir(directory) : [];
    expect(left).toEqual([]);
  }, 120_000);
});
