// speed-skip: Round 2 is skipped (free, no model request) when the comparator agreement is at or
// above COUNCIL_ROUND2_SKIP_AGREEMENT (default 80 %) and nobody is "against" (no "critical"
// disagreement). The final decision then says "Эксперты согласились, спор не понадобился."
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_ROUND_TWO_SKIP_AGREEMENT_PERCENT,
  ROUND_TWO_SKIPPED_NOTE,
  agreementPercent,
  parseRoundTwoSkipAgreement,
  shouldSkipRoundTwo,
} from "@/lib/council/round-two-skip";

import { installFakeOpenRouter, type FakeOpenRouter } from "./helpers/fake-openrouter";
import { makeComparison, makeRoundOne } from "./helpers/fixtures";
import { createSandbox, type Sandbox } from "./helpers/sandbox";

const critical = (overallAgreement: number) =>
  makeComparison({
    overallAgreement,
    disagreements: makeComparison().disagreements.map((item) => ({ ...item, criticality: "critical" as const })),
  });

describe("COUNCIL_ROUND2_SKIP_AGREEMENT parsing", () => {
  it("unset, empty, not a number, negative or above 100 -> default 80", () => {
    expect(DEFAULT_ROUND_TWO_SKIP_AGREEMENT_PERCENT).toBe(80);
    for (const raw of [undefined, null, "", "  ", "abc", "80abc", "-5", "150", "100.5", "1e2", "NaN", "%"]) {
      expect(parseRoundTwoSkipAgreement(raw), String(raw)).toBe(80);
    }
  });

  it("percent: '80', ' 85 ', '85.5', '90%', '100', '0.5%'", () => {
    expect(parseRoundTwoSkipAgreement("80")).toBe(80);
    expect(parseRoundTwoSkipAgreement(" 85 ")).toBe(85);
    expect(parseRoundTwoSkipAgreement("85.5")).toBe(85.5);
    expect(parseRoundTwoSkipAgreement("90%")).toBe(90);
    expect(parseRoundTwoSkipAgreement("100")).toBe(100);
    expect(parseRoundTwoSkipAgreement("0.5%")).toBe(0.5);
  });

  it("fraction from 0 to 1 without '%': '0.8' -> 80, '0,85' -> 85, '1' -> 100, '0' -> 0", () => {
    expect(parseRoundTwoSkipAgreement("0.8")).toBeCloseTo(80);
    expect(parseRoundTwoSkipAgreement("0,85")).toBeCloseTo(85);
    expect(parseRoundTwoSkipAgreement("1")).toBe(100);
    expect(parseRoundTwoSkipAgreement("0")).toBe(0);
  });

  it("comparator agreement: 0..1 is a fraction, a model answer in percent is read as percent", () => {
    expect(agreementPercent(0.85)).toBeCloseTo(85);
    expect(agreementPercent(85)).toBe(85);
    expect(agreementPercent(250)).toBe(100);
    expect(agreementPercent(-1)).toBe(0);
    expect(agreementPercent(Number.NaN)).toBe(0);
  });
});

describe("shouldSkipRoundTwo (threshold 80)", () => {
  it("below the threshold (79 %) -> Round 2 runs", () => {
    expect(shouldSkipRoundTwo(makeComparison({ overallAgreement: 0.79 }), 80)).toBe(false);
  });

  it("equal to the threshold (80 %) -> skipped", () => {
    expect(shouldSkipRoundTwo(makeComparison({ overallAgreement: 0.8 }), 80)).toBe(true);
  });

  it("above the threshold (85 %, the owner's live case) -> skipped, even with 'important' disagreements and open questions", () => {
    const comparison = makeComparison({ overallAgreement: 0.85 });
    expect(comparison.disagreements[0].criticality).toBe("important");
    expect(comparison.unresolvedQuestions.length).toBeGreaterThan(0);
    expect(shouldSkipRoundTwo(comparison, 80)).toBe(true);
  });

  it("an 'against' position (critical disagreement) at high agreement (95 %, 100 %) -> Round 2 runs", () => {
    expect(shouldSkipRoundTwo(critical(0.95), 80)).toBe(false);
    expect(shouldSkipRoundTwo(critical(1), 80)).toBe(false);
  });

  it("'optional' disagreements do not block the skip", () => {
    const optional = makeComparison({
      overallAgreement: 0.9,
      disagreements: makeComparison().disagreements.map((item) => ({ ...item, criticality: "optional" as const })),
    });
    expect(shouldSkipRoundTwo(optional, 80)).toBe(true);
  });

  it("nothing to argue about (no disagreements, no questions) -> skipped at any agreement (fix-engine rule kept)", () => {
    expect(
      shouldSkipRoundTwo(makeComparison({ overallAgreement: 0, disagreements: [], unresolvedQuestions: [] }), 80),
    ).toBe(true);
  });

  it("threshold 100 -> only full agreement skips", () => {
    expect(shouldSkipRoundTwo(makeComparison({ overallAgreement: 0.99 }), 100)).toBe(false);
    expect(shouldSkipRoundTwo(makeComparison({ overallAgreement: 1 }), 100)).toBe(true);
  });
});

let sandbox: Sandbox | undefined;
let fake: FakeOpenRouter;

async function setUp(env: Record<string, string> = {}) {
  sandbox = await createSandbox(env);
  fake = installFakeOpenRouter();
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

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("http://council.test/api", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

async function json(response: Response) {
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

describe("runRoundTwo with the threshold (engine, fake OpenRouter)", () => {
  it("85 % (default threshold 80) -> skipped: $0, no request, budget untouched, roles keep Round 1", async () => {
    await setUp();
    const roundTwo = await import("@/lib/council/round-two");
    const budget = await import("@/lib/council/budget-guard");
    const r1 = makeRoundOne();

    const result = await roundTwo.runRoundTwo(r1, makeComparison({ overallAgreement: 0.85 }));

    expect(fake.calls).toHaveLength(0);
    expect(result).toMatchObject({ status: "round_two_completed", skipped: true, incrementalCostUsd: 0, durationMs: 0 });
    expect(result.totals).toMatchObject({ rolesCompleted: 5, costUsd: 0, totalTokens: 0 });
    expect(result.roles.map((role) => role.decision.stance)).toEqual(Array(5).fill("maintain"));
    expect(budget.getBudgetStatus(r1.councilId).spentUsd).toBe(0);
  });

  it("79 % -> Round 2 runs (5 requests)", async () => {
    await setUp();
    const roundTwo = await import("@/lib/council/round-two");
    const result = await roundTwo.runRoundTwo(makeRoundOne(), makeComparison({ overallAgreement: 0.79 }));
    expect(result.skipped).toBeUndefined();
    expect(fake.callsFor("round2")).toHaveLength(5);
  });

  it("95 % with an 'against' position (critical) -> Round 2 runs (5 requests)", async () => {
    await setUp();
    const roundTwo = await import("@/lib/council/round-two");
    await roundTwo.runRoundTwo(makeRoundOne(), critical(0.95));
    expect(fake.callsFor("round2")).toHaveLength(5);
  });

  it("COUNCIL_ROUND2_SKIP_AGREEMENT=90 -> 85 % runs Round 2; '0.85' -> 85 % is skipped", async () => {
    await setUp({ COUNCIL_ROUND2_SKIP_AGREEMENT: "90" });
    let roundTwo = await import("@/lib/council/round-two");
    await roundTwo.runRoundTwo(makeRoundOne(), makeComparison({ overallAgreement: 0.85 }));
    expect(fake.callsFor("round2")).toHaveLength(5);
    await sandbox!.cleanup();

    await setUp({ COUNCIL_ROUND2_SKIP_AGREEMENT: "0.85" });
    roundTwo = await import("@/lib/council/round-two");
    const result = await roundTwo.runRoundTwo(makeRoundOne(), makeComparison({ overallAgreement: 0.85 }));
    expect(result.skipped).toBe(true);
    expect(fake.calls).toHaveLength(0);
  });

  it("invalid COUNCIL_ROUND2_SKIP_AGREEMENT ('abc') -> default 80: 85 % skipped, 79 % runs", async () => {
    await setUp({ COUNCIL_ROUND2_SKIP_AGREEMENT: "abc" });
    const roundTwo = await import("@/lib/council/round-two");
    expect((await roundTwo.runRoundTwo(makeRoundOne(), makeComparison({ overallAgreement: 0.85 }))).skipped).toBe(true);
    expect(fake.calls).toHaveLength(0);
    await roundTwo.runRoundTwo(makeRoundOne({ councilId: "speed-skip-79" }), makeComparison({ overallAgreement: 0.79 }));
    expect(fake.callsFor("round2")).toHaveLength(5);
  });
});

describe("final decision after a skipped Round 2", () => {
  it("owner mode: route round-two skips ($0, no request), finalize -> roundTwoSkipped, 1 round, chair told", async () => {
    await setUp();
    const roundTwoRoute = await import("@/app/api/council/round-two/route");
    const finalize = await import("@/app/api/council/finalize/route");
    const r1 = makeRoundOne();
    const comparison = makeComparison({ overallAgreement: 0.85 });

    const r2 = await json(await roundTwoRoute.POST(post({ roundOne: r1, comparison })));
    expect(r2.status).toBe(200);
    expect(r2.body).toMatchObject({ status: "round_two_completed", incrementalCostUsd: 0, duplicateHit: false });
    const roundTwo = r2.body.roundTwo as { skipped: boolean; totals: { costUsd: number } };
    expect(roundTwo.skipped).toBe(true);
    expect(roundTwo.totals.costUsd).toBe(0);
    expect(fake.calls).toHaveLength(0);

    const final = await json(await finalize.POST(post({ roundOne: r1, comparison, roundTwo })));
    expect(final.status).toBe(200);
    const card = final.body.decisionCard as {
      roundTwoSkipped: boolean;
      execution: { roundsUsed: number; providerCostUsd: number };
    };
    expect(card.roundTwoSkipped).toBe(true);
    expect(card.execution.roundsUsed).toBe(1);
    expect(fake.callsFor("final")).toHaveLength(1);
    expect(fake.calls).toHaveLength(1);
    const chairInput = JSON.stringify(fake.callsFor("final")[0].body);
    expect(chairInput).toContain("Round 2 was skipped");
  });

  it("a normal Round 2 -> roundTwoSkipped false, 2 rounds, chair input without the skip note", async () => {
    await setUp();
    const synth = await import("@/lib/council/final-synthesizer");
    const { makeRoundTwo } = await import("./helpers/fixtures");
    const r1 = makeRoundOne();
    const card = await synth.synthesizeFinalDecision(r1, makeComparison(), makeRoundTwo(r1.councilId));
    expect(card.roundTwoSkipped).toBe(false);
    expect(card.execution.roundsUsed).toBe(2);
    expect(JSON.stringify(fake.callsFor("final")[0].body)).not.toContain("Round 2 was skipped");
  });

  it("byok mode: the skip works with the visitor key, no request at all", async () => {
    await setUp({ COUNCIL_MODE: "byok" });
    const roundTwoRoute = await import("@/app/api/council/round-two/route");
    const r2 = await json(
      await roundTwoRoute.POST(
        post(
          { roundOne: makeRoundOne(), comparison: makeComparison({ overallAgreement: 0.9 }) },
          { "x-openrouter-key": "sk-or-v1-speed-skip-visitor" },
        ),
      ),
    );
    expect(r2.status).toBe(200);
    expect((r2.body.roundTwo as { skipped: boolean }).skipped).toBe(true);
    expect(r2.body.incrementalCostUsd).toBe(0);
    expect(fake.calls).toHaveLength(0);
  });

  it("history keeps the flag; Markdown export carries the phrase", async () => {
    await setUp();
    const { normalizeStoredDecisionCard } = await import("@/lib/cases/run-decision");
    const { buildDecisionMarkdown } = await import("@/components/council/lib/decision-markdown");
    const stored = {
      recommendation: { summary: "Pilot first", rationale: [] },
      roundTwoSkipped: true,
      execution: { roundsUsed: 1 },
    };
    const card = normalizeStoredDecisionCard(stored)!;
    expect(card.roundTwoSkipped).toBe(true);
    expect(normalizeStoredDecisionCard({ recommendation: { summary: "Old" } })!.roundTwoSkipped).toBe(false);
    expect(buildDecisionMarkdown(card, { roundsUsed: 1, costUsd: 0, confidencePercent: 80 })).toContain(
      ROUND_TWO_SKIPPED_NOTE,
    );
    expect(ROUND_TWO_SKIPPED_NOTE).toBe("Эксперты согласились, спор не понадобился.");
  });
});
