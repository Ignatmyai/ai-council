// Ready-made engine results for tests that start in the middle of the flow
// (comparator, Round 2, chair). Shapes follow lib/council/types.ts.

import type { SemanticComparison } from "@/lib/council/semantic-comparator";
import type { RoundTwoResult } from "@/lib/council/round-two";
import type { RoleTelemetry, RoundOneResult } from "@/lib/council/types";

import { roundOnePayload, roundTwoPayload } from "./fake-openrouter";

export const ROLE_IDS = [
  { id: "chief_architect", name: "Chief Architect", model: "anthropic/claude-opus-5" },
  { id: "chief_critic", name: "Chief Critic", model: "openai/gpt-5.6-sol-pro" },
  { id: "independent_researcher", name: "Independent Researcher", model: "moonshotai/kimi-k3" },
  { id: "chief_product", name: "Chief Product and Business", model: "google/gemini-3.1-pro-preview" },
  { id: "chief_security", name: "Chief Security and Risk", model: "z-ai/glm-5.2" },
] as const;

export function telemetry(model: string, costUsd: number | null = 0.01): RoleTelemetry {
  return {
    requestId: "req-fixture",
    provider: "Fixture",
    privacyMode: "zdr",
    requestedModel: model,
    usedModel: model,
    latencyMs: 10,
    promptTokens: 100,
    completionTokens: 50,
    totalTokens: 150,
    reasoningTokens: 0,
    cachedTokens: 0,
    costUsd,
    finishReason: "stop",
  };
}

let fixtureCounter = 0;

export function makeRoundOne(
  overrides: Partial<RoundOneResult> = {},
  roleCount = 5,
): RoundOneResult {
  fixtureCounter += 1;
  const roles = ROLE_IDS.slice(0, roleCount).map((role) => ({
    role: { id: role.id, name: role.name, requestedModel: role.model, usedModel: role.model },
    decision: roundOnePayload(role.name) as RoundOneResult["roles"][number]["decision"],
    telemetry: telemetry(role.model),
  }));

  return {
    councilId: `council-fixture-${Date.now()}-${fixtureCounter}`,
    status: "round_one_completed",
    round: 1,
    councilType: "architecture",
    challenge: `Should we move to microservices? fixture ${fixtureCounter}`,
    startedAt: new Date(0).toISOString(),
    completedAt: new Date(1000).toISOString(),
    durationMs: 1000,
    roles,
    totals: {
      rolesRequested: 5,
      rolesCompleted: roles.length,
      promptTokens: 500,
      completionTokens: 250,
      totalTokens: 750,
      reasoningTokens: 0,
      cachedTokens: 0,
      costUsd: 0.05,
    },
    ...overrides,
  };
}

export function makeComparison(
  overrides: Partial<SemanticComparison> = {},
): SemanticComparison {
  return {
    summary: "Mostly agree; timing is disputed.",
    overallAgreement: 0.7,
    agreedPoints: [
      { topic: "Reversibility", conclusion: "Keep it reversible.", supportingRoleIds: ["chief_architect"], strength: "strong" },
    ],
    disagreements: [
      {
        topic: "Timing",
        criticality: "important",
        positions: [
          { roleId: "chief_architect", roleName: "Chief Architect", position: "Pilot first." },
          { roleId: "chief_critic", roleName: "Chief Critic", position: "Decide now." },
        ],
        whyItMatters: "Timing changes cost.",
        roundTwoQuestion: "Is a one-week pilot worth it?",
      },
    ],
    sharedRisks: [],
    unresolvedQuestions: ["What budget is available?"],
    roundTwoRequired: true,
    telemetry: {
      requestedModel: "google/gemini-3.1-pro-preview",
      usedModel: "google/gemini-3.1-pro-preview",
      provider: "Fixture",
      latencyMs: 20,
      promptTokens: 300,
      completionTokens: 100,
      totalTokens: 400,
      costUsd: 0.02,
      privacyMode: "zdr",
    },
    ...overrides,
  };
}

export function makeRoundTwo(
  councilId: string,
  confidences: number[] = [0.75, 0.75, 0.75, 0.75, 0.75],
): RoundTwoResult {
  const roles = ROLE_IDS.map((role, index) => ({
    role: { id: role.id, name: role.name, requestedModel: role.model, usedModel: role.model },
    decision: {
      ...(roundTwoPayload(role.name) as RoundTwoResult["roles"][number]["decision"]),
      confidence: confidences[index] ?? 0.75,
    },
    telemetry: telemetry(role.model),
  }));

  return {
    councilId,
    status: "round_two_completed",
    round: 2,
    councilType: "architecture",
    startedAt: new Date(2000).toISOString(),
    completedAt: new Date(3000).toISOString(),
    durationMs: 1000,
    roles,
    totals: {
      rolesRequested: 5,
      rolesCompleted: 5,
      promptTokens: 500,
      completionTokens: 250,
      totalTokens: 750,
      reasoningTokens: 0,
      cachedTokens: 0,
      costUsd: 0.05,
    },
  };
}
