// lib/council/final-synthesizer.ts — the chair: one request, the answer is
// parsed into a Decision Card. fetch is faked (helpers/fake-openrouter.ts).

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { finalPayload, installFakeOpenRouter, type FakeOpenRouter } from "./helpers/fake-openrouter";
import { makeComparison, makeRoundOne, makeRoundTwo } from "./helpers/fixtures";
import { createSandbox, type Sandbox } from "./helpers/sandbox";

type SynthModule = typeof import("@/lib/council/final-synthesizer");

let sandbox: Sandbox;
let fake: FakeOpenRouter;
let synth: SynthModule;

beforeEach(async () => {
  sandbox = await createSandbox();
  fake = installFakeOpenRouter();
  synth = await import("@/lib/council/final-synthesizer");
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await sandbox.cleanup();
});

function inputs() {
  const roundOne = makeRoundOne();
  return {
    roundOne,
    comparison: makeComparison(),
    roundTwo: makeRoundTwo(roundOne.councilId),
  };
}

function run(content: unknown) {
  fake.configure({ byStep: { final: { content } } });
  const { roundOne, comparison, roundTwo } = inputs();
  return synth.synthesizeFinalDecision(roundOne, comparison, roundTwo);
}

describe("final-synthesizer: normal answer", () => {
  it("builds a Decision Card from plain JSON and computes agreement, confidence and totals", async () => {
    const { roundOne, comparison, roundTwo } = inputs();
    const card = await synth.synthesizeFinalDecision(roundOne, comparison, roundTwo);

    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0].step).toBe("final");
    expect(fake.calls[0].model).toBe("openai/gpt-5.6-sol-pro");
    expect(fake.calls[0].body.response_format).toMatchObject({
      type: "json_schema",
      json_schema: { name: "my_ai_final_decision_card", strict: true },
    });

    expect(card.recommendation).toEqual(finalPayload().recommendation);
    expect(card.protocolVersion).toBe("1.0-alpha");
    expect(card.councilType).toBe("architecture");
    expect(card.decisionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(card.agreement).toEqual({ value: 0.7, agreedPoints: 1, disagreements: 1 });

    // 0.7*0.6 + 0.75*0.4 - 0.05 (unresolved questions) = 0.67
    expect(card.confidence.value).toBeCloseTo(0.67, 10);
    expect(card.confidence.level).toBe("Medium");
    expect(card.confidence.rationale).toBe(finalPayload().confidenceRationale);
    expect(card.humanReview).toEqual({ required: true, reason: finalPayload().humanReviewReason });

    // round1 0.05 + round2 0.05 + comparator 0.02 + chair 0.002
    expect(card.execution.providerCostUsd).toBeCloseTo(0.122, 10);
    expect(card.execution.totalTokens).toBe(750 + 750 + 400 + 150);
    expect(card.execution.status).toBe("completed");
    expect(card.telemetry).toMatchObject({ requestedModel: "openai/gpt-5.6-sol-pro", provider: "Fake", costUsd: 0.002 });
  });

  it("uses COUNCIL_SYNTHESIZER_MODEL when set", async () => {
    process.env.COUNCIL_SYNTHESIZER_MODEL = "openai/gpt-4o";
    const { roundOne, comparison, roundTwo } = inputs();
    const card = await synth.synthesizeFinalDecision(roundOne, comparison, roundTwo);
    expect(fake.calls[0].model).toBe("openai/gpt-4o");
    expect(card.telemetry.requestedModel).toBe("openai/gpt-4o");
  });

  it("accepts content as an array of text parts", async () => {
    const json = JSON.stringify(finalPayload());
    const card = await run([{ type: "text", text: json }]);
    expect(card.recommendation.summary).toBe(finalPayload().recommendation.summary);
  });

  it("confidence: a critical disagreement costs 0.08, high agreement gives level High, value is clamped to [0,1]", async () => {
    const roundOne = makeRoundOne();
    const critical = makeComparison({
      overallAgreement: 1,
      unresolvedQuestions: [],
      disagreements: [{ ...makeComparison().disagreements[0], criticality: "critical" }],
    });
    const card = await synth.synthesizeFinalDecision(roundOne, critical, makeRoundTwo(roundOne.councilId, [1, 1, 1, 1, 1]));
    expect(card.confidence.value).toBeCloseTo(0.92, 10);
    expect(card.confidence.level).toBe("High");

    const low = makeComparison({ overallAgreement: 0, disagreements: [{ ...makeComparison().disagreements[0], criticality: "critical" }] });
    const lowCard = await synth.synthesizeFinalDecision(roundOne, low, makeRoundTwo(roundOne.councilId, [0, 0, 0, 0, 0]));
    expect(lowCard.confidence.value).toBe(0);
    expect(lowCard.confidence.level).toBe("Low");
  });

  it("extra fields from the model are passed through, but engine fields (decisionId, confidence, execution) win", async () => {
    const card = await run(
      JSON.stringify({
        ...finalPayload(),
        decisionId: "model-chosen-id",
        confidence: { value: 99 },
        execution: { providerCostUsd: 0 },
        extraField: "kept",
      }),
    );
    expect(card.decisionId).not.toBe("model-chosen-id");
    expect(card.confidence.value).toBeLessThanOrEqual(1);
    expect(card.execution.providerCostUsd).toBeGreaterThan(0);
    expect((card as unknown as Record<string, unknown>).extraField).toBe("kept");
  });
});

describe("final-synthesizer: broken answers", () => {
  it("truncated JSON -> rejects", async () => {
    const json = JSON.stringify(finalPayload());
    await expect(run(json.slice(0, json.length / 2))).rejects.toThrow();
  });

  it("empty string -> rejects", async () => {
    await expect(run("")).rejects.toThrow();
  });

  it("no content at all (null) -> rejects with a readable message", async () => {
    await expect(run(null)).rejects.toThrow("Synthesizer returned no readable content.");
  });

  it("provider HTTP error with JSON body -> rejects with the provider message", async () => {
    fake.configure({ byStep: { final: "error500" } });
    const { roundOne, comparison, roundTwo } = inputs();
    await expect(synth.synthesizeFinalDecision(roundOne, comparison, roundTwo)).rejects.toThrow("[FAKE] Internal provider error");
  });

  it("missing OPENROUTER_API_KEY -> rejects before any request", async () => {
    delete process.env.OPENROUTER_API_KEY;
    const { roundOne, comparison, roundTwo } = inputs();
    await expect(synth.synthesizeFinalDecision(roundOne, comparison, roundTwo)).rejects.toThrow("OPENROUTER_API_KEY is not configured.");
    expect(fake.calls).toHaveLength(0);
  });

  // БЫЛ ДЕФЕКТ (исправлен в fix-engine): final-synthesizer.ts:671-674 does a bare JSON.parse
  // of the content. Round 1, the comparator, Round 2 and the brief all strip
  // ```json fences first; the chair does not, so a fenced answer kills the
  // last (most expensive) step with "Unexpected token '`'".
  it("ИСПРАВЛЕНО (fix-engine): accepts JSON wrapped in a ```json block", async () => {
    const card = await run("```json\n" + JSON.stringify(finalPayload()) + "\n```");
    expect(card.recommendation.summary).toBe(finalPayload().recommendation.summary);
  });

  // БЫЛ ДЕФЕКТ (исправлен в fix-engine): final-synthesizer.ts:671-674 — the payload is cast,
  // not validated. "{}" becomes a "completed" Decision Card with
  // recommendation/risks/nextActions = undefined, which is then saved to the
  // case history and rendered by the UI.
  it("ИСПРАВЛЕНО (fix-engine): rejects a payload without the required fields ({})", async () => {
    await expect(run("{}")).rejects.toThrow();
  });

  // БЫЛ ДЕФЕКТ (исправлен в fix-engine): final-synthesizer.ts:650-663 parses the body before
  // checking response.ok, so an HTML 502 page from a proxy surfaces as a
  // bare SyntaxError and the HTTP status is lost.
  it("ИСПРАВЛЕНО (fix-engine): a non-JSON HTTP 502 body gives an error that names the status", async () => {
    fake.configure({ byStep: { final: { raw: "<html><body>Bad Gateway</body></html>", status: 502 } } });
    const { roundOne, comparison, roundTwo } = inputs();
    await expect(synth.synthesizeFinalDecision(roundOne, comparison, roundTwo)).rejects.toThrow(/502/);
  });

  // Was a known defect from foundation, fixed in fix-engine: URL is hard-coded.
  it("ИСПРАВЛЕНО (fix-engine, foundation): honours OPENROUTER_BASE_URL", async () => {
    const { roundOne, comparison, roundTwo } = inputs();
    await synth.synthesizeFinalDecision(roundOne, comparison, roundTwo);
    expect(fake.calls[0].url).toBe("http://stub-openrouter.invalid/api/v1/chat/completions");
  });
});
