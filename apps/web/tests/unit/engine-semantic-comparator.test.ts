// lib/council/semantic-comparator.ts — compares the 5 Round 1 answers,
// caches the result on disk and guards against parallel identical runs.

import { existsSync } from "node:fs";
import { mkdir, readdir, rm, utimes } from "node:fs/promises";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { comparePayload, installFakeOpenRouter, type FakeOpenRouter } from "./helpers/fake-openrouter";
import { makeRoundOne } from "./helpers/fixtures";
import { createSandbox, type Sandbox } from "./helpers/sandbox";

type ComparatorModule = typeof import("@/lib/council/semantic-comparator");

let sandbox: Sandbox;
let fake: FakeOpenRouter;
let comparator: ComparatorModule;

beforeEach(async () => {
  sandbox = await createSandbox();
  fake = installFakeOpenRouter();
  comparator = await import("@/lib/council/semantic-comparator");
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await sandbox.cleanup();
});

function cacheDir() {
  return path.join(sandbox.dataDir, "semantic-comparisons");
}

function claimDir() {
  return path.join(sandbox.dataDir, "semantic-comparison-claims");
}

async function cachedHashes(): Promise<string[]> {
  const files = await readdir(cacheDir());
  return files.filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, ""));
}

describe("semantic-comparator: normal flow", () => {
  it("compares 5 roles, returns the model JSON plus telemetry, caches it, and the 2nd call is a free duplicate", async () => {
    const roundOne = makeRoundOne();
    const first = await comparator.compareRoundOne(roundOne);

    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]).toMatchObject({ step: "compare", model: "google/gemini-3.1-pro-preview" });
    // Comparator honours OPENROUTER_BASE_URL.
    expect(fake.calls[0].url).toBe("http://stub-openrouter.invalid/api/v1/chat/completions");

    const sentRoles = JSON.parse(String((fake.calls[0].body.messages as Array<{ content: string }>)[1].content)).roles;
    expect(sentRoles.map((r: { roleId: string }) => r.roleId)).toEqual(roundOne.roles.map((r) => r.role.id));

    expect(first.summary).toBe(comparePayload("{}").summary);
    expect(first.overallAgreement).toBe(0.7);
    expect(first.disagreements).toHaveLength(1);
    expect(first.roundTwoRequired).toBe(true);
    expect(first.duplicateHit).toBe(false);
    expect(first.incrementalCostUsd).toBe(0.002);
    expect(first.telemetry).toMatchObject({ requestedModel: "google/gemini-3.1-pro-preview", privacyMode: "zdr", costUsd: 0.002 });

    expect(await cachedHashes()).toHaveLength(1);

    const second = await comparator.compareRoundOne(roundOne);
    expect(second.duplicateHit).toBe(true);
    expect(second.incrementalCostUsd).toBe(0);
    expect(second.summary).toBe(first.summary);
    expect(fake.calls).toHaveLength(1);
  });

  it("COUNCIL_COMPARATOR_MODEL changes the model (and therefore the cache key)", async () => {
    const roundOne = makeRoundOne();
    await comparator.compareRoundOne(roundOne);
    process.env.COUNCIL_COMPARATOR_MODEL = "openai/gpt-4o";
    const other = await comparator.compareRoundOne(roundOne);
    expect(other.duplicateHit).toBe(false);
    expect(fake.calls.map((c) => c.model)).toEqual(["google/gemini-3.1-pro-preview", "openai/gpt-4o"]);
  });

  it("requires exactly 5 roles (4 -> error, no request)", async () => {
    await expect(comparator.compareRoundOne(makeRoundOne({}, 4))).rejects.toThrow(
      "Semantic comparison requires exactly five completed Council roles.",
    );
    expect(fake.calls).toHaveLength(0);
  });

  it("accepts JSON in a ```json block and with text around it", async () => {
    const json = JSON.stringify(comparePayload("{}"));
    fake.configure({ byStep: { compare: { content: "```json\n" + json + "\n```" } } });
    const fenced = await comparator.compareRoundOne(makeRoundOne());
    expect(fenced.summary).toBe(comparePayload("{}").summary);

    fake.configure({ byStep: { compare: { content: "Result:\n" + json + "\nend" } } });
    const wrapped = await comparator.compareRoundOne(makeRoundOne());
    expect(wrapped.overallAgreement).toBe(0.7);
  });
});

describe("semantic-comparator: failures", () => {
  it("truncated JSON -> rejects, nothing is cached and the claim is released (a retry can succeed)", async () => {
    const json = JSON.stringify(comparePayload("{}"));
    fake.configure({ byStep: { compare: { content: json.slice(0, 80) } } });
    const roundOne = makeRoundOne();
    await expect(comparator.compareRoundOne(roundOne)).rejects.toThrow();
    expect(existsSync(cacheDir()) ? await cachedHashes() : []).toHaveLength(0);
    expect(existsSync(claimDir()) ? await readdir(claimDir()) : []).toHaveLength(0);

    fake.configure({});
    const ok = await comparator.compareRoundOne(roundOne);
    expect(ok.duplicateHit).toBe(false);
  });

  it("empty answer -> rejects", async () => {
    fake.configure({ byStep: { compare: { content: "" } } });
    await expect(comparator.compareRoundOne(makeRoundOne())).rejects.toThrow();
  });

  it("HTTP 500 -> provider message; non-JSON body -> message with the status", async () => {
    fake.configure({ byStep: { compare: "error500" } });
    await expect(comparator.compareRoundOne(makeRoundOne())).rejects.toThrow("[FAKE] Internal provider error");

    fake.configure({ byStep: { compare: { raw: "<html>gateway</html>", status: 502 } } });
    await expect(comparator.compareRoundOne(makeRoundOne())).rejects.toThrow("Comparator returned non-JSON with status 502.");
  });

  it("no choices -> 'Comparator returned no completion.'", async () => {
    fake.configure({ byStep: { compare: { envelope: { choices: [] } } } });
    await expect(comparator.compareRoundOne(makeRoundOne())).rejects.toThrow("Comparator returned no completion.");
  });

  it("extra fields from the model are kept in the result", async () => {
    fake.configure({ byStep: { compare: { content: JSON.stringify({ ...comparePayload("{}"), extra: 42 }) } } });
    const result = await comparator.compareRoundOne(makeRoundOne());
    expect((result as unknown as Record<string, unknown>).extra).toBe(42);
  });

  // БЫЛ ДЕФЕКТ (исправлен в fix-engine): semantic-comparator.ts:652-657 casts the parsed JSON
  // without validation, and compareRoundOne (1153) caches it. "{}" becomes a
  // "comparison" with disagreements/unresolvedQuestions = undefined; Round 2
  // then crashes on `comparison.disagreements.length`, and because the
  // broken result is cached by input hash, every later attempt gets the same
  // broken comparison (duplicateHit) — the case is stuck.
  it("ИСПРАВЛЕНО (fix-engine): an answer without the required fields ({}) is rejected and NOT cached", async () => {
    fake.configure({ byStep: { compare: { content: "{}" } } });
    const roundOne = makeRoundOne();
    const outcome = await comparator.compareRoundOne(roundOne).then(
      () => "resolved",
      () => "rejected",
    );
    expect(outcome).toBe("rejected");
    expect(existsSync(cacheDir()) ? await cachedHashes() : []).toHaveLength(0);
  });

  // БЫЛ ДЕФЕКТ (исправлен в fix-engine): the comparator call (semantic-comparator.ts:517) is
  // paid but never goes through budget-guard (no assertBudgetAvailable /
  // recordSpend). Same for the chair (final-synthesizer.ts:557) and the 5
  // brief calls (brief-builder.ts:900, 1031).
  it("ИСПРАВЛЕНО (fix-engine): the comparator cost is counted in the council budget", async () => {
    const budget = await import("@/lib/council/budget-guard");
    const roundOne = makeRoundOne();
    await comparator.compareRoundOne(roundOne);
    expect(budget.getBudgetStatus(roundOne.councilId).spentUsd).toBeGreaterThan(0);
  });
});

describe("semantic-comparator: claims", () => {
  async function hashOf(roundOne: ReturnType<typeof makeRoundOne>): Promise<string> {
    await comparator.compareRoundOne(roundOne);
    const [hash] = await cachedHashes();
    await rm(path.join(cacheDir(), `${hash}.json`));
    return hash;
  }

  it("a fresh foreign claim -> SemanticComparisonInProgressError, no request", async () => {
    const roundOne = makeRoundOne();
    const hash = await hashOf(roundOne);
    const callsBefore = fake.calls.length;
    await mkdir(path.join(claimDir(), hash), { recursive: true });

    await expect(comparator.compareRoundOne(roundOne)).rejects.toBeInstanceOf(comparator.SemanticComparisonInProgressError);
    expect(fake.calls.length).toBe(callsBefore);
  });

  it("a claim older than 15 minutes is treated as stale and taken over", async () => {
    const roundOne = makeRoundOne();
    const hash = await hashOf(roundOne);
    const claimPath = path.join(claimDir(), hash);
    await mkdir(claimPath, { recursive: true });
    const old = new Date(Date.now() - 16 * 60 * 1000);
    await utimes(claimPath, old, old);

    const result = await comparator.compareRoundOne(roundOne);
    expect(result.duplicateHit).toBe(false);
    expect(existsSync(claimPath)).toBe(false);
  });

  it("two identical comparisons in parallel -> one request; the other is InProgress", async () => {
    fake.configure({ byStep: { compare: { delayMs: 300 } } });
    const roundOne = makeRoundOne();
    const results = await Promise.allSettled([
      comparator.compareRoundOne(roundOne),
      comparator.compareRoundOne(roundOne),
    ]);
    expect(fake.calls).toHaveLength(1);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(comparator.SemanticComparisonInProgressError);
  });
});
