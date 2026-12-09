// In-process fake of OpenRouter for engine unit tests (engine-tests).
//
// It replaces global fetch (vi.stubGlobal) — no request ever leaves the
// process, no key is used. Step detection and payload shapes follow the
// local stub server (tests/stub-openrouter/server.mjs), so the parsers in
// lib/ accept the "ok" answers exactly like they accept the stub's.

import { vi } from "vitest";

export type FakeStep =
  | "brief"
  | "round1"
  | "compare"
  | "round2"
  | "final"
  | "unknown";

export type FakeCall = {
  url: string;
  api: "chat" | "messages" | "other";
  model: string;
  step: FakeStep;
  roleName: string;
  body: Record<string, unknown>;
  index: number;
};

export type FakeBehavior =
  | "ok"
  | "error401"
  | "error429"
  | "error500"
  | "error502"
  | "badjson"
  | "badcontent"
  | "network"
  // chat API: exact string in choices[0].message.content
  | { content: unknown }
  // messages API: exact tool input
  | { toolInput: unknown }
  // any API: exact JSON envelope
  | { envelope: unknown; status?: number }
  // any API: exact raw body text
  | { raw: string; status?: number }
  // any API: wait, then answer with `then` (default "ok")
  | { delayMs: number; then?: FakeBehavior };

export type FakeRule =
  | FakeBehavior
  | ((call: FakeCall) => FakeBehavior);

export type FakeOptions = {
  byModel?: Record<string, FakeRule>;
  byStep?: Partial<Record<FakeStep, FakeRule>>;
  default?: FakeRule;
  costUsd?: number | null;
};

type JsonRecord = Record<string, unknown>;

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) =>
        typeof part === "string"
          ? part
          : typeof part === "object" && part !== null && "text" in part
            ? String((part as JsonRecord).text ?? "")
            : "",
      )
      .join("\n");
  }
  return "";
}

function detectStep(
  systemText: string,
  toolName: string | undefined,
  schemaName: string | undefined,
): FakeStep {
  if (toolName === "submit_brief" || schemaName === "my_ai_brief_contribution" || systemText.includes("Fast Brief Council")) return "brief";
  if (toolName === "submit_role_decision" || schemaName === "my_ai_council_role_decision" || systemText.includes("This is Round 1.")) return "round1";
  if (schemaName === "my_ai_semantic_comparison" || systemText.includes("Semantic Comparator")) return "compare";
  if (toolName === "submit_round_two" || schemaName === "my_ai_round_two_role" || systemText.includes("in Round 2 of MY AI Council")) return "round2";
  if (schemaName === "my_ai_final_decision_card" || systemText.includes("Chair Synthesizer")) return "final";
  return "unknown";
}

function roleNameFromSystem(systemText: string): string {
  const match = /You are (.+?)(?:,| in )/.exec(systemText);
  return match ? match[1].trim() : "Council role";
}

function tryParse(text: string): JsonRecord | null {
  try {
    const value = JSON.parse(text);
    return typeof value === "object" && value !== null ? (value as JsonRecord) : null;
  } catch {
    return null;
  }
}

export function briefPayload(userText: string) {
  return {
    decision: `[FAKE] ${userText.slice(0, 200)}`,
    context: ["[FAKE] Context restated from the user's message."],
    objectives: ["[FAKE] Reach a clear, reversible decision."],
    constraints: ["[FAKE] Limited budget and a small team."],
    successCriteria: ["[FAKE] A first step is taken within two weeks."],
    knownFacts: ["[FAKE] The user described the situation."],
    assumptions: ["[FAKE] The current setup keeps working."],
    unknowns: ["[FAKE] Exact cost of the alternative option."],
    domains: ["architecture", "business"],
    riskLevel: "medium",
    clarifyingQuestions: [],
  };
}

export function roundOnePayload(roleName: string) {
  return {
    summary: `[FAKE] ${roleName}: independent view.`,
    recommendation: `[FAKE] ${roleName} recommends a staged rollout.`,
    reasoning: ["[FAKE] A staged rollout keeps the decision reversible."],
    assumptions: ["[FAKE] The team can spend a few days on a pilot."],
    alternatives: [{ option: "[FAKE] Do everything at once", rejectedBecause: "[FAKE] Too risky." }],
    evidence: [{ claim: "[FAKE] Pilots reduce rework", support: "[FAKE] Practice", status: "assumption" }],
    risks: [{ risk: "[FAKE] Pilot too small", severity: "medium", mitigation: "[FAKE] Define metrics." }],
    confidence: { value: 0.72, rationale: "[FAKE] Key numbers are unknown." },
    dissent: ["[FAKE] The pilot may only delay the decision."],
    nextActions: ["[FAKE] Write down success metrics."],
  };
}

export function comparePayload(userText: string) {
  const input = tryParse(userText) ?? {};
  const roles = Array.isArray(input.roles) ? (input.roles as JsonRecord[]) : [];
  const ids = roles.map((role) => String(role.roleId));
  return {
    summary: "[FAKE] Mostly agree; timing is disputed.",
    overallAgreement: 0.7,
    agreedPoints: [
      { topic: "[FAKE] Reversibility", conclusion: "[FAKE] Keep it reversible.", supportingRoleIds: ids, strength: "strong" },
    ],
    disagreements: [
      {
        topic: "[FAKE] Timing",
        criticality: "important",
        positions: roles.slice(0, 2).map((role, index) => ({
          roleId: role.roleId,
          roleName: role.roleName,
          position: index === 0 ? "[FAKE] Pilot first." : "[FAKE] Decide now.",
        })),
        whyItMatters: "[FAKE] Timing changes cost.",
        roundTwoQuestion: "[FAKE] Is a one-week pilot worth it?",
      },
    ],
    sharedRisks: [
      { risk: "[FAKE] Unclear metrics", severity: "medium", supportingRoleIds: ids, mitigationDirection: "[FAKE] Agree on metrics." },
    ],
    unresolvedQuestions: ["[FAKE] What budget is available?"],
    roundTwoRequired: true,
  };
}

export function roundTwoPayload(roleName: string) {
  return {
    stance: "partially_revise",
    answer: `[FAKE] ${roleName}: accepts a short pilot.`,
    responsesToOthers: ["[FAKE] The delay concern is valid."],
    resolvedPoints: ["[FAKE] Timing: one-week pilot."],
    remainingDisagreements: ["[FAKE] Budget is still open."],
    proposedResolution: "[FAKE] Run a one-week pilot, then decide.",
    confidence: 0.75,
  };
}

export function finalPayload() {
  return {
    recommendation: {
      summary: "[FAKE] Run a one-week pilot, then decide.",
      rationale: ["[FAKE] All roles agreed the first step must be reversible."],
    },
    alternatives: [{ option: "[FAKE] Decide immediately", rejectedBecause: "[FAKE] Not enough data." }],
    assumptions: ["[FAKE] The team can run the pilot."],
    evidence: [{ claim: "[FAKE] A pilot gives data", basis: "[FAKE] Round 1 and 2", status: "assumption" }],
    remainingDissent: [{ topic: "[FAKE] Budget", positions: ["[FAKE] Minimum.", "[FAKE] Reserve."], impact: "[FAKE] Speed." }],
    risks: [{ risk: "[FAKE] Ambiguous results", severity: "medium", mitigation: "[FAKE] Metrics in advance." }],
    nextActions: ["[FAKE] Write success metrics."],
    confidenceRationale: "[FAKE] Broad agreement.",
    humanReviewRequired: true,
    humanReviewReason: "[FAKE] Budget needs a human owner.",
  };
}

function payloadFor(step: FakeStep, call: FakeCall, userText: string): unknown {
  switch (step) {
    case "brief":
      return briefPayload(userText);
    case "round1":
      return roundOnePayload(call.roleName);
    case "compare":
      return comparePayload(userText);
    case "round2": {
      const input = tryParse(userText);
      const role = input?.role as JsonRecord | undefined;
      return roundTwoPayload(typeof role?.name === "string" ? role.name : call.roleName);
    }
    case "final":
      return finalPayload();
    default:
      return null;
  }
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export type FakeOpenRouter = {
  fetch: ReturnType<typeof vi.fn>;
  calls: FakeCall[];
  configure: (options: FakeOptions) => void;
  callsFor: (step: FakeStep) => FakeCall[];
};

export function installFakeOpenRouter(initial: FakeOptions = {}): FakeOpenRouter {
  let options: FakeOptions = { ...initial };
  const calls: FakeCall[] = [];

  const fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : String((input as Request).url);
    const body = (typeof init?.body === "string" ? tryParse(init.body) : null) ?? {};
    const api: FakeCall["api"] = url.endsWith("/messages")
      ? "messages"
      : url.endsWith("/chat/completions")
        ? "chat"
        : "other";

    const messages = Array.isArray(body.messages) ? (body.messages as JsonRecord[]) : [];
    const systemText =
      api === "messages"
        ? textOf(body.system)
        : messages.filter((m) => m.role === "system").map((m) => textOf(m.content)).join("\n");
    const userText = messages.filter((m) => m.role === "user").map((m) => textOf(m.content)).join("\n");
    const tools = Array.isArray(body.tools) ? (body.tools as JsonRecord[]) : [];
    const toolChoice = body.tool_choice as JsonRecord | undefined;
    const toolName = (toolChoice?.name ?? tools[0]?.name) as string | undefined;
    const responseFormat = body.response_format as JsonRecord | undefined;
    const schemaName = (responseFormat?.json_schema as JsonRecord | undefined)?.name as string | undefined;
    const model = typeof body.model === "string" ? body.model : "unknown/model";
    const step = detectStep(systemText, toolName, schemaName);

    const call: FakeCall = {
      url,
      api,
      model,
      step,
      roleName: roleNameFromSystem(systemText),
      body,
      index: calls.length,
    };
    calls.push(call);

    if (api === "other") {
      return jsonResponse(404, { error: { message: "[FAKE] unknown endpoint" } });
    }

    const rule =
      options.byModel?.[model] ?? options.byStep?.[step] ?? options.default ?? "ok";
    let behavior = typeof rule === "function" ? rule(call) : rule;

    while (typeof behavior === "object" && "delayMs" in behavior) {
      const delayMs = behavior.delayMs;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      behavior = behavior.then ?? "ok";
    }

    if (behavior === "network") {
      throw new TypeError("fetch failed");
    }

    if (behavior === "error401") return jsonResponse(401, { error: { message: "[FAKE] No auth credentials found" } });
    if (behavior === "error429") return jsonResponse(429, { error: { message: "[FAKE] Rate limit exceeded" } });
    if (behavior === "error500") return jsonResponse(500, { error: { message: "[FAKE] Internal provider error" } });
    if (behavior === "error502") return jsonResponse(502, { error: { message: "[FAKE] Bad gateway" } });
    if (behavior === "badjson") {
      return new Response('{"id":"fake-bad","choices":[{"message":{"content":"{not json', { status: 200 });
    }

    if (typeof behavior === "object" && "raw" in behavior) {
      return new Response(behavior.raw, { status: behavior.status ?? 200 });
    }

    if (typeof behavior === "object" && "envelope" in behavior) {
      return jsonResponse(behavior.status ?? 200, behavior.envelope);
    }

    const costUsd = options.costUsd === undefined ? 0.002 : options.costUsd;
    const usage = {
      prompt_tokens: 100,
      completion_tokens: 50,
      total_tokens: 150,
      ...(costUsd === null ? {} : { cost: costUsd }),
      prompt_tokens_details: { cached_tokens: 0 },
      completion_tokens_details: { reasoning_tokens: 0 },
    };

    const payload = payloadFor(step, call, userText);

    if (api === "messages") {
      const toolInput =
        typeof behavior === "object" && "toolInput" in behavior
          ? behavior.toolInput
          : behavior === "badcontent"
            ? { broken: "[FAKE] not the requested shape" }
            : (payload ?? {});

      return jsonResponse(200, {
        id: `msg-fake-${calls.length}`,
        type: "message",
        role: "assistant",
        model,
        provider: "Fake",
        content: toolName
          ? [{ type: "tool_use", id: `toolu_fake_${calls.length}`, name: toolName, input: toolInput }]
          : [{ type: "text", text: JSON.stringify(toolInput) }],
        stop_reason: toolName ? "tool_use" : "end_turn",
        usage: {
          input_tokens: 100,
          output_tokens: 50,
          ...(costUsd === null ? {} : { cost: costUsd }),
        },
      });
    }

    const content =
      typeof behavior === "object" && "content" in behavior
        ? behavior.content
        : behavior === "badcontent"
          ? "# [FAKE] This is markdown, not JSON {broken"
          : payload
            ? JSON.stringify(payload)
            : "[FAKE] Plain text answer.";

    return jsonResponse(200, {
      id: `gen-fake-${calls.length}`,
      object: "chat.completion",
      model,
      provider: "Fake",
      choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }],
      usage,
    });
  });

  vi.stubGlobal("fetch", fetchMock);

  return {
    fetch: fetchMock,
    calls,
    configure(next: FakeOptions) {
      options = { ...next };
    },
    callsFor(step: FakeStep) {
      return calls.filter((call) => call.step === step);
    },
  };
}
