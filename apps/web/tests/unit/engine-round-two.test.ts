// lib/council/round-two.ts — when Round 2 runs (depending on the
// semantic-comparator result), quorum, duplicates, retry and parsing.

import { readFile } from "node:fs/promises";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { installFakeOpenRouter, roundTwoPayload, type FakeOpenRouter } from "./helpers/fake-openrouter";
import { makeComparison, makeRoundOne } from "./helpers/fixtures";
import { createSandbox, type Sandbox } from "./helpers/sandbox";

type RoundTwoModule = typeof import("@/lib/council/round-two");
type BudgetModule = typeof import("@/lib/council/budget-guard");

let sandbox: Sandbox;
let fake: FakeOpenRouter;
let roundTwo: RoundTwoModule;
let budget: BudgetModule;

beforeEach(async () => {
  sandbox = await createSandbox();
  fake = installFakeOpenRouter();
  roundTwo = await import("@/lib/council/round-two");
  budget = await import("@/lib/council/budget-guard");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await sandbox.cleanup();
});

async function expectRoundTwoError(promise: Promise<unknown>) {
  const error = await promise.then(
    () => {
      throw new Error("expected RoundTwoError");
    },
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(roundTwo.RoundTwoError);
  return error as InstanceType<RoundTwoModule["RoundTwoError"]>;
}

const comparisonParts = {
  disagreement: makeComparison().disagreements,
  question: ["What budget is available?"],
};

describe("round-two: when it runs (comparator result)", () => {
  it("disagreements AND unresolved questions -> runs 5 roles", async () => {
    const result = await roundTwo.runRoundTwo(makeRoundOne(), makeComparison());
    expect(result.roles).toHaveLength(5);
    expect(fake.callsFor("round2")).toHaveLength(5);
  });

  it("only disagreements (no questions) -> runs", async () => {
    await roundTwo.runRoundTwo(makeRoundOne(), makeComparison({ unresolvedQuestions: [] }));
    expect(fake.callsFor("round2")).toHaveLength(5);
  });

  it("only unresolved questions (no disagreements) -> runs", async () => {
    await roundTwo.runRoundTwo(makeRoundOne(), makeComparison({ disagreements: [] }));
    expect(fake.callsFor("round2")).toHaveLength(5);
  });

  it("the roundTwoRequired flag is ignored: false + disagreements -> still runs", async () => {
    await roundTwo.runRoundTwo(makeRoundOne(), makeComparison({ roundTwoRequired: false }));
    expect(fake.callsFor("round2")).toHaveLength(5);
  });

  // fix-engine (defect 1): instead of throwing "Round 2 is not required."
  // a free "skipped" Round 2 is returned: no requests, every role keeps its
  // Round 1 position.
  it("no disagreements and no questions -> skipped Round 2 without requests, even if roundTwoRequired=true", async () => {
    const r1 = makeRoundOne();
    const result = await roundTwo.runRoundTwo(
      r1,
      makeComparison({ disagreements: [], unresolvedQuestions: [], roundTwoRequired: true }),
    );
    expect(fake.calls).toHaveLength(0);
    expect(result).toMatchObject({ status: "round_two_completed", skipped: true, incrementalCostUsd: 0 });
    expect(result.totals).toMatchObject({ rolesRequested: 5, rolesCompleted: 5, costUsd: 0, totalTokens: 0 });
    for (const [index, role] of result.roles.entries()) {
      expect(role.role.id).toBe(r1.roles[index].role.id);
      expect(role.decision.stance).toBe("maintain");
      expect(role.decision.answer).toBe(r1.roles[index].decision.recommendation);
      expect(role.telemetry.costUsd).toBe(0);
    }
    expect(budget.getBudgetStatus(r1.councilId).spentUsd).toBe(0);
  });

  // БЫЛ ДЕФЕКТ (исправлен в fix-engine): round-two.ts:1457-1466 throws "Round 2 is not
  // required." when the comparator found full agreement. But app/page.tsx
  // (runRoundTwoAndFinalize, comment at ~1386) now calls Round 2
  // unconditionally because /api/council/finalize hard-requires a 5-role
  // Round 2 (finalize/route.ts ~498). Result: when all experts agree, the
  // round-two route answers 500 and the user never gets a Decision Card.
  it("ИСПРАВЛЕНО (fix-engine): full agreement still yields a Round 2 result the chair can finalize", async () => {
    const result = await roundTwo.runRoundTwo(
      makeRoundOne(),
      makeComparison({ disagreements: [], unresolvedQuestions: [], roundTwoRequired: false }),
    );
    expect(result.roles).toHaveLength(5);
  });

  // fix-engine (defect 16): the message now says what the code really
  // requires (all 5), see the next test.
  it("fewer than 5 Round 1 roles (2) -> 'requires all 5'", async () => {
    await expect(roundTwo.runRoundTwo(makeRoundOne({}, 2), makeComparison())).rejects.toThrow(
      "Round 2 requires all 5 completed Round 1 roles.",
    );
  });

  // БЫЛ ДЕФЕКТ (исправлен в fix-engine) (низкий): round-two.ts:1450 and
  // app/api/council/round-two/route.ts:39 allow 3-4 Round 1 roles ("At least
  // 3 of 5"), but createRoundTwoExecutionSnapshot
  // (round-two-execution-store.ts:473) demands exactly 5, and every role
  // needs its own Round 1 answer (round-two.ts:793). The "3 of 5" quorum is
  // dead code with a misleading message.
  // Fixed by making the message match the code (not by adding a 3-of-5
  // quorum): Round 1 never returns a partial result, the snapshot, the chair
  // and the history all need 5 roles. 4 roles -> clear refusal, no requests.
  it("ИСПРАВЛЕНО (fix-engine): 4 of 5 Round 1 roles -> clear 'requires all 5' refusal, no requests", async () => {
    await expect(roundTwo.runRoundTwo(makeRoundOne({}, 4), makeComparison())).rejects.toThrow(
      "Round 2 requires all 5 completed Round 1 roles.",
    );
    expect(fake.calls).toHaveLength(0);
  });
});

describe("round-two: execution", () => {
  it("5/5 -> round_two_completed, totals, Claude via Messages API, snapshot persisted, budget charged", async () => {
    const r1 = makeRoundOne();
    const result = await roundTwo.runRoundTwo(r1, makeComparison());

    expect(result).toMatchObject({ status: "round_two_completed", round: 2, councilId: r1.councilId, duplicateHit: false });
    expect(result.totals).toMatchObject({ rolesRequested: 5, rolesCompleted: 5, totalTokens: 750 });
    expect(result.incrementalCostUsd).toBeCloseTo(0.01, 10);
    expect(result.roles[0].decision).toEqual(roundTwoPayload("Chief Architect"));
    expect(fake.calls.filter((c) => c.api === "messages").map((c) => c.model)).toEqual(["anthropic/claude-opus-5"]);

    // Every role receives only its own Round 1 position plus the comparison.
    const userJson = JSON.parse(String((fake.calls.find((c) => c.model === "openai/gpt-5.6-sol-pro")!.body.messages as Array<{ content: string }>)[1].content));
    expect(userJson.role.id).toBe("chief_critic");
    expect(userJson.disputedPoints).toEqual(comparisonParts.disagreement);
    expect(userJson.unresolvedQuestions).toEqual(comparisonParts.question);

    const snapshot = JSON.parse(
      await readFile(path.join(sandbox.dataDir, "council-executions", `${r1.councilId}.round-two.json`), "utf8"),
    );
    expect(snapshot.status).toBe("completed");
    expect(budget.getBudgetStatus(r1.councilId).spentUsd).toBeCloseTo(0.01, 10);
  });

  it("one role fails (HTTP 500) -> RoundTwoError with 1 failure and the cost of 4; Round 2 has no automatic fallback", async () => {
    fake.configure({ byModel: { "z-ai/glm-5.2": "error500" } });
    const error = await expectRoundTwoError(roundTwo.runRoundTwo(makeRoundOne(), makeComparison()));
    expect(error.failures).toEqual([expect.objectContaining({ roleId: "chief_security", error: "[FAKE] Internal provider error" })]);
    expect(error.incrementalCostUsd).toBeCloseTo(0.008, 10);
    expect(fake.calls).toHaveLength(5);
  });

  it("identical second call -> duplicateHit, zero cost, no requests", async () => {
    const r1 = makeRoundOne();
    const comparison = makeComparison();
    await roundTwo.runRoundTwo(r1, comparison);
    const second = await roundTwo.runRoundTwo(r1, comparison);
    expect(second.duplicateHit).toBe(true);
    expect(second.incrementalCostUsd).toBe(0);
    expect(fake.calls).toHaveLength(5);
  });

  it("same councilId with a DIFFERENT comparison -> refused (immutable input)", async () => {
    const r1 = makeRoundOne();
    await roundTwo.runRoundTwo(r1, makeComparison());
    await expect(roundTwo.runRoundTwo(r1, makeComparison({ summary: "changed" }))).rejects.toThrow(
      "Round 2 execution already belongs to another immutable input.",
    );
  });

  it("identical call after a failure -> stored RoundTwoError (duplicateHit), no requests", async () => {
    fake.configure({ byModel: { "z-ai/glm-5.2": "error500" } });
    const r1 = makeRoundOne();
    const comparison = makeComparison();
    await expectRoundTwoError(roundTwo.runRoundTwo(r1, comparison));
    const error = await expectRoundTwoError(roundTwo.runRoundTwo(r1, comparison));
    expect(error.duplicateHit).toBe(true);
    expect(fake.calls).toHaveLength(5);
  });

  it("budget exhausted -> roles fail with BudgetExceededError and no request is made", async () => {
    const r1 = makeRoundOne();
    await budget.recordSpend(r1.councilId, 1000);
    const error = await expectRoundTwoError(roundTwo.runRoundTwo(r1, makeComparison()));
    expect(error.failures).toHaveLength(5);
    expect(error.failures[0].error).toContain("exceeded budget");
    expect(fake.calls).toHaveLength(0);
  });
});

describe("round-two: retry", () => {
  it("retries only the failed role and charges the budget (model WITHOUT a fallback: openai/gpt-4o-mini)", async () => {
    await sandbox.cleanup();
    sandbox = await createSandbox({ COUNCIL_MODEL_CHIEF_SECURITY: "openai/gpt-4o-mini" });
    fake = installFakeOpenRouter({ byModel: { "openai/gpt-4o-mini": "error500" } });
    roundTwo = await import("@/lib/council/round-two");
    budget = await import("@/lib/council/budget-guard");

    const r1 = makeRoundOne();
    // Round 1 fixture says z-ai/glm-5.2 for chief_security; Round 2 uses the registry model.
    await expectRoundTwoError(roundTwo.runRoundTwo(r1, makeComparison()));
    fake.configure({});
    const callsBefore = fake.calls.length;

    const result = await roundTwo.retryFailedRoundTwoRoles(r1.councilId);
    expect(result.roles).toHaveLength(5);
    expect(fake.calls.slice(callsBefore).map((c) => c.model)).toEqual(["openai/gpt-4o-mini"]);
    // 5 paid answers x $0.002 + the $0.03 reservation of the FAILED call,
    // which is never released (conservative by design of budget-guard).
    expect(budget.getBudgetStatus(r1.councilId).spentUsd).toBeCloseTo(0.04, 10);
  });

  // БЫЛ ДЕФЕКТ (исправлен в fix-engine): round-two.ts:1910-1915 retries a failed role on its
  // FALLBACK model, so result.role.requestedModel = fallback; then
  // saveRoundTwoRoleSuccess (round-two-execution-store.ts:716-722) rejects it:
  // "Round 2 requested model does not match the immutable snapshot." The paid
  // fallback answer is thrown away and the role is marked failed again. All 5
  // default models have a fallback, so Round 2 retry can never succeed with
  // the default configuration.
  it("ИСПРАВЛЕНО (fix-engine): retries only failed roles, on the FALLBACK model, and completes Round 2", async () => {
    fake.configure({ byModel: { "z-ai/glm-5.2": "error500" } });
    const r1 = makeRoundOne();
    await expectRoundTwoError(roundTwo.runRoundTwo(r1, makeComparison()));
    const callsBefore = fake.calls.length;

    const result = await roundTwo.retryFailedRoundTwoRoles(r1.councilId);
    expect(result.roles).toHaveLength(5);
    expect(fake.calls.slice(callsBefore).map((c) => c.model)).toEqual(["google/gemini-2.5-flash"]);
    // 5 paid answers x $0.002 + the $0.03 reservation of the failed first
    // call, which budget-guard never releases (same as the test above; the
    // original 0.01 here ignored that reservation).
    expect(budget.getBudgetStatus(r1.councilId).spentUsd).toBeCloseTo(0.04, 10);
    const chiefSecurity = result.roles.find((r) => r.role.id === "chief_security")!;
    expect(chiefSecurity.role.requestedModel).toBe("google/gemini-2.5-flash");
  });

  it("retry when the budget is exhausted -> no request, RoundTwoError", async () => {
    fake.configure({ byModel: { "z-ai/glm-5.2": "error500" } });
    const r1 = makeRoundOne();
    await expectRoundTwoError(roundTwo.runRoundTwo(r1, makeComparison()));
    await budget.recordSpend(r1.councilId, 1000);
    const callsBefore = fake.calls.length;
    await expectRoundTwoError(roundTwo.retryFailedRoundTwoRoles(r1.councilId));
    expect(fake.calls.length).toBe(callsBefore);
  });

  it("retry of a completed Round 2 returns it; unknown councilId -> 'snapshot not found'", async () => {
    const r1 = makeRoundOne();
    await roundTwo.runRoundTwo(r1, makeComparison());
    const again = await roundTwo.retryFailedRoundTwoRoles(r1.councilId);
    expect(again.roles).toHaveLength(5);
    await expect(roundTwo.retryFailedRoundTwoRoles("council-missing-0001")).rejects.toThrow("Round 2 execution snapshot not found.");
  });
});

describe("round-two: parsing model answers", () => {
  async function decisionFor(content: unknown) {
    fake.configure({ byModel: { "openai/gpt-5.6-sol-pro": { content } } });
    const result = await roundTwo.runRoundTwo(makeRoundOne(), makeComparison());
    return result.roles.find((r) => r.role.id === "chief_critic")!.decision;
  }

  it("accepts JSON in a ```json block", async () => {
    const decision = await decisionFor("```json\n" + JSON.stringify(roundTwoPayload("Chief Critic")) + "\n```");
    expect(decision.stance).toBe("partially_revise");
  });

  it("accepts a nested { roundTwoDecision: {...} } and snake_case keys", async () => {
    const decision = await decisionFor(
      JSON.stringify({ roundTwoDecision: { stance: "maintain", answer: "A", proposed_resolution: "R", confidence: "85%" } }),
    );
    expect(decision).toMatchObject({ stance: "maintain", answer: "A", proposedResolution: "R" });
    expect(decision.confidence).toBeCloseTo(0.85, 10);
  });

  it("confidence: 'high' -> 0.85, '3/4' -> 0.75, 300 -> 0.5 (fallback)", async () => {
    expect((await decisionFor(JSON.stringify({ answer: "a", confidence: "high" }))).confidence).toBe(0.85);
    expect((await decisionFor(JSON.stringify({ answer: "a", confidence: "3/4" }))).confidence).toBe(0.75);
    expect((await decisionFor(JSON.stringify({ answer: "a", confidence: 300 }))).confidence).toBe(0.5);
  });

  it("truncated JSON -> that role fails", async () => {
    const json = JSON.stringify(roundTwoPayload("Chief Critic"));
    fake.configure({ byModel: { "openai/gpt-5.6-sol-pro": { content: json.slice(0, 40) } } });
    const error = await expectRoundTwoError(roundTwo.runRoundTwo(makeRoundOne(), makeComparison()));
    expect(error.failures.map((f) => f.roleId)).toEqual(["chief_critic"]);
  });

  it("empty answer -> that role fails", async () => {
    fake.configure({ byModel: { "openai/gpt-5.6-sol-pro": { content: "" } } });
    const error = await expectRoundTwoError(roundTwo.runRoundTwo(makeRoundOne(), makeComparison()));
    expect(error.failures.map((f) => f.roleId)).toEqual(["chief_critic"]);
  });

  // БЫЛ ДЕФЕКТ (исправлен в fix-engine): round-two.ts:641-644 — an answer with none of the
  // expected fields ("{}", or Claude's tool input of the wrong shape) is
  // accepted as a successful, paid Round 2 position with the invented text
  // "The role supplied a structured Round 2 position." and stance "maintain".
  // The user sees a placeholder as the expert's opinion.
  it("ИСПРАВЛЕНО (fix-engine): an answer without answer/stance ({}) fails the role instead of inventing a placeholder", async () => {
    fake.configure({ byModel: { "openai/gpt-5.6-sol-pro": { content: "{}" } } });
    await expectRoundTwoError(roundTwo.runRoundTwo(makeRoundOne(), makeComparison()));
  });

  // БЫЛ ДЕФЕКТ (исправлен в fix-engine) (низкий): round-two.ts:677-684 — stance is detected by
  // substring, so a negation flips it: "maintain, no need to revise" ->
  // "revise"; "не изменять позицию" -> "revise".
  it("ИСПРАВЛЕНО (fix-engine): 'maintain, no need to revise' is read as maintain", async () => {
    const decision = await decisionFor(JSON.stringify({ answer: "a", stance: "maintain, no need to revise" }));
    expect(decision.stance).toBe("maintain");
  });

  // Was a known defect from foundation, fixed in fix-engine: URL is hard-coded.
  it("ИСПРАВЛЕНО (fix-engine, foundation): honours OPENROUTER_BASE_URL", async () => {
    await roundTwo.runRoundTwo(makeRoundOne(), makeComparison());
    expect(fake.calls.every((c) => c.url.startsWith("http://stub-openrouter.invalid/api/v1/"))).toBe(true);
  });
});
