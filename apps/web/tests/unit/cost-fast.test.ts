// cost-fast: cheaper and faster, safe parts only.
//  (a) time/cost estimate before the council (history average or fixed estimate);
//  (b) the brief is inside a budget limit (own ledger per brief text, COUNCIL_BRIEF_MAX_BUDGET_USD);
//  (c) a budget stop of a round says whether the remaining limit allows the retry and its price;
//  (d) Round 2 gets the challenge shortened like the chair (8000 chars);
//  (e) COUNCIL_BRIEF_MODEL / COUNCIL_CHAIR_MODEL; without variables the models are the same as before.
//
// Network = in-process fake (helpers/fake-openrouter.ts), data = temp sandbox.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { installFakeOpenRouter, type FakeOpenRouter } from "./helpers/fake-openrouter";
import { ROLE_IDS, makeComparison, makeRoundOne } from "./helpers/fixtures";
import { createSandbox, type Sandbox } from "./helpers/sandbox";

import type { RunMetrics } from "@/lib/cases/run-metrics";
import type { CouncilCase } from "@/lib/cases/case-store";

let sandbox: Sandbox | undefined;
let fake: FakeOpenRouter;
let textCounter = 0;

async function setUp(env: Record<string, string> = {}, fakeOptions = {}) {
  sandbox = await createSandbox(env);
  fake = installFakeOpenRouter(fakeOptions);
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await sandbox?.cleanup();
  sandbox = undefined;
});

function post(body: unknown): Request {
  return new Request("http://council.test/api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function json(response: Response) {
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

function sourceText(label: string): string {
  textCounter += 1;
  return `Our agency of 12 people considers moving hosting to a cheaper provider. [cost-fast ${label} #${textCounter}]`;
}

const CHALLENGE = "Should our team move the billing service to a separate database this quarter? (cost-fast)";

// The registry defaults (lib/council/registry.ts) — "the models as they are today".
const REGISTRY_MODELS = ROLE_IDS.map((role) => role.model);

// ---------------------------------------------------------------- (a) estimate

function metrics(
  steps: Partial<Record<"brief" | "roundOne" | "comparison" | "roundTwo" | "final", [number | null, number | null]>>,
  totalCostUsd: number | null,
): RunMetrics {
  const step = (value?: [number | null, number | null]) => ({
    durationMs: value ? value[0] : null,
    startedAt: null,
    completedAt: null,
    costUsd: value ? value[1] : null,
    costSource: "openrouter" as const,
    calls: 5,
    callsWithCost: 5,
  });
  return {
    version: 1,
    steps: {
      brief: step(steps.brief),
      roundOne: step(steps.roundOne),
      comparison: step(steps.comparison),
      roundTwo: step(steps.roundTwo),
      final: step(steps.final),
    },
    totalDurationMs: null,
    totalCostUsd,
    costSource: "openrouter",
    calls: 17,
    callsWithCost: 17,
    recordedAt: new Date(0).toISOString(),
  };
}

function caseWithRuns(
  runs: Array<{ status?: string; createdAt: string; metrics?: RunMetrics }>,
): CouncilCase {
  return {
    id: `case-${Math.random()}`,
    title: "t",
    summary: "s",
    starred: false,
    status: "decision_ready",
    tags: [],
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    archivedAt: null,
    briefVersions: [],
    runs: runs.map((run, index) => ({
      id: `run-${index}`,
      briefVersionId: "b",
      status: (run.status ?? "decision_ready") as CouncilCase["runs"][number]["status"],
      coreModelsCompleted: 5,
      coreModelsRequired: 5,
      additionalModels: [],
      providerCostUsd: 0,
      totalTokens: 0,
      decisionSummary: null,
      confidence: null,
      createdAt: run.createdAt,
      updatedAt: run.createdAt,
      ...(run.metrics ? { metrics: run.metrics } : {}),
    })),
  };
}

const FULL_STEPS = {
  brief: [30_000, 0.5] as [number, number],
  roundOne: [120_000, 1] as [number, number],
  comparison: [30_000, 0.1] as [number, number],
  roundTwo: [90_000, 0.6] as [number, number],
  final: [60_000, 0.3] as [number, number],
};

describe("(a) estimate before the council", () => {
  it("no history -> fixed estimate 4 min / $0.36 (12 calls x the $0.03 budget-guard reservation), label 'примерная оценка'", async () => {
    const estimate = await import("@/lib/cases/run-estimate");
    const budget = await import("@/lib/council/budget-guard");

    const result = estimate.estimateFromCases([]);
    expect(result).toEqual({ source: "default", runs: 0, durationMs: 240_000, costUsd: 0.36 });
    // The fixed cost is exactly 12 calls x the guard's reservation.
    expect(result.costUsd).toBeCloseTo(12 * budget.BUDGET_CALL_ESTIMATE_USD, 10);
    expect(estimate.formatEstimate(result)).toBe("≈ 4 минуты, ≈ $0.36");
    expect(estimate.estimateSourceLabel(result.source)).toBe("примерная оценка");
  });

  it("history -> average of completed runs, WITHOUT the brief (already paid when the line is shown)", async () => {
    const estimate = await import("@/lib/cases/run-estimate");
    const cases = [
      caseWithRuns([
        { createdAt: "2026-12-01T10:00:00Z", metrics: metrics(FULL_STEPS, 2.5) },
        // 2nd run: 10 min, $3.5 total incl. $0.5 brief -> $3.0
        {
          createdAt: "2026-12-02T10:00:00Z",
          metrics: metrics({ ...FULL_STEPS, roundOne: [420_000, 2] }, 3.5),
        },
        // ignored: not completed / no metrics (old record) / a step without time
        { status: "incomplete", createdAt: "2026-12-03T10:00:00Z", metrics: metrics(FULL_STEPS, 9) },
        { createdAt: "2026-12-03T11:00:00Z" },
        { createdAt: "2026-12-03T12:00:00Z", metrics: metrics({ ...FULL_STEPS, final: [null, 0.3] }, 9) },
      ]),
    ];

    const result = estimate.estimateFromCases(cases);
    expect(result.source).toBe("history");
    expect(result.runs).toBe(2);
    // run 1: 120+30+90+60 = 300 s; run 2: 420+30+90+60 = 600 s -> 450 s
    expect(result.durationMs).toBe(450_000);
    // run 1: 2.5-0.5 = 2.0; run 2: 3.5-0.5 = 3.0 -> 2.5
    expect(result.costUsd).toBeCloseTo(2.5, 10);
    expect(estimate.formatEstimate(result)).toBe("≈ 8 минут, ≈ $2.50");
    expect(estimate.estimateSourceLabel(result.source)).toBe("по прошлым запускам");
  });

  it("uses only the most recent runs (default 20)", async () => {
    const estimate = await import("@/lib/cases/run-estimate");
    const old = Array.from({ length: 25 }, (_, index) => ({
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
      metrics: metrics(FULL_STEPS, 100.5), // $100 without the brief
    }));
    const recent = Array.from({ length: 20 }, (_, index) => ({
      createdAt: new Date(Date.UTC(2026, 11, 1, 0, index)).toISOString(),
      metrics: metrics(FULL_STEPS, 1.5), // $1 without the brief
    }));
    const result = estimate.estimateFromCases([caseWithRuns([...old, ...recent])]);
    expect(result.runs).toBe(20);
    expect(result.costUsd).toBeCloseTo(1, 10);
  });

  it("formats minutes in Russian and tiny costs", async () => {
    const { formatEstimate } = await import("@/lib/cases/run-estimate");
    expect(formatEstimate({ durationMs: 200, costUsd: 0.024 })).toBe("≈ 1 минута, ≈ $0.02");
    expect(formatEstimate({ durationMs: 2 * 60_000, costUsd: 0.004 })).toBe("≈ 2 минуты, < $0.01");
    expect(formatEstimate({ durationMs: 11 * 60_000, costUsd: 1 })).toBe("≈ 11 минут, ≈ $1.00");
    expect(formatEstimate({ durationMs: 21 * 60_000, costUsd: 1 })).toBe("≈ 21 минута, ≈ $1.00");
  });

  it("GET /api/council/estimate: empty data -> default; saved runs in .data/cases.json -> history", async () => {
    await setUp();
    const route = await import("@/app/api/council/estimate/route");

    const empty = await json(await route.GET());
    expect(empty.status).toBe(200);
    expect(empty.body).toEqual({ source: "default", runs: 0, durationMs: 240_000, costUsd: 0.36 });

    await mkdir(sandbox!.dataDir, { recursive: true });
    await writeFile(
      path.join(sandbox!.dataDir, "cases.json"),
      JSON.stringify({
        version: 1,
        cases: [caseWithRuns([{ createdAt: "2026-12-01T10:00:00Z", metrics: metrics(FULL_STEPS, 2.5) }])],
      }),
      "utf8",
    );

    const filled = await json(await route.GET());
    expect(filled.body).toEqual({ source: "history", runs: 1, durationMs: 300_000, costUsd: 2 });
  });
});

// ---------------------------------------------------------------- (b) brief budget

describe("(b) the brief is inside a budget limit", () => {
  it("brief limit below its 5 reservations ($0.10 < 5 x $0.03) -> stopped BEFORE any model call; route 409 budget_exhausted", async () => {
    await setUp({ COUNCIL_BRIEF_MAX_BUDGET_USD: "0.1" });
    const brief = await import("@/lib/briefs/brief-builder");
    const route = await import("@/app/api/briefs/prepare/route");

    await expect(brief.prepareCouncilBrief(sourceText("direct"))).rejects.toBeInstanceOf(brief.BriefBudgetError);
    expect(fake.calls).toHaveLength(0);

    const { status, body } = await json(await route.POST(post({ sourceText: sourceText("route") })));
    expect(status).toBe(409);
    expect(body).toMatchObject({
      errorCode: "budget_exhausted",
      budgetScope: "brief",
      budgetLimitUsd: 0.1,
      budgetSpentUsd: 0,
    });
    expect(String(body.error)).toMatch(/^Brief budget limit reached/);
    expect(fake.calls).toHaveLength(0);
  });

  it("default brief limit ($1) does not depend on a small council limit: COUNCIL_MAX_BUDGET_USD=0.1 still prepares the brief", async () => {
    await setUp({ COUNCIL_MAX_BUDGET_USD: "0.1" });
    const brief = await import("@/lib/briefs/brief-builder");
    const budget = await import("@/lib/council/budget-guard");
    const { briefCacheKey } = await import("@/lib/briefs/cache-key");

    expect(budget.briefMaxBudgetUsd()).toBe(1);
    const text = sourceText("default-limit");
    const result = await brief.prepareCouncilBrief(text);
    expect(result.status).toBe("brief_ready");
    expect(fake.callsFor("brief")).toHaveLength(5);

    // The real cost (5 x $0.002) replaced the reservations in the brief's own ledger.
    const status = budget.getBudgetStatus(`brief-${briefCacheKey(text)}`);
    expect(status.maxBudgetUsd).toBe(1);
    expect(status.spentUsd).toBeCloseTo(0.01, 10);
    const record = JSON.parse(
      await readFile(path.join(sandbox!.dataDir, "council-budget", `brief-${briefCacheKey(text)}.json`), "utf8"),
    ) as { callCount: number; maxBudgetUsd: number };
    expect(record.callCount).toBe(5);
    expect(record.maxBudgetUsd).toBe(1);
  });

  it("failed attempts of the same brief text keep their reservations: limit $0.30 allows 2 attempts, the 3rd is stopped without calls", async () => {
    await setUp({ COUNCIL_BRIEF_MAX_BUDGET_USD: "0.3" }, { byStep: { brief: "error500" } });
    const brief = await import("@/lib/briefs/brief-builder");
    const text = sourceText("repeat");

    await expect(brief.prepareCouncilBrief(text)).rejects.toBeInstanceOf(brief.BriefBuilderError);
    await expect(brief.prepareCouncilBrief(text)).rejects.toBeInstanceOf(brief.BriefBuilderError);
    expect(fake.callsFor("brief")).toHaveLength(10);

    await expect(brief.prepareCouncilBrief(text)).rejects.toBeInstanceOf(brief.BriefBudgetError);
    expect(fake.callsFor("brief")).toHaveLength(10);

    // Another text has its own ledger.
    fake.configure({});
    await expect(brief.prepareCouncilBrief(sourceText("other"))).resolves.toMatchObject({ status: "brief_ready" });
  });

  it("client text for the brief budget stop", async () => {
    const messages = await import("@/components/council/lib/error-messages");
    expect(messages.briefBudgetMessage({ errorCode: "budget_exhausted", budgetLimitUsd: 0.1 })).toBe(
      "Достигнут лимит бюджета на подготовку брифа ($0.10). Модели не вызывались, деньги не потрачены. Измените запрос или попробуйте позже.",
    );
    expect(messages.briefBudgetMessage({ error: "Brief Builder could not complete all five Core Council models." })).toBeNull();
  });
});

// ---------------------------------------------------------------- (c) retry offer

describe("(c) budget stop: retry offered only when the remaining limit allows it", () => {
  it("limit $0.10: 3 experts done, 2 stopped -> retryAllowed true, retryCostUsd = 2 x average real cost; the retry completes Round 1", async () => {
    await setUp({ COUNCIL_MAX_BUDGET_USD: "0.1" }, { byStep: { round1: { delayMs: 300 } } });
    const route = await import("@/app/api/council/route");
    const retry = await import("@/app/api/council/executions/retry/route");

    const first = await json(await route.POST(post({ challenge: CHALLENGE, councilType: "architecture" })));
    expect(first.status).toBe(409);
    expect(first.body.errorCode).toBe("budget_exhausted");
    expect(first.body.budgetLimitUsd).toBe(0.1);
    expect(first.body.retryAllowed).toBe(true);
    expect(first.body.retryCostUsd).toBeCloseTo(0.004, 10); // 2 x $0.002 (fake usage.cost)
    expect(first.body.budgetRemainingUsd).toBeCloseTo(0.094, 10); // 0.10 - 3 x 0.002
    expect(fake.callsFor("round1")).toHaveLength(3);

    const again = await json(await retry.POST(post({ councilId: first.body.sessionId })));
    expect(again.status).toBe(200);
    expect(again.body.status).toBe("round_one_completed");
    expect(fake.callsFor("round1")).toHaveLength(5);
  });

  it("limit $0.05: 1 expert done, 4 stopped -> retryAllowed false (4 x $0.03 > remaining), no paid retry", async () => {
    await setUp({ COUNCIL_MAX_BUDGET_USD: "0.05" }, { byStep: { round1: { delayMs: 300 } } });
    const route = await import("@/app/api/council/route");

    const first = await json(await route.POST(post({ challenge: `${CHALLENGE} low`, councilType: "architecture" })));
    expect(first.status).toBe(409);
    expect(first.body.errorCode).toBe("budget_exhausted");
    expect(first.body.retryAllowed).toBe(false);
    expect(first.body.retryCostUsd).toBeCloseTo(0.008, 10);
    expect(first.body.budgetRemainingUsd).toBeCloseTo(0.048, 10);
    expect(fake.callsFor("round1")).toHaveLength(1);
  });

  it("Round 2 budget stop carries the same fields; without completed roles the flat $0.03 is the price", async () => {
    await setUp();
    const budget = await import("@/lib/council/budget-guard");
    const route = await import("@/app/api/council/round-two/route");
    const r1 = makeRoundOne();
    await budget.recordSpend(r1.councilId, 1000);

    const { status, body } = await json(await route.POST(post({ roundOne: r1, comparison: makeComparison() })));
    expect(status).toBe(409);
    expect(body.errorCode).toBe("budget_exhausted");
    expect(body.retryAllowed).toBe(false);
    expect(body.retryCostUsd).toBeCloseTo(0.15, 10);
    expect(body.budgetRemainingUsd).toBe(0);
  });

  it("errors other than the budget get no retry fields (contract unchanged)", async () => {
    const codes = await import("@/lib/council/error-codes");
    const fields = codes.incompleteRoundErrorFields([{ error: "[FAKE] Internal provider error" }], {
      councilId: "council-x",
    });
    expect(fields).toEqual({ errorCode: "model_failed" });
  });

  it("client: budgetStop reads retryAllowed / retryCostUsd; texts for both cases", async () => {
    const messages = await import("@/components/council/lib/error-messages");
    const allowedResponse: { failures: unknown[] } & Record<string, unknown> = {
      errorCode: "budget_exhausted",
      budgetLimitUsd: 0.1,
      retryAllowed: true,
      retryCostUsd: 0.0041,
      failures: [{ errorCode: "budget_exhausted" }],
    };
    const allowed = messages.budgetStop(allowedResponse);
    expect(allowed).toEqual({ limitUsd: 0.1, retryAllowed: true, retryCostUsd: 0.0041 });
    expect(messages.retryPriceText(0.0041)).toBe(" за ≈ $0.0041");
    expect(messages.budgetStopText(allowed!)).toBe(
      "Достигнут лимит бюджета на заседание ($0.10). Остатка лимита хватает на повтор недостающих экспертов за ≈ $0.0041. Готовые заключения сохранены.",
    );

    // Old API answer without the new fields -> no retry, the old text.
    const oldResponse: { failures: unknown[] } & Record<string, unknown> = {
      errorCode: "budget_exhausted",
      budgetLimitUsd: 0.1,
      failures: [],
    };
    const old = messages.budgetStop(oldResponse);
    expect(old).toEqual({ limitUsd: 0.1, retryAllowed: false, retryCostUsd: null });
    expect(messages.budgetStopText(old!)).toBe(
      "Достигнут лимит бюджета на заседание ($0.10). Повтор не предлагается: он потребовал бы платных запросов сверх лимита. Готовые заключения сохранены — чтобы продолжить, начните решение заново.",
    );
  });
});

// ---------------------------------------------------------------- (d) Round 2 prompt

describe("(d) Round 2 gets the challenge shortened like the chair", () => {
  function challengeSentToRoundTwo(call: FakeOpenRouter["calls"][number]): string {
    const messages = (call.body.messages ?? []) as Array<{ role: string; content: string }>;
    const user = messages.find((message) => message.role === "user")?.content ?? "";
    return (JSON.parse(user) as { challenge: string }).challenge;
  }

  it("a long challenge (20 000 chars) -> each of the 5 roles gets 8000 chars + '…'; answers are unchanged", async () => {
    await setUp();
    const roundTwo = await import("@/lib/council/round-two");
    const long = `START ${"x".repeat(20_000)}`;

    const result = await roundTwo.runRoundTwo(makeRoundOne({ challenge: long }), makeComparison());
    expect(result.status).toBe("round_two_completed");
    expect(result.roles).toHaveLength(5);

    const calls = fake.callsFor("round2");
    expect(calls).toHaveLength(5);
    for (const call of calls) {
      const sent = challengeSentToRoundTwo(call);
      expect(sent).toHaveLength(roundTwo.ROUND_TWO_CHALLENGE_LIMIT + 1);
      expect(sent.startsWith("START ")).toBe(true);
      expect(sent.endsWith("…")).toBe(true);
    }
  });

  it("a normal challenge (under 8000 chars) is sent whole, as before", async () => {
    await setUp();
    const roundTwo = await import("@/lib/council/round-two");
    const r1 = makeRoundOne();

    await roundTwo.runRoundTwo(r1, makeComparison());
    for (const call of fake.callsFor("round2")) {
      expect(challengeSentToRoundTwo(call)).toBe(r1.challenge);
    }
  });
});

// ---------------------------------------------------------------- (e) models from env

describe("(e) COUNCIL_BRIEF_MODEL / COUNCIL_CHAIR_MODEL", () => {
  async function briefModels(env: Record<string, string>) {
    await setUp(env);
    const brief = await import("@/lib/briefs/brief-builder");
    await brief.prepareCouncilBrief(sourceText("models"));
    return fake.callsFor("brief").map((call) => call.model).sort();
  }

  async function chairModelUsed(env: Record<string, string>) {
    await setUp(env);
    const synthesizer = await import("@/lib/council/final-synthesizer");
    const { makeRoundTwo } = await import("./helpers/fixtures");
    const r1 = makeRoundOne();
    await synthesizer.synthesizeFinalDecision(r1, makeComparison(), makeRoundTwo(r1.councilId));
    const calls = fake.callsFor("final");
    expect(calls).toHaveLength(1);
    return calls[0].model;
  }

  it("without the variables the brief uses exactly the registry models (as today)", async () => {
    expect(await briefModels({})).toEqual([...REGISTRY_MODELS].sort());
  });

  it("without the variables the chair is openai/gpt-5.6-sol-pro (as today)", async () => {
    expect(await chairModelUsed({})).toBe("openai/gpt-5.6-sol-pro");
  });

  // speed-fast-models: one call to that model instead of five (tests/unit/speed-fast-models.test.ts).
  it("COUNCIL_BRIEF_MODEL sets one brief model (one call for all 5 roles); Round 1 models are not touched", async () => {
    expect(await briefModels({ COUNCIL_BRIEF_MODEL: "google/gemini-2.5-flash" })).toEqual([
      "google/gemini-2.5-flash",
    ]);
    const registry = await import("@/lib/council/registry");
    expect(registry.COUNCIL_ROLES.map((role) => role.model)).toEqual(REGISTRY_MODELS);
  });

  it("priority: BRIEF_COUNCIL_MODEL_<ROLE> > COUNCIL_BRIEF_MODEL > COUNCIL_MODEL_<ROLE> > registry", async () => {
    const models = await briefModels({
      BRIEF_COUNCIL_MODEL_CHIEF_CRITIC: "openai/gpt-4.1-mini",
      COUNCIL_BRIEF_MODEL: "google/gemini-2.5-flash",
      COUNCIL_MODEL_CHIEF_SECURITY: "z-ai/glm-other",
    });
    expect(models).toEqual(
      ["openai/gpt-4.1-mini", ...Array(4).fill("google/gemini-2.5-flash")].sort(),
    );

    await sandbox?.cleanup();
    sandbox = undefined;
    const withoutBriefModel = await briefModels({ COUNCIL_MODEL_CHIEF_SECURITY: "z-ai/glm-other" });
    expect(withoutBriefModel).toContain("z-ai/glm-other");
  });

  it("COUNCIL_CHAIR_MODEL wins over COUNCIL_SYNTHESIZER_MODEL; the old name alone still works", async () => {
    expect(
      await chairModelUsed({ COUNCIL_CHAIR_MODEL: "openai/gpt-5.6", COUNCIL_SYNTHESIZER_MODEL: "google/gemini-3.1-pro-preview" }),
    ).toBe("openai/gpt-5.6");

    await sandbox?.cleanup();
    sandbox = undefined;
    expect(await chairModelUsed({ COUNCIL_SYNTHESIZER_MODEL: "google/gemini-3.1-pro-preview" })).toBe(
      "google/gemini-3.1-pro-preview",
    );
  });
});
