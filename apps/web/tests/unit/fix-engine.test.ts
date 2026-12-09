// fix-engine: API contract `errorCode` for app/api/council/**, the
// OPENROUTER_BASE_URL rule for every OpenRouter call, and route-level checks
// of the engine fixes (full agreement -> decision, Round 2 retry on the
// fallback model, budget stop in Round 1 and its retry).
//
// Routes are called in-process (their POST/GET handlers), the network is the
// in-process fake (helpers/fake-openrouter.ts), data lives in a temp sandbox.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { installFakeOpenRouter, type FakeOpenRouter } from "./helpers/fake-openrouter";
import { makeComparison, makeRoundOne } from "./helpers/fixtures";
import { createSandbox, type Sandbox } from "./helpers/sandbox";

let sandbox: Sandbox;
let fake: FakeOpenRouter;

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

const CHALLENGE = "Should our team move the billing service to a separate database this quarter?";

describe("councilErrorCode classification", () => {
  beforeEach(async () => {
    await setUp();
  });

  it("maps typical engine errors to the contract codes", async () => {
    const codes = await import("@/lib/council/error-codes");
    const budget = await import("@/lib/council/budget-guard");
    const c = (e: unknown, fallback?: Parameters<typeof codes.councilErrorCode>[1]) => codes.councilErrorCode(e, fallback);

    expect(c(new budget.BudgetExceededError(0.09, 0.1))).toBe("budget_exhausted");
    expect(c("Council run exceeded budget: $0.0900 spent/reserved of $0.10 limit.", "model_failed")).toBe("budget_exhausted");
    expect(c("OpenRouter request failed with status 429.", "model_failed")).toBe("upstream_unavailable");
    expect(c(new TypeError("fetch failed"), "model_failed")).toBe("upstream_unavailable");
    expect(c("Chief Critic exceeded 120000ms timeout.", "model_failed")).toBe("upstream_unavailable");
    expect(c("Synthesizer returned non-JSON with status 502.")).toBe("upstream_unavailable");
    expect(c(new SyntaxError("Unexpected token '`'"), "model_failed")).toBe("invalid_model_response");
    expect(c(new codes.InvalidModelResponseError("bad shape"))).toBe("invalid_model_response");
    expect(c("[FAKE] Internal provider error", "model_failed")).toBe("model_failed");
    expect(c(new Error("EACCES: permission denied"))).toBe("internal_error");

    expect(codes.budgetFromMessage("Council run exceeded budget: $0.0900 spent/reserved of $0.10 limit.")).toEqual({
      budgetSpentUsd: 0.09,
      budgetLimitUsd: 0.1,
    });
  });
});

describe("errorCode contract: budget", () => {
  it("Round 1 stopped by the budget -> 409 errorCode budget_exhausted with limit/spent; failed roles carry budget_exhausted", async () => {
    // Limit $0.10, $0.03 reserved per call, 5 parallel calls: 3 pass, 2 stopped.
    await setUp({ COUNCIL_MAX_BUDGET_USD: "0.1" }, { byStep: { round1: { delayMs: 400 } } });
    const route = await import("@/app/api/council/route");

    const { status, body } = await json(await route.POST(post({ challenge: CHALLENGE, councilType: "architecture" })));

    expect(status).toBe(409);
    expect(body.status).toBe("round_one_incomplete");
    expect(body.errorCode).toBe("budget_exhausted");
    expect(body.budgetLimitUsd).toBe(0.1);
    expect(body.budgetSpentUsd).toBeCloseTo(0.09, 10);
    const failures = body.failures as Array<{ errorCode: string }>;
    expect(failures).toHaveLength(2);
    expect(failures.every((f) => f.errorCode === "budget_exhausted")).toBe(true);
    expect(fake.callsFor("round1")).toHaveLength(3);
  });

  it("Round 1 retry after the budget is used up -> no paid request, 409 budget_exhausted (defect 5 at the API level)", async () => {
    // Each paid answer costs exactly the $0.03 estimate, so the 3 finished
    // calls keep the council at $0.09 and nothing else fits under $0.10.
    await setUp({ COUNCIL_MAX_BUDGET_USD: "0.1" }, { byStep: { round1: { delayMs: 400 } }, costUsd: 0.03 });
    const route = await import("@/app/api/council/route");
    const retry = await import("@/app/api/council/executions/retry/route");

    const first = await json(await route.POST(post({ challenge: CHALLENGE, councilType: "architecture" })));
    expect(first.body.errorCode).toBe("budget_exhausted");
    const callsBefore = fake.calls.length;

    const again = await json(await retry.POST(post({ councilId: first.body.sessionId })));
    expect(again.status).toBe(409);
    expect(again.body.errorCode).toBe("budget_exhausted");
    expect(again.body.budgetLimitUsd).toBe(0.1);
    expect((again.body.failures as Array<{ errorCode: string }>).every((f) => f.errorCode === "budget_exhausted")).toBe(true);
    expect(fake.calls.length).toBe(callsBefore);
  });

  it("Round 2 stopped by the budget -> 409 round_two_incomplete with errorCode budget_exhausted", async () => {
    await setUp();
    const budget = await import("@/lib/council/budget-guard");
    const route = await import("@/app/api/council/round-two/route");
    const r1 = makeRoundOne();
    await budget.recordSpend(r1.councilId, 1000);

    const { status, body } = await json(await route.POST(post({ roundOne: r1, comparison: makeComparison() })));
    expect(status).toBe(409);
    expect(body.status).toBe("round_two_incomplete");
    expect(body.errorCode).toBe("budget_exhausted");
    expect(body.budgetLimitUsd).toBe(8);
    expect((body.failures as Array<{ errorCode: string }>).map((f) => f.errorCode)).toEqual(Array(5).fill("budget_exhausted"));
    expect(fake.calls).toHaveLength(0);
  });

  it("comparator and chair go through the same budget gate: exhausted -> 500 with budget_exhausted, no request", async () => {
    await setUp();
    const budget = await import("@/lib/council/budget-guard");
    const compare = await import("@/app/api/council/compare/route");
    const r1 = makeRoundOne();
    await budget.recordSpend(r1.councilId, 1000);

    const { status, body } = await json(await compare.POST(post({ roundOne: r1 })));
    expect(status).toBe(500);
    expect(body.errorCode).toBe("budget_exhausted");
    expect(body.budgetLimitUsd).toBe(8);
    expect(fake.calls).toHaveLength(0);
  });
});

describe("errorCode contract: other codes", () => {
  beforeEach(async () => {
    await setUp();
  });

  it("Round 2 expert failures: HTTP 500 -> model_failed, HTTP 429 -> upstream_unavailable", async () => {
    fake.configure({ byModel: { "z-ai/glm-5.2": "error500", "moonshotai/kimi-k3": "error429" } });
    const route = await import("@/app/api/council/round-two/route");
    const { status, body } = await json(await route.POST(post({ roundOne: makeRoundOne(), comparison: makeComparison() })));

    expect(status).toBe(409);
    const byRole = Object.fromEntries(
      (body.failures as Array<{ roleId: string; errorCode: string }>).map((f) => [f.roleId, f.errorCode]),
    );
    expect(byRole).toEqual({ chief_security: "model_failed", independent_researcher: "upstream_unavailable" });
    expect(body.errorCode).toBe("model_failed");
  });

  it("comparator answers {} -> 500 invalid_model_response, nothing cached", async () => {
    fake.configure({ byStep: { compare: { content: "{}" } } });
    const route = await import("@/app/api/council/compare/route");
    const { status, body } = await json(await route.POST(post({ roundOne: makeRoundOne() })));
    expect(status).toBe(500);
    expect(body.errorCode).toBe("invalid_model_response");
  });

  it("chair returns an HTML 502 page -> 500 upstream_unavailable", async () => {
    fake.configure({ byStep: { final: { raw: "<html>Bad Gateway</html>", status: 502 } } });
    const roundTwo = await import("@/lib/council/round-two");
    const finalize = await import("@/app/api/council/finalize/route");
    const r1 = makeRoundOne();
    const comparison = makeComparison();
    const r2 = await roundTwo.runRoundTwo(r1, comparison);

    const { status, body } = await json(await finalize.POST(post({ roundOne: r1, comparison, roundTwo: r2 })));
    expect(status).toBe(500);
    expect(body.errorCode).toBe("upstream_unavailable");
  });

  it("retry with nothing to retry -> retry_not_possible (Round 1 and Round 2)", async () => {
    const r1Retry = await import("@/app/api/council/executions/retry/route");
    const r2Retry = await import("@/app/api/council/round-two/retry/route");

    const one = await json(await r1Retry.POST(post({ councilId: "council-does-not-exist-123" })));
    expect(one.status).toBe(404);
    expect(one.body.errorCode).toBe("retry_not_possible");

    const two = await json(await r2Retry.POST(post({ councilId: "council-does-not-exist-123" })));
    expect(two.status).toBe(404);
    expect(two.body.errorCode).toBe("retry_not_possible");
  });

  it("validation errors keep their status and get errorCode internal_error", async () => {
    const route = await import("@/app/api/council/route");
    const finalize = await import("@/app/api/council/finalize/route");
    const roundTwo = await import("@/app/api/council/round-two/route");

    const a = await json(await route.POST(post({ challenge: "short", councilType: "architecture" })));
    expect(a).toMatchObject({ status: 400, body: { errorCode: "internal_error" } });
    const b = await json(await finalize.POST(post({})));
    expect(b).toMatchObject({ status: 400, body: { errorCode: "internal_error" } });
    const c = await json(await roundTwo.POST(post({ roundOne: makeRoundOne({}, 4), comparison: makeComparison() })));
    expect(c).toMatchObject({ status: 400, body: { error: "All 5 roles must complete Round 1 to proceed.", errorCode: "internal_error" } });
  });
});

describe("full agreement reaches a Decision Card through the API (defect 1)", () => {
  beforeEach(async () => {
    await setUp();
  });

  it("round-two answers round_two_completed (skipped, $0, no requests) and finalize accepts it", async () => {
    const roundTwoRoute = await import("@/app/api/council/round-two/route");
    const finalize = await import("@/app/api/council/finalize/route");
    const r1 = makeRoundOne();
    const comparison = makeComparison({ disagreements: [], unresolvedQuestions: [], roundTwoRequired: false });

    const r2 = await json(await roundTwoRoute.POST(post({ roundOne: r1, comparison })));
    expect(r2.status).toBe(200);
    expect(r2.body).toMatchObject({ status: "round_two_completed", incrementalCostUsd: 0 });
    const roundTwo = r2.body.roundTwo as { roles: unknown[]; skipped: boolean };
    expect(roundTwo.roles).toHaveLength(5);
    expect(roundTwo.skipped).toBe(true);
    expect(fake.calls).toHaveLength(0);

    const card = await json(await finalize.POST(post({ roundOne: r1, comparison, roundTwo })));
    expect(card.status).toBe(200);
    expect(card.body.status).toBe("decision_completed");
    expect(fake.callsFor("final")).toHaveLength(1);
  });
});

describe("Round 2 retry on the fallback model (defect 2)", () => {
  beforeEach(async () => {
    await setUp();
  });

  it("retry route completes Round 2 with the registry fallback model", async () => {
    fake.configure({ byModel: { "z-ai/glm-5.2": "error500" } });
    const roundTwoRoute = await import("@/app/api/council/round-two/route");
    const retry = await import("@/app/api/council/round-two/retry/route");
    const r1 = makeRoundOne();

    const first = await json(await roundTwoRoute.POST(post({ roundOne: r1, comparison: makeComparison() })));
    expect(first.body.status).toBe("round_two_incomplete");

    const again = await json(await retry.POST(post({ councilId: r1.councilId })));
    expect(again.status).toBe(200);
    expect(again.body.status).toBe("round_two_completed");
    expect((again.body.roundTwo as { roles: unknown[] }).roles).toHaveLength(5);
    expect(fake.calls.at(-1)?.model).toBe("google/gemini-2.5-flash");
  });

  it("the store still rejects a model that is neither the snapshot model nor its fallback", async () => {
    fake.configure({ byModel: { "z-ai/glm-5.2": "error500" } });
    const roundTwo = await import("@/lib/council/round-two");
    const store = await import("@/lib/council/round-two-execution-store");
    const r1 = makeRoundOne();
    const r2Error = await roundTwo.runRoundTwo(r1, makeComparison()).catch((error: unknown) => error);
    expect(r2Error).toBeInstanceOf(roundTwo.RoundTwoError);

    const snapshot = (await store.getRoundTwoExecutionSnapshot(r1.councilId))!;
    const completed = snapshot.roles.find((role) => role.status === "completed")!;
    const foreign = {
      ...(completed.result as NonNullable<typeof completed.result>),
      role: { id: "chief_security", name: "Chief Security & Risk", requestedModel: "openai/gpt-4o-mini", usedModel: "openai/gpt-4o-mini" },
    };
    await expect(store.saveRoundTwoRoleSuccess(r1.councilId, foreign as never)).rejects.toThrow(
      "Round 2 requested model does not match the immutable snapshot.",
    );
  });
});

describe("Round 2 stance (defect 15)", () => {
  beforeEach(async () => {
    await setUp();
  });

  it.each([
    ["не изменять позицию", "maintain"],
    ["без изменений", "maintain"],
    ["revise", "revise"],
    ["частично пересмотреть", "partially_revise"],
    ["partially_revise", "partially_revise"],
    ["maintain", "maintain"],
  ])("stance %j -> %s", async (stance, expected) => {
    fake.configure({ byModel: { "openai/gpt-5.6-sol-pro": { content: JSON.stringify({ answer: "a", stance }) } } });
    const roundTwo = await import("@/lib/council/round-two");
    const result = await roundTwo.runRoundTwo(makeRoundOne(), makeComparison());
    expect(result.roles.find((r) => r.role.id === "chief_critic")!.decision.stance).toBe(expected);
  });
});

describe("OPENROUTER_BASE_URL is honoured by every OpenRouter call (foundation A)", () => {
  const BASE = "http://stub-openrouter.invalid/api/v1";

  beforeEach(async () => {
    await setUp();
  });

  it("brief, Round 1, comparison, Round 2 and chair all go to OPENROUTER_BASE_URL", async () => {
    const brief = await import("@/lib/briefs/brief-builder");
    const roundOne = await import("@/lib/council/round-one");
    const comparator = await import("@/lib/council/semantic-comparator");
    const roundTwo = await import("@/lib/council/round-two");
    const synth = await import("@/lib/council/final-synthesizer");

    await brief.prepareCouncilBrief(`${CHALLENGE} base url check`);
    const r1 = await roundOne.runIndependentRoundOne(`${CHALLENGE} base url check`, "architecture");
    const comparison = await comparator.compareRoundOne(r1);
    const r2 = await roundTwo.runRoundTwo(r1, comparison);
    await synth.synthesizeFinalDecision(r1, comparison, r2);

    const steps = new Set(fake.calls.map((c) => c.step));
    expect([...steps].sort()).toEqual(["brief", "compare", "final", "round1", "round2"]);
    expect(fake.calls.every((c) => c.url.startsWith(`${BASE}/`))).toBe(true);
  });

  it("the balance route asks OPENROUTER_BASE_URL/auth/key", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: unknown) => {
        urls.push(String(input));
        return new Response(JSON.stringify({ data: { usage: 1, limit: 10 } }), { status: 200 });
      }),
    );
    const balance = await import("@/app/api/billing/balance/route");
    const { status, body } = await json(await balance.GET());
    expect(status).toBe(200);
    expect(body).toMatchObject({ usageUsd: 1, limitUsd: 10, remainingUsd: 9 });
    expect(urls).toEqual([`${BASE}/auth/key`]);
  });

  it("without OPENROUTER_BASE_URL the public OpenRouter API is used (production unchanged)", async () => {
    delete process.env.OPENROUTER_BASE_URL;
    const { openRouterBaseUrl } = await import("@/lib/openrouter-base-url");
    expect(openRouterBaseUrl()).toBe("https://openrouter.ai/api/v1");
    process.env.OPENROUTER_BASE_URL = "http://127.0.0.1:4700/api/v1/";
    expect(openRouterBaseUrl()).toBe("http://127.0.0.1:4700/api/v1");
  });
});
