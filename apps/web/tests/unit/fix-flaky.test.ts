// fix-flaky: the brief must not leave background progress writes running after it returns,
// and atomicRename retries a short Windows lock (EPERM/EACCES/EBUSY) but nothing else.
//
// Cause of the two flaky tests (engine-brief-builder "no progress write fails...", byok "the brief
// uses only the visitor's key..."): prepareCouncilBrief() fires progress writes without waiting
// and then awaited clearProgress(), which ran OUTSIDE the per-file write queue. The unlink raced
// the still-pending writes (rename EPERM/ENOENT/EBUSY on Windows), and the brief returned while a
// write was still renaming its *.tmp file, which the byok test then tried to read (ENOENT).

import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { installFakeOpenRouter } from "./helpers/fake-openrouter";
import { createSandbox, type Sandbox } from "./helpers/sandbox";

let sandbox: Sandbox | undefined;
const realPlatform = process.platform;

function setPlatform(value: NodeJS.Platform) {
  Object.defineProperty(process, "platform", { value, configurable: true });
}

afterEach(async () => {
  setPlatform(realPlatform);
  vi.doUnmock("node:fs/promises");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  await sandbox?.cleanup();
  sandbox = undefined;
});

describe("fix-flaky: brief progress is finished when the brief returns", () => {
  it("right after prepareCouncilBrief() the progress folder is empty (no *.json, no *.tmp), 10 briefs", async () => {
    sandbox = await createSandbox();
    installFakeOpenRouter();
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const brief = await import("@/lib/briefs/brief-builder");
    const directory = path.join(sandbox.dataDir, "brief-progress");

    for (let index = 0; index < 10; index += 1) {
      await brief.prepareCouncilBrief(`fix-flaky brief number ${index}: should we move hosting this quarter?`);
      // No waiting here on purpose: this is exactly where the byok test lists the files.
      const left = existsSync(directory) ? await readdir(directory) : [];
      expect(left).toEqual([]);
    }

    const progressWarnings = warnSpy.mock.calls.filter((args: unknown[]) =>
      String(args[0]).startsWith("Brief progress"),
    );
    expect(progressWarnings).toHaveLength(0);
  });
});

describe("fix-flaky: atomicRename", () => {
  async function loadWithRename(failures: string[]) {
    const calls: Array<[string, string]> = [];
    const rename = vi.fn(async (from: string, to: string) => {
      calls.push([from, to]);
      const code = failures.shift();
      if (code) throw Object.assign(new Error(`${code}: rename`), { code });
    });
    vi.resetModules();
    vi.doMock("node:fs/promises", async (importOriginal) => ({
      ...(await importOriginal<typeof import("node:fs/promises")>()),
      rename,
    }));
    const { atomicRename } = await import("@/lib/atomic-rename");
    return { atomicRename, rename, calls };
  }

  it("Windows: EPERM, EACCES, EBUSY are retried and the save succeeds", async () => {
    setPlatform("win32");
    const { atomicRename, rename, calls } = await loadWithRename(["EPERM", "EACCES", "EBUSY"]);
    await atomicRename("a.tmp", "a.json");
    expect(rename).toHaveBeenCalledTimes(4);
    expect(calls.every(([from, to]) => from === "a.tmp" && to === "a.json")).toBe(true);
  });

  it("Windows: a lock that does not go away fails after 8 attempts, about 1 s in total", async () => {
    setPlatform("win32");
    const { atomicRename, rename } = await loadWithRename(Array(20).fill("EPERM"));
    const started = Date.now();
    await expect(atomicRename("b.tmp", "b.json")).rejects.toMatchObject({ code: "EPERM" });
    const elapsed = Date.now() - started;
    expect(rename).toHaveBeenCalledTimes(8);
    expect(elapsed).toBeGreaterThanOrEqual(900);
    expect(elapsed).toBeLessThan(3000);
  });

  it("Windows: ENOENT (missing tmp file) is not retried", async () => {
    setPlatform("win32");
    const { atomicRename, rename } = await loadWithRename(["ENOENT"]);
    await expect(atomicRename("c.tmp", "c.json")).rejects.toMatchObject({ code: "ENOENT" });
    expect(rename).toHaveBeenCalledTimes(1);
  });

  it("Linux (live server): one rename call, the error is thrown at once as before", async () => {
    setPlatform("linux");
    const { atomicRename, rename } = await loadWithRename(["EPERM"]);
    await expect(atomicRename("d.tmp", "d.json")).rejects.toMatchObject({ code: "EPERM" });
    expect(rename).toHaveBeenCalledTimes(1);

    const ok = await loadWithRename([]);
    await ok.atomicRename("e.tmp", "e.json");
    expect(ok.rename).toHaveBeenCalledTimes(1);
  });
});
