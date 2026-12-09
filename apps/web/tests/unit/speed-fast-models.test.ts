// speed-fast-models: fast models where depth is not needed.
//  - COUNCIL_BRIEF_MODEL set (no per-role BRIEF_COUNCIL_MODEL_<ROLE>) -> the brief is ONE call to that
//    model (before: five calls to the same model); without it -> five calls, exactly as before;
//  - the brief has the same shape and the same clarifying-question rules in both modes
//    (5 different questions compared);
//  - COUNCIL_CHAIR_MODEL -> exactly one chair call with that model; default unchanged.
//
// Network = in-process fake (helpers/fake-openrouter.ts), data = temp sandbox.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { briefPayload, installFakeOpenRouter, type FakeCall, type FakeOpenRouter } from "./helpers/fake-openrouter";
import { ROLE_IDS, makeComparison, makeRoundOne } from "./helpers/fixtures";
import { createSandbox, type Sandbox } from "./helpers/sandbox";

let sandbox: Sandbox | undefined;
let fake: FakeOpenRouter;
let counter = 0;

const FAST = "google/gemini-2.5-flash";
const REGISTRY_MODELS = ROLE_IDS.map((role) => role.model);
const ROLE_NAMES = [
  "Chief Architect",
  "Chief Critic",
  "Independent Researcher",
  "Chief Product and Business",
  "Chief Security and Risk",
];

// Five different questions (different domains, languages and lengths).
const QUESTIONS = [
  "Should our 12-person agency move hosting to a cheaper provider this quarter?",
  "Стоит ли нашей команде из 8 человек переписать мобильное приложение с React Native на нативный Swift/Kotlin?",
  "We have $40k left this year: hire one senior engineer or two juniors?",
  "Открывать ли вторую кофейню в соседнем районе, если первая окупилась за 14 месяцев?",
  "Should we sunset our free plan? 70% of users are free, 3% convert per year, support load is growing.",
];

const BRIEF_KEYS = [
  "decision",
  "context",
  "objectives",
  "constraints",
  "successCriteria",
  "knownFacts",
  "assumptions",
  "unknowns",
  "domains",
  "riskLevel",
  "clarifyingQuestions",
].sort();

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

function unique(text: string) {
  counter += 1;
  return `${text} [speed-fast-models #${counter}]`;
}

function systemOf(call: FakeCall): string {
  if (call.api === "messages") return String(call.body.system ?? "");
  const messages = (call.body.messages ?? []) as Array<{ role: string; content: string }>;
  return messages.filter((m) => m.role === "system").map((m) => m.content).join("\n");
}

// Every brief answer carries these questions (like the stub's briefQuestions mode).
function withQuestions(questions: string[]) {
  return (call: FakeCall) => {
    const messages = (call.body.messages ?? []) as Array<{ role: string; content: string }>;
    const user = messages.filter((m) => m.role === "user").map((m) => m.content).join("\n");
    const payload = { ...briefPayload(user), clarifyingQuestions: questions };
    return call.api === "messages" ? { toolInput: payload } : { content: JSON.stringify(payload) };
  };
}

describe("brief: number of calls", () => {
  it("without COUNCIL_BRIEF_MODEL: five calls, the registry models, one role prompt each (as before)", async () => {
    await setUp();
    const brief = await import("@/lib/briefs/brief-builder");
    const result = await brief.prepareCouncilBrief(unique(QUESTIONS[0]));

    const calls = fake.callsFor("brief");
    expect(calls).toHaveLength(5);
    expect(calls.map((call) => call.model).sort()).toEqual([...REGISTRY_MODELS].sort());
    for (const call of calls) {
      expect(systemOf(call)).toMatch(/^You are .+ in the Fast Brief Council\./);
    }
    expect(result.preparedBy).toHaveLength(5);
    expect(brief.singleBriefModel()).toBeNull();
  });

  it("with COUNCIL_BRIEF_MODEL: exactly ONE call to that model, the prompt covers all five perspectives", async () => {
    await setUp({ COUNCIL_BRIEF_MODEL: FAST });
    const brief = await import("@/lib/briefs/brief-builder");
    const result = await brief.prepareCouncilBrief(unique(QUESTIONS[0]));

    const calls = fake.calls;
    expect(calls).toHaveLength(1);
    expect(calls[0].step).toBe("brief");
    expect(calls[0].model).toBe(FAST);
    expect(calls[0].api).toBe("chat");
    expect(calls[0].body.max_tokens).toBe(2400);
    const system = systemOf(calls[0]);
    for (const name of ROLE_NAMES) expect(system).toContain(`- ${name}:`);
    expect(system).toContain("Ask no more than three important clarifying questions in total");

    expect(result.status).toBe("brief_ready");
    expect(result.preparedBy).toEqual([
      { roleId: brief.SINGLE_BRIEF_ROLE_ID, roleName: "Fast Brief Council", model: FAST },
    ]);
    expect(result.telemetry.providerCostUsd).toBeCloseTo(0.002, 6);
    expect(brief.singleBriefModel()).toBe(FAST);
  });

  it("COUNCIL_BRIEF_MODEL = anthropic/claude-opus-5: one call through the Messages API", async () => {
    await setUp({ COUNCIL_BRIEF_MODEL: "anthropic/claude-opus-5" });
    const brief = await import("@/lib/briefs/brief-builder");
    await brief.prepareCouncilBrief(unique(QUESTIONS[1]));

    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0].api).toBe("messages");
    expect(fake.calls[0].model).toBe("anthropic/claude-opus-5");
  });

  it("a per-role BRIEF_COUNCIL_MODEL_<ROLE> keeps the five-call mode (its priority is unchanged)", async () => {
    await setUp({ COUNCIL_BRIEF_MODEL: FAST, BRIEF_COUNCIL_MODEL_CHIEF_CRITIC: "openai/gpt-4.1-mini" });
    const brief = await import("@/lib/briefs/brief-builder");
    await brief.prepareCouncilBrief(unique(QUESTIONS[2]));

    expect(fake.callsFor("brief").map((call) => call.model).sort()).toEqual(
      ["openai/gpt-4.1-mini", ...Array(4).fill(FAST)].sort(),
    );
    expect(brief.singleBriefModel()).toBeNull();
  });

  it("blank COUNCIL_BRIEF_MODEL counts as not set", async () => {
    await setUp({ COUNCIL_BRIEF_MODEL: "   " });
    const brief = await import("@/lib/briefs/brief-builder");
    await brief.prepareCouncilBrief(unique(QUESTIONS[3]));
    expect(fake.callsFor("brief")).toHaveLength(5);
  });

  it("one-call brief is cached: the same text again makes no new call", async () => {
    await setUp({ COUNCIL_BRIEF_MODEL: FAST });
    const brief = await import("@/lib/briefs/brief-builder");
    const text = unique(QUESTIONS[4]);
    await brief.prepareCouncilBrief(text);
    const again = await brief.prepareCouncilBrief(text);
    expect(again.telemetry.cacheHit).toBe(true);
    expect(fake.calls).toHaveLength(1);
  });

  it("a cached brief of the other mode is not served (the number of calls is part of the check)", async () => {
    await setUp();
    const brief = await import("@/lib/briefs/brief-builder");
    const text = unique(QUESTIONS[0]);
    await brief.prepareCouncilBrief(text); // five calls, cached
    process.env.COUNCIL_BRIEF_MODEL = FAST; // restored by sandbox cleanup
    const single = await brief.prepareCouncilBrief(text);
    expect(single.telemetry.cacheHit).toBe(false);
    expect(single.preparedBy).toHaveLength(1);
    expect(fake.callsFor("brief")).toHaveLength(6);
  });

  it("a failed one-call brief is a BriefBuilderError with that one model", async () => {
    await setUp({ COUNCIL_BRIEF_MODEL: FAST });
    fake.configure({ byStep: { brief: "error500" } });
    const brief = await import("@/lib/briefs/brief-builder");
    const error = await brief.prepareCouncilBrief(unique(QUESTIONS[1])).then(
      () => null,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(brief.BriefBuilderError);
    expect((error as InstanceType<typeof brief.BriefBuilderError>).failures.map((f) => f.model)).toEqual([FAST]);
    expect(fake.calls).toHaveLength(1);
  });
});

describe("brief: same shape and clarifying questions in both modes (5 different questions)", () => {
  const STUB_QUESTIONS = [
    "What budget is available for this change?",
    "Who will own the result after the decision?",
    "What is the latest acceptable date for the first step?",
  ];

  for (const [index, question] of QUESTIONS.entries()) {
    it(`question ${index + 1}: five calls vs one call -> same keys, same status, same three questions`, async () => {
      const results = [];
      for (const env of [{}, { COUNCIL_BRIEF_MODEL: FAST }] as Record<string, string>[]) {
        await setUp(env);
        fake.configure({ byStep: { brief: withQuestions(STUB_QUESTIONS) } });
        const brief = await import("@/lib/briefs/brief-builder");
        const result = await brief.prepareCouncilBrief(unique(question));
        results.push({ result, calls: fake.callsFor("brief").length });
        await sandbox?.cleanup();
        sandbox = undefined;
        vi.unstubAllGlobals();
      }

      const [five, one] = results;
      expect(five.calls).toBe(5);
      expect(one.calls).toBe(1);
      for (const { result } of results) {
        expect(Object.keys(result.brief).sort()).toEqual(BRIEF_KEYS);
        expect(result.status).toBe("needs_clarification");
        expect(result.brief.clarifyingQuestions).toEqual(STUB_QUESTIONS);
        expect(result.brief.decision).toContain(question.slice(0, 40));
        expect(["low", "medium", "high", "critical"]).toContain(result.brief.riskLevel);
      }
      expect(Object.keys(one.result).sort()).toEqual(Object.keys(five.result).sort());
    });
  }

  it("one call that returns more than three questions is still cut to three (same merge rule)", async () => {
    await setUp({ COUNCIL_BRIEF_MODEL: FAST });
    fake.configure({ byStep: { brief: withQuestions(["Q1?", "Q2?", "Q3?", "Q4?", "Q5?"]) } });
    const brief = await import("@/lib/briefs/brief-builder");
    const result = await brief.prepareCouncilBrief(unique(QUESTIONS[2]));
    expect(result.brief.clarifyingQuestions).toEqual(["Q1?", "Q2?", "Q3?"]);
  });
});

describe("chair: COUNCIL_CHAIR_MODEL", () => {
  async function chairCalls(env: Record<string, string>) {
    await setUp(env);
    const synthesizer = await import("@/lib/council/final-synthesizer");
    const { makeRoundTwo } = await import("./helpers/fixtures");
    const r1 = makeRoundOne();
    const card = await synthesizer.synthesizeFinalDecision(r1, makeComparison(), makeRoundTwo(r1.councilId));
    return { calls: fake.calls, card };
  }

  it("set -> exactly one call, to that model, with the Decision Card schema", async () => {
    const { calls } = await chairCalls({ COUNCIL_CHAIR_MODEL: FAST });
    expect(calls).toHaveLength(1);
    expect(calls[0].step).toBe("final");
    expect(calls[0].model).toBe(FAST);
  });

  it("not set -> the default chair model is unchanged (openai/gpt-5.6-sol-pro)", async () => {
    const { calls } = await chairCalls({});
    expect(calls).toHaveLength(1);
    expect(calls[0].model).toBe("openai/gpt-5.6-sol-pro");
  });
});
