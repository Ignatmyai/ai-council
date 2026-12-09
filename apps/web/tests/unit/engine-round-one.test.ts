// lib/council/round-one.ts — five independent roles. Quorum, fallback
// models, duplicate handling and retry. fetch is faked, data goes to a
// temporary .data folder.
//
// Default role models (lib/council/registry.ts) and their fallbacks
// (lib/council/model-capabilities.ts):
//   chief_architect        anthropic/claude-opus-5        (Messages API) -> openai/gpt-4.1
//   chief_critic           openai/gpt-5.6-sol-pro                        -> openai/gpt-4o
//   independent_researcher moonshotai/kimi-k3                            -> google/gemini-2.5-pro
//   chief_product          google/gemini-3.1-pro-preview                 -> google/gemini-2.5-pro
//   chief_security         z-ai/glm-5.2                                  -> google/gemini-2.5-flash

import { readFile } from "node:fs/promises";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { installFakeOpenRouter, roundOnePayload, type FakeOpenRouter } from "./helpers/fake-openrouter";
import { createSandbox, type Sandbox } from "./helpers/sandbox";

type RoundOneModule = typeof import("@/lib/council/round-one");
type BudgetModule = typeof import("@/lib/council/budget-guard");

let sandbox: Sandbox;
let fake: FakeOpenRouter;
let roundOne: RoundOneModule;
let budget: BudgetModule;
let challengeCounter = 0;

function challenge(label: string): string {
  challengeCounter += 1;
  return `Should we split the billing service out of the monolith? [${label} #${challengeCounter} ${Date.now()}]`;
}

async function setup(extraEnv: Record<string, string> = {}) {
  sandbox = await createSandbox(extraEnv);
  fake = installFakeOpenRouter();
  roundOne = await import("@/lib/council/round-one");
  budget = await import("@/lib/council/budget-guard");
}

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await sandbox.cleanup();
});

async function expectRoundError(promise: Promise<unknown>) {
  const error = await promise.then(
    () => {
      throw new Error("expected CouncilRoundError");
    },
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(roundOne.CouncilRoundError);
  return error as InstanceType<RoundOneModule["CouncilRoundError"]>;
}

describe("round-one: quorum", () => {
  beforeEach(async () => {
    await setup();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("5/5 roles answer -> round_one_completed with all roles, totals and a persisted snapshot", async () => {
    const text = challenge("5of5");
    const result = await roundOne.runIndependentRoundOne(text, "architecture");

    expect(result.status).toBe("round_one_completed");
    expect(result.round).toBe(1);
    expect(result.roles.map((r) => r.role.id)).toEqual([
      "chief_architect",
      "chief_critic",
      "independent_researcher",
      "chief_product",
      "chief_security",
    ]);
    expect(result.totals).toMatchObject({ rolesRequested: 5, rolesCompleted: 5, totalTokens: 750 });
    expect(result.totals.costUsd).toBeCloseTo(0.01, 10);
    expect(result.duplicateHit).toBe(false);
    expect(result.incrementalCostUsd).toBeCloseTo(0.01, 10);
    expect(result.roles[0].decision.recommendation).toBe(roundOnePayload("Chief Architect").recommendation);

    // Claude goes through the Messages API, the others through chat completions.
    expect(fake.calls.filter((c) => c.api === "messages").map((c) => c.model)).toEqual(["anthropic/claude-opus-5"]);
    expect(fake.calls.filter((c) => c.api === "chat")).toHaveLength(4);
    // Round 1 honours OPENROUTER_BASE_URL.
    expect(fake.calls.every((c) => c.url.startsWith("http://stub-openrouter.invalid/api/v1/"))).toBe(true);

    const snapshot = JSON.parse(
      await readFile(path.join(sandbox.dataDir, "council-executions", `${result.councilId}.json`), "utf8"),
    );
    expect(snapshot.status).toBe("completed");
    expect(budget.getBudgetStatus(result.councilId).spentUsd).toBeCloseTo(0.01, 10);
  });

  it("4/5 roles answer -> CouncilRoundError with 1 failure, cost of the 4 paid calls, no fallback for HTTP 500", async () => {
    fake.configure({ byModel: { "z-ai/glm-5.2": "error500" } });
    const error = await expectRoundError(roundOne.runIndependentRoundOne(challenge("4of5"), "architecture"));

    expect(error.failures).toHaveLength(1);
    expect(error.failures[0]).toMatchObject({
      roleId: "chief_security",
      model: "z-ai/glm-5.2",
      error: "[FAKE] Internal provider error",
    });
    expect(error.duplicateHit).toBe(false);
    expect(error.incrementalCostUsd).toBeCloseTo(0.008, 10);
    // 500 is not "transient": exactly one request per role, no fallback.
    expect(fake.calls).toHaveLength(5);

    const snapshot = JSON.parse(
      await readFile(path.join(sandbox.dataDir, "council-executions", `${error.councilId}.json`), "utf8"),
    );
    expect(snapshot.status).toBe("incomplete");
  });

  it("2/5 roles answer -> CouncilRoundError with 3 failures (every role is required, there is no partial quorum)", async () => {
    fake.configure({
      byModel: {
        "z-ai/glm-5.2": "error500",
        "moonshotai/kimi-k3": "badcontent",
        "google/gemini-3.1-pro-preview": "error401",
      },
    });
    const error = await expectRoundError(roundOne.runIndependentRoundOne(challenge("2of5"), "business"));
    expect(error.failures.map((f) => f.roleId).sort()).toEqual(["chief_product", "chief_security", "independent_researcher"]);
    expect(error.incrementalCostUsd).toBeCloseTo(0.004, 10);
    expect(error.message).toBe("Round 1 failed because 3 required Council role(s) did not complete.");
  });

  it("0/5 roles answer -> CouncilRoundError with 5 failures and zero cost", async () => {
    fake.configure({ default: "error500" });
    const error = await expectRoundError(roundOne.runIndependentRoundOne(challenge("0of5"), "security"));
    expect(error.failures).toHaveLength(5);
    expect(error.incrementalCostUsd).toBe(0);
  });

  it("missing OPENROUTER_API_KEY -> all 5 roles fail without any request", async () => {
    delete process.env.OPENROUTER_API_KEY;
    const error = await expectRoundError(roundOne.runIndependentRoundOne(challenge("nokey"), "architecture"));
    expect(error.failures).toHaveLength(5);
    expect(error.failures[0].error).toBe("OPENROUTER_API_KEY is not configured on the server.");
    expect(fake.calls).toHaveLength(0);
  });

  it("rejects an invalid challenge (shorter than 10 characters) before any request", async () => {
    await expect(roundOne.runIndependentRoundOne("too short", "architecture")).rejects.toThrow("Invalid Council challenge.");
    expect(fake.calls).toHaveLength(0);
  });
});

describe("round-one: model answers", () => {
  beforeEach(async () => {
    await setup();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  it("accepts JSON in a ```json block and JSON with text around it", async () => {
    const json = JSON.stringify(roundOnePayload("Chief Critic"));
    fake.configure({
      byModel: {
        "openai/gpt-5.6-sol-pro": { content: "```json\n" + json + "\n```" },
        "moonshotai/kimi-k3": { content: "Here is my answer:\n" + json + "\nThanks." },
      },
    });
    const result = await roundOne.runIndependentRoundOne(challenge("fenced"), "architecture");
    expect(result.roles).toHaveLength(5);
  });

  it("normalizes confidence: 85 -> 0.85, \"7/10\" -> 0.7, \"высокая\" -> 0.85, out of range -> 0.5", async () => {
    const base = roundOnePayload("x");
    fake.configure({
      byModel: {
        "openai/gpt-5.6-sol-pro": { content: JSON.stringify({ ...base, confidence: 85 }) },
        "moonshotai/kimi-k3": { content: JSON.stringify({ ...base, confidence: "7/10" }) },
        "google/gemini-3.1-pro-preview": { content: JSON.stringify({ ...base, confidence: { value: "высокая", rationale: "r" } }) },
        "z-ai/glm-5.2": { content: JSON.stringify({ ...base, confidence: 250 }) },
      },
    });
    const result = await roundOne.runIndependentRoundOne(challenge("confidence"), "architecture");
    const byId = Object.fromEntries(result.roles.map((r) => [r.role.id, r.decision.confidence.value]));
    expect(byId.chief_critic).toBeCloseTo(0.85, 10);
    expect(byId.independent_researcher).toBeCloseTo(0.7, 10);
    expect(byId.chief_product).toBeCloseTo(0.85, 10);
    expect(byId.chief_security).toBe(0.5);
  });

  it("an answer without recommendation/summary fails the role (not retried)", async () => {
    fake.configure({ byModel: { "openai/gpt-5.6-sol-pro": { content: JSON.stringify({ risks: [] }) } } });
    const error = await expectRoundError(roundOne.runIndependentRoundOne(challenge("norec"), "architecture"));
    expect(error.failures).toEqual([
      expect.objectContaining({ roleId: "chief_critic", error: "response.recommendation must contain readable text." }),
    ]);
    expect(fake.calls.filter((c) => c.model.startsWith("openai/"))).toHaveLength(1);
  });

  it("empty answer -> role fails with a readable 'not valid JSON' message", async () => {
    fake.configure({ byModel: { "openai/gpt-5.6-sol-pro": { content: "" } } });
    const error = await expectRoundError(roundOne.runIndependentRoundOne(challenge("empty"), "architecture"));
    expect(error.failures[0].error).toBe("The model response was not valid JSON. Preview: [empty response]");
  });

  it("Claude tool input of the wrong shape fails the Chief Architect role", async () => {
    fake.configure({ byModel: { "anthropic/claude-opus-5": "badcontent" } });
    const error = await expectRoundError(roundOne.runIndependentRoundOne(challenge("claudebad"), "architecture"));
    expect(error.failures.map((f) => f.roleId)).toEqual(["chief_architect"]);
  });
});

describe("round-one: fallback models", () => {
  beforeEach(async () => {
    await setup();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("429 on the primary -> one retry on the fallback model; requestedModel stays, usedModel is the fallback", async () => {
    fake.configure({ byModel: { "openai/gpt-5.6-sol-pro": "error429" } });
    const result = await roundOne.runIndependentRoundOne(challenge("fallback429"), "architecture");

    const critic = result.roles.find((r) => r.role.id === "chief_critic")!;
    expect(critic.role.requestedModel).toBe("openai/gpt-5.6-sol-pro");
    expect(critic.role.usedModel).toBe("openai/gpt-4o");
    expect(fake.calls.map((c) => c.model).filter((m) => m.startsWith("openai/"))).toEqual([
      "openai/gpt-5.6-sol-pro",
      "openai/gpt-4o",
    ]);
  }, 15_000);

  it("Claude 502 -> fallback openai/gpt-4.1 through chat completions", async () => {
    fake.configure({ byModel: { "anthropic/claude-opus-5": "error502" } });
    const result = await roundOne.runIndependentRoundOne(challenge("claude502"), "architecture");
    const architect = result.roles.find((r) => r.role.id === "chief_architect")!;
    expect(architect.role.usedModel).toBe("openai/gpt-4.1");
    const fallbackCall = fake.calls.find((c) => c.model === "openai/gpt-4.1")!;
    expect(fallbackCall.api).toBe("chat");
  }, 15_000);

  it("network error (TypeError) is retried on the fallback", async () => {
    fake.configure({ byModel: { "z-ai/glm-5.2": "network" } });
    const result = await roundOne.runIndependentRoundOne(challenge("network"), "architecture");
    expect(result.roles.find((r) => r.role.id === "chief_security")!.role.usedModel).toBe("google/gemini-2.5-flash");
  }, 15_000);

  it("primary AND fallback fail -> the role fails after exactly 2 requests", async () => {
    fake.configure({ byModel: { "z-ai/glm-5.2": "error429", "google/gemini-2.5-flash": "error429" } });
    const error = await expectRoundError(roundOne.runIndependentRoundOne(challenge("bothfail"), "architecture"));
    expect(error.failures.map((f) => f.roleId)).toEqual(["chief_security"]);
    expect(fake.calls.filter((c) => c.model === "z-ai/glm-5.2" || c.model === "google/gemini-2.5-flash")).toHaveLength(2);
  }, 15_000);

  it("401/402/403 are fatal: no retry, no fallback", async () => {
    fake.configure({ byModel: { "openai/gpt-5.6-sol-pro": "error401" } });
    const error = await expectRoundError(roundOne.runIndependentRoundOne(challenge("fatal401"), "architecture"));
    expect(error.failures[0]).toMatchObject({ roleId: "chief_critic", error: "[FAKE] No auth credentials found" });
    expect(fake.calls.filter((c) => c.model.startsWith("openai/"))).toHaveLength(1);
  });

  it("a model without a fallback is retried on the same model", async () => {
    await sandbox.cleanup();
    await setup({ COUNCIL_MODEL_CHIEF_CRITIC: "openai/gpt-4o-mini" });
    let attempts = 0;
    fake.configure({
      byModel: {
        "openai/gpt-4o-mini": () => {
          attempts += 1;
          return attempts === 1 ? "error429" : "ok";
        },
      },
    });
    const result = await roundOne.runIndependentRoundOne(challenge("nofallback"), "architecture");
    expect(result.roles.find((r) => r.role.id === "chief_critic")!.role.usedModel).toBe("openai/gpt-4o-mini");
    expect(attempts).toBe(2);
  }, 15_000);
});

describe("round-one: duplicates and retry", () => {
  beforeEach(async () => {
    await setup();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("an identical second run is served from the snapshot: duplicateHit, zero cost, no new requests", async () => {
    const text = challenge("dup");
    const first = await roundOne.runIndependentRoundOne(text, "architecture");
    const callsAfterFirst = fake.calls.length;

    const second = await roundOne.runIndependentRoundOne(`  ${text}  `, "architecture");
    expect(second.duplicateHit).toBe(true);
    expect(second.incrementalCostUsd).toBe(0);
    expect(second.councilId).toBe(first.councilId);
    expect(second.roles).toHaveLength(5);
    expect(fake.calls.length).toBe(callsAfterFirst);
  });

  it("two identical runs started in parallel make only one set of 5 paid requests", async () => {
    const text = challenge("parallel");
    const results = await Promise.allSettled([
      roundOne.runIndependentRoundOne(text, "architecture"),
      roundOne.runIndependentRoundOne(text, "architecture"),
    ]);
    expect(fake.calls).toHaveLength(5);
    expect(results.some((r) => r.status === "fulfilled")).toBe(true);
    for (const r of results) {
      if (r.status === "rejected") {
        expect(r.reason).toBeInstanceOf(roundOne.CouncilExecutionInProgressError);
      }
    }
  });

  it("re-running an identical FAILED input does not call models again; it re-throws the stored failure", async () => {
    const text = challenge("failed-dup");
    fake.configure({ byModel: { "z-ai/glm-5.2": "error500" } });
    await expectRoundError(roundOne.runIndependentRoundOne(text, "architecture"));
    fake.configure({});
    const callsBefore = fake.calls.length;

    const error = await expectRoundError(roundOne.runIndependentRoundOne(text, "architecture"));
    expect(error.duplicateHit).toBe(true);
    expect(error.failures.map((f) => f.roleId)).toEqual(["chief_security"]);
    expect(fake.calls.length).toBe(callsBefore);
  });

  it("retryFailedRoundOneRoles re-runs only the failed role and completes the council", async () => {
    const text = challenge("retry");
    fake.configure({ byModel: { "z-ai/glm-5.2": "error500" } });
    const error = await expectRoundError(roundOne.runIndependentRoundOne(text, "architecture"));
    fake.configure({});
    const callsBefore = fake.calls.length;

    const result = await roundOne.retryFailedRoundOneRoles(error.councilId);
    expect(result.roles).toHaveLength(5);
    expect(fake.calls.slice(callsBefore).map((c) => c.model)).toEqual(["z-ai/glm-5.2"]);

    // Completed council: retry is a no-op that returns the stored result.
    const again = await roundOne.retryFailedRoundOneRoles(error.councilId);
    expect(again.roles).toHaveLength(5);
    expect(fake.calls.length).toBe(callsBefore + 1);
  });

  it("retryFailedRoundOneRoles: unknown councilId -> 'snapshot not found'", async () => {
    await expect(roundOne.retryFailedRoundOneRoles("council-does-not-exist-123")).rejects.toThrow(
      "Council execution snapshot not found.",
    );
  });

  it("retry that fails again -> CouncilRoundError, snapshot stays incomplete", async () => {
    const text = challenge("retry-fails");
    fake.configure({ byModel: { "z-ai/glm-5.2": "error500" } });
    const error = await expectRoundError(roundOne.runIndependentRoundOne(text, "architecture"));
    const retryError = await expectRoundError(roundOne.retryFailedRoundOneRoles(error.councilId));
    expect(retryError.failures.map((f) => f.roleId)).toEqual(["chief_security"]);
    const snapshot = JSON.parse(
      await readFile(path.join(sandbox.dataDir, "council-executions", `${error.councilId}.json`), "utf8"),
    );
    expect(snapshot.status).toBe("incomplete");
  });

  // БЫЛ ДЕФЕКТ (исправлен в fix-engine): round-one.ts:2388-2464 (retryFailedRoundOneRoles)
  // calls callRoleModel without assertBudgetAvailable() and without
  // recordSpend(). Retries are paid calls that bypass the hard budget stop
  // and are not counted in it. (Round 2 retry does check the budget.)
  it("ИСПРАВЛЕНО (fix-engine): retry makes no paid request once the council budget is exhausted", async () => {
    const text = challenge("retry-budget");
    fake.configure({ byModel: { "z-ai/glm-5.2": "error500" } });
    const error = await expectRoundError(roundOne.runIndependentRoundOne(text, "architecture"));
    fake.configure({});

    // Exhaust the budget of this council.
    await budget.recordSpend(error.councilId, 1000);
    expect(() => budget.reserveBudgetSlot(error.councilId)).toThrow(budget.BudgetExceededError);

    const callsBefore = fake.calls.length;
    await roundOne.retryFailedRoundOneRoles(error.councilId).catch(() => undefined);
    expect(fake.calls.length).toBe(callsBefore);
  });
});
