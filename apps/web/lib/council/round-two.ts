import { COUNCIL_ROLES } from "./registry";
import { InvalidModelResponseError } from "./error-codes";
import { openRouterBaseUrl } from "@/lib/openrouter-base-url";
import {
  assertBudgetAvailable,
  recordSpend,
} from "./budget-guard";

import {
  createRoundTwoExecutionSnapshot,
  finalizeRoundTwoExecutionSnapshot,
  getRoundTwoExecutionSnapshot,
  markRoundTwoRoleRunning,
  saveRoundTwoRoleFailure,
  saveRoundTwoRoleSuccess,
  type RoundTwoExecutionSnapshot,
} from "./round-two-execution-store";

import type {
  CouncilRoleSpec,
  CouncilType,
  RoleTelemetry,
  RoundOneResult,
} from "./types";

import type {
  SemanticComparison,
} from "./semantic-comparator";
import { privacyModeForModel, supportsJsonSchema, fallbackModelFor, isClaudeNativeMessages } from "./model-capabilities";
import { openRouterApiKey } from "@/lib/byok/visitor-context";
import { shouldSkipRoundTwo } from "./round-two-skip";

export type RoundTwoStance =
  | "maintain"
  | "revise"
  | "partially_revise";

export type RoundTwoRoleDecision = {
  stance: RoundTwoStance;
  answer: string;
  responsesToOthers: string[];
  resolvedPoints: string[];
  remainingDisagreements: string[];
  proposedResolution: string;
  confidence: number;
};

export type RoundTwoRoleResult = {
  role: {
    id: string;
    name: string;
    requestedModel: string;
    usedModel: string;
  };

  decision: RoundTwoRoleDecision;
  telemetry: RoleTelemetry;
};

export type RoundTwoResult = {
  councilId: string;
  status: "round_two_completed";
  round: 2;
  councilType: CouncilType;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  roles: RoundTwoRoleResult[];

  // true when Round 2 was skipped (round-two-skip.ts): no disagreements
  // and no open questions (fix-engine), or agreement at or above
  // COUNCIL_ROUND2_SKIP_AGREEMENT with nobody against (speed-skip).
  // No model was called, every role keeps its Round 1 position.
  skipped?: boolean;

  totals: {
    rolesRequested: number;
    rolesCompleted: number;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    reasoningTokens: number;
    cachedTokens: number;
    costUsd: number;
  };
};

export type RoundTwoExecutionResult =
  RoundTwoResult & {
    duplicateHit:
      boolean;

    incrementalCostUsd:
      number;
  };

export type RoundTwoFailure = {
  roleId: string;
  roleName: string;
  model: string;
  error: string;
};

export class RoundTwoError extends Error {
  constructor(
    public readonly failures:
      RoundTwoFailure[],

    public readonly councilId:
      string,

    public readonly duplicateHit:
      boolean = false,

    public readonly incrementalCostUsd:
      number = 0,
  ) {
    super(
      "Round 2 could not complete all five mandatory roles.",
    );

    this.name =
      "RoundTwoError";
  }
}

export class RoundTwoExecutionInProgressError
  extends Error {
  constructor(
    public readonly councilId:
      string,
  ) {
    super(
      "An identical Round 2 execution is already running.",
    );

    this.name =
      "RoundTwoExecutionInProgressError";
  }
}

type JsonRecord = Record<string, unknown>;

type OpenRouterUsage = {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  cost?: number;

  prompt_tokens_details?: {
    cached_tokens?: number;
  };

  completion_tokens_details?: {
    reasoning_tokens?: number;
  };

  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
};

type ChatResponse = {
  id?: string;
  model?: string;
  provider?: string;

  choices?: Array<{
    message?: {
      content?: unknown;
      reasoning_content?: unknown;
      reasoning?: unknown;
    };

    finish_reason?: string;
  }>;

  usage?: OpenRouterUsage;

  error?: {
    message?: string;
  };
};

type AnthropicResponse = {
  id?: string;
  model?: string;
  provider?: string;

  content?: Array<{
    type?: string;
    name?: string;
    input?: unknown;
    text?: string;
  }>;

  stop_reason?: string;
  usage?: OpenRouterUsage;

  error?: {
    message?: string;
  };
};

const roundTwoSchema = {
  type: "object",
  additionalProperties: false,

  properties: {
    stance: {
      type: "string",
      enum: [
        "maintain",
        "revise",
        "partially_revise",
      ],
    },

    answer: {
      type: "string",
    },

    responsesToOthers: {
      type: "array",
      items: {
        type: "string",
      },
    },

    resolvedPoints: {
      type: "array",
      items: {
        type: "string",
      },
    },

    remainingDisagreements: {
      type: "array",
      items: {
        type: "string",
      },
    },

    proposedResolution: {
      type: "string",
    },

    confidence: {
      type: "number",
      minimum: 0,
      maximum: 1,
    },
  },

  required: [
    "stance",
    "answer",
    "responsesToOthers",
    "resolvedPoints",
    "remainingDisagreements",
    "proposedResolution",
    "confidence",
  ],
} as const;

function getApiKey(): string {
  const key =
    openRouterApiKey();

  if (!key) {
    throw new Error(
      "OPENROUTER_API_KEY is not configured.",
    );
  }

  return key;
}

function timeoutForModel(
  model: string,
): number {
  if (
    model === "moonshotai/kimi-k3" ||
    model === "z-ai/glm-5.2"
  ) {
    return 360000;
  }

  return 180000;
}

function asRecord(
  value: unknown,
  path: string,
): JsonRecord {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value)
  ) {
    throw new Error(
      `${path} must be an object.`,
    );
  }

  return value as JsonRecord;
}

function readText(
  value: unknown,
  path: string,
): string {
  if (
    typeof value !== "string" ||
    value.trim().length === 0
  ) {
    throw new Error(
      `${path} must be a non-empty string.`,
    );
  }

  return value.trim();
}

function readStringArray(
  value: unknown,
): string[] {
  if (Array.isArray(value)) {
    return value
      .map((item) =>
        typeof item === "string"
          ? item.trim()
          : "",
      )
      .filter(Boolean);
  }

  if (typeof value === "string") {
    return value
      .split(/\n+/)
      .map((item) =>
        item
          .replace(
            /^\s*[-*•\d.)]+\s*/,
            "",
          )
          .trim(),
      )
      .filter(Boolean);
  }

  return [];
}

function normalizeConfidence(
  value: unknown,
): number {
  let parsed = 0.5;

  if (typeof value === "number") {
    parsed = value;
  } else if (typeof value === "string") {
    const match = value
      .replace(",", ".")
      .match(/\d+(?:\.\d+)?/);

    if (match) {
      parsed = Number(match[0]);
    }
  }

  if (parsed > 1 && parsed <= 100) {
    parsed /= 100;
  }

  if (
    !Number.isFinite(parsed) ||
    parsed < 0 ||
    parsed > 1
  ) {
    return 0.5;
  }

  return parsed;
}

// Stance from free text (fix-engine, defect 15). Before, any
// "revise" substring won, so "maintain, no need to revise" became
// "revise". Now negated revisions ("no need to revise", "not revise",
// "не изменять", "без изменений") are dropped first, then the keyword
// that appears FIRST decides.
function readStance(
  source: string,
): RoundTwoStance {
  const text = source
    .toLowerCase()
    .replace(
      /\b(?:no need to|not|don't|do not|never|without)\s+(?:\w+\s+)?revis\w*/g,
      " ",
    )
    .replace(
      /(?:^|[^\p{L}])(?:не|без)\s+(?:\p{L}+\s+)?измен\p{L}*/gu,
      " ",
    );

  const candidates: Array<[RoundTwoStance, RegExp]> = [
    ["partially_revise", /partial|част/],
    ["revise", /revis|измен|пересм/],
    ["maintain", /maintain|keep|сохран|оста|придерж/],
  ];

  let best: RoundTwoStance = "maintain";
  let bestIndex = Number.POSITIVE_INFINITY;

  for (const [stance, pattern] of candidates) {
    const index = text.search(pattern);

    if (index >= 0 && index < bestIndex) {
      best = stance;
      bestIndex = index;
    }
  }

  return best;
}

function parseDecision(
  value: unknown,
): RoundTwoRoleDecision {
  let parsed: unknown = value;

  if (typeof value === "string") {
    const normalized = value
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();

    const firstBrace = normalized.indexOf("{");
    const lastBrace = normalized.lastIndexOf("}");

    const jsonPayload =
      firstBrace >= 0 && lastBrace > firstBrace
        ? normalized.slice(firstBrace, lastBrace + 1)
        : normalized;

    parsed = JSON.parse(jsonPayload);
  }

  const outer = asRecord(
    parsed,
    "roundTwoDecision",
  );

  const nested =
    outer.roundTwoDecision ??
    outer.round_two_decision ??
    outer.decision ??
    outer.result;

  const root =
    typeof nested === "object" &&
    nested !== null &&
    !Array.isArray(nested)
      ? asRecord(nested, "roundTwoDecision")
      : outer;

  function firstDefined(
    record: JsonRecord,
    keys: readonly string[],
  ): unknown {
    for (const key of keys) {
      const candidate = record[key];

      if (
        candidate !== undefined &&
        candidate !== null
      ) {
        return candidate;
      }
    }

    return undefined;
  }

  function flexibleText(
    candidate: unknown,
    fallback: string,
  ): string {
    if (typeof candidate === "string") {
      const normalized = candidate.trim();

      if (normalized) {
        return normalized;
      }
    }

    if (
      typeof candidate === "number" ||
      typeof candidate === "boolean"
    ) {
      return String(candidate);
    }

    if (Array.isArray(candidate)) {
      const joined = candidate
        .map((item) =>
          flexibleText(item, ""),
        )
        .filter(Boolean)
        .join("\n");

      return joined || fallback;
    }

    if (
      typeof candidate === "object" &&
      candidate !== null
    ) {
      const record = candidate as JsonRecord;

      const inner = firstDefined(
        record,
        [
          "text",
          "answer",
          "position",
          "recommendation",
          "summary",
          "resolution",
          "proposal",
          "description",
          "value",
        ],
      );

      if (
        inner !== undefined &&
        inner !== candidate
      ) {
        return flexibleText(
          inner,
          fallback,
        );
      }

      const serialized =
        JSON.stringify(candidate);

      if (serialized !== "{}") {
        return serialized;
      }
    }

    return fallback;
  }

  function flexibleList(
    candidate: unknown,
  ): string[] {
    if (
      candidate === undefined ||
      candidate === null
    ) {
      return [];
    }

    if (Array.isArray(candidate)) {
      return candidate
        .map((item) =>
          flexibleText(item, ""),
        )
        .filter(Boolean);
    }

    if (typeof candidate === "string") {
      return candidate
        .split(/\n+/)
        .map((item) =>
          item
            .replace(
              /^\s*[-*•\d.)]+\s*/,
              "",
            )
            .trim(),
        )
        .filter(Boolean);
    }

    const item = flexibleText(
      candidate,
      "",
    );

    return item ? [item] : [];
  }

  function flexibleConfidence(
    candidate: unknown,
  ): number {
    let source = candidate;

    if (
      typeof source === "object" &&
      source !== null &&
      !Array.isArray(source)
    ) {
      const record = source as JsonRecord;

      source = firstDefined(
        record,
        [
          "value",
          "score",
          "confidence",
          "percentage",
          "level",
        ],
      );
    }

    let result = 0.5;

    if (typeof source === "number") {
      result = source;
    } else if (typeof source === "string") {
      const normalized = source
        .trim()
        .toLowerCase()
        .replace(",", ".");

      const fraction = normalized.match(
        /(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/
      );

      if (fraction) {
        result =
          Number(fraction[1]) /
          Number(fraction[2]);
      } else {
        const numeric = normalized.match(
          /\d+(?:\.\d+)?/
        );

        if (numeric) {
          result = Number(numeric[0]);
        } else if (
          normalized.includes("high") ||
          normalized.includes("высок")
        ) {
          result = 0.85;
        } else if (
          normalized.includes("medium") ||
          normalized.includes("средн")
        ) {
          result = 0.6;
        } else if (
          normalized.includes("low") ||
          normalized.includes("низк")
        ) {
          result = 0.35;
        }
      }
    }

    if (result > 1 && result <= 100) {
      result /= 100;
    }

    return Number.isFinite(result) &&
      result >= 0 &&
      result <= 1
      ? result
      : 0.5;
  }

  const answerSource = firstDefined(
    root,
    [
      "answer",
      "analysis",
      "response",
      "position",
      "recommendation",
      "summary",
      "proposedResolution",
      "proposed_resolution",
    ],
  );

  const answer = flexibleText(
    answerSource,
    "",
  );

  // No answer text at all is not a Round 2 position. Before, a placeholder
  // was invented and counted as a paid success (fix-engine, defect 8).
  if (!answer) {
    throw new InvalidModelResponseError(
      "Round 2 answer has no answer or position text.",
    );
  }

  const proposedResolution =
    flexibleText(
      firstDefined(
        root,
        [
          "proposedResolution",
          "proposed_resolution",
          "resolution",
          "proposal",
          "recommendation",
          "nextStep",
          "next_step",
          "answer",
        ],
      ),
      answer,
    );

  const stanceSource = flexibleText(
    firstDefined(
      root,
      [
        "stance",
        "positionChange",
        "position_change",
        "decision",
      ],
    ),
    "maintain",
  ).toLowerCase();

  const stance: RoundTwoStance =
    readStance(stanceSource);

  return {
    stance,
    answer,

    responsesToOthers: flexibleList(
      firstDefined(
        root,
        [
          "responsesToOthers",
          "responses_to_others",
          "responses",
          "counterarguments",
          "replies",
        ],
      ),
    ),

    resolvedPoints: flexibleList(
      firstDefined(
        root,
        [
          "resolvedPoints",
          "resolved_points",
          "agreements",
          "resolved",
        ],
      ),
    ),

    remainingDisagreements: flexibleList(
      firstDefined(
        root,
        [
          "remainingDisagreements",
          "remaining_disagreements",
          "disagreements",
          "unresolvedPoints",
          "unresolved_points",
        ],
      ),
    ),

    proposedResolution,

    confidence: flexibleConfidence(
      firstDefined(
        root,
        [
          "confidence",
          "confidenceScore",
          "confidence_score",
          "confidenceLevel",
          "confidence_level",
        ],
      ),
    ),
  };
}
function extractContent(
  content: unknown,
): string {
  if (typeof content === "string") {
    return content;
  }

  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (
          typeof part === "object" &&
          part !== null &&
          "text" in part &&
          typeof (
            part as {
              text?: unknown;
            }
          ).text === "string"
        ) {
          return (
            part as {
              text: string;
            }
          ).text;
        }

        return "";
      })
      .filter(Boolean)
      .join("\n");
  }

  throw new Error(
    "Model returned no readable content.",
  );
}

// Same limit and marker as the chair (final-synthesizer.ts compactInput).
export const ROUND_TWO_CHALLENGE_LIMIT = 8000;

function compactChallenge(
  value: string,
): string {
  return value.length <= ROUND_TWO_CHALLENGE_LIMIT
    ? value
    : `${value.slice(0, ROUND_TWO_CHALLENGE_LIMIT)}…`;
}

function compactRoundTwoInput(
  role: CouncilRoleSpec,
  roundOne: RoundOneResult,
  comparison: SemanticComparison,
) {
  const ownRoundOne =
    roundOne.roles.find(
      (item) =>
        item.role.id === role.id,
    );

  if (!ownRoundOne) {
    throw new Error(
      `Round 1 result is missing for ${role.name}.`,
    );
  }

  return {
    // Shortened like the chair's input (cost-fast): each of the five
    // roles got the whole challenge again; the role's own Round 1 position
    // and the comparison below carry the analysis.
    challenge:
      compactChallenge(
        roundOne.challenge,
      ),

    councilType:
      roundOne.councilType,

    role: {
      id: role.id,
      name: role.name,
      mission: role.mission,
    },

    ownRoundOnePosition: {
      summary:
        ownRoundOne.decision.summary,

      recommendation:
        ownRoundOne.decision
          .recommendation,

      dissent:
        ownRoundOne.decision.dissent,

      risks:
        ownRoundOne.decision.risks,
    },

    lockedAgreements:
      comparison.agreedPoints,

    disputedPoints:
      comparison.disagreements,

    sharedRisks:
      comparison.sharedRisks,

    unresolvedQuestions:
      comparison.unresolvedQuestions,
  };
}

function buildSystemPrompt(
  role: CouncilRoleSpec,
): string {
  return [
    `You are ${role.name} in Round 2 of MY AI Council.`,
    "",
    `Mission: ${role.mission}`,
    "",
    "Round 2 rules:",
    "- Address only disputed or unresolved points.",
    "- Read the positions of all five roles.",
    "- Explicitly defend, revise, or partially revise your Round 1 position.",
    "- Do not agree merely to create consensus.",
    "- Do not reopen points already marked as agreed unless you find a critical contradiction.",
    "- Do not add unrelated architecture or scope.",
    "- Respond to the strongest opposing argument.",
    "- Propose one practical resolution.",
    "- Reply in the same language as the original challenge.",
    "- Return only the required structured object.",
  ].join("\n");
}

async function callChatModel(
  role: CouncilRoleSpec,
  roundOne: RoundOneResult,
  comparison: SemanticComparison,
): Promise<RoundTwoRoleResult> {
  const key = getApiKey();

  const privacyMode =
    privacyModeForModel(role.model);

  const controller =
    new AbortController();

  const timeoutMs =
    timeoutForModel(role.model);

  const timeout = setTimeout(
    () => controller.abort(),
    timeoutMs,
  );

  const startedAt = Date.now();

  try {
    const response = await fetch(
      `${openRouterBaseUrl()}/chat/completions`,
      {
        method: "POST",

        headers: {
          Authorization:
            `Bearer ${key}`,

          "Content-Type":
            "application/json",

          "HTTP-Referer":
            process.env
              .OPENROUTER_APP_URL ||
            "http://localhost:3000",

          "X-Title":
            process.env
              .OPENROUTER_APP_NAME ||
            "MY AI Council",
        },

        body: JSON.stringify({
          model: role.model,

          messages: [
            {
              role: "system",
              content:
                buildSystemPrompt(role),
            },

            {
              role: "user",
              content: JSON.stringify(
                compactRoundTwoInput(
                  role,
                  roundOne,
                  comparison,
                ),
                null,
                2,
              ),
            },
          ],

          max_tokens: 5000,
          stream: false,

          response_format: {
            type: "json_schema",

            json_schema: {
              name:
                "my_ai_round_two_role",

              strict: true,

              schema:
                roundTwoSchema,
            },
          },

          plugins: [
            {
              id: "response-healing",
            },
          ],

          provider: {
            ...(privacyMode === "zdr"
              ? {
                  zdr: true,
                }
              : {}),

            data_collection: "deny",
            allow_fallbacks: true,
            require_parameters: true,
          },
        }),

        signal: controller.signal,
      },
    );

    const raw =
      await response.text();

    const data =
      JSON.parse(raw) as ChatResponse;

    if (
      !response.ok ||
      data.error
    ) {
      throw new Error(
        data.error?.message ||
          `Model request failed with status ${response.status}.`,
      );
    }

    const choice =
      data.choices?.[0];

    if (!choice?.message) {
      throw new Error(
        "Model returned no completion.",
      );
    }

    const decision =
      parseDecision(
        extractContent(
          choice.message.content ??
          choice.message.reasoning_content ??
          choice.message.reasoning,
        ),
      );

    const usage =
      data.usage || {};

    return {
      role: {
        id: role.id,
        name: role.name,
        requestedModel:
          role.model,
        usedModel:
          data.model || role.model,
      },

      decision,

      telemetry: {
        requestId:
          data.id || null,

        provider:
          data.provider || null,

        privacyMode,

        requestedModel:
          role.model,

        usedModel:
          data.model || role.model,

        latencyMs:
          Date.now() - startedAt,

        promptTokens:
          usage.prompt_tokens || 0,

        completionTokens:
          usage.completion_tokens || 0,

        totalTokens:
          usage.total_tokens || 0,

        reasoningTokens:
          usage
            .completion_tokens_details
            ?.reasoning_tokens || 0,

        cachedTokens:
          usage
            .prompt_tokens_details
            ?.cached_tokens || 0,

        costUsd:
          typeof usage.cost === "number"
            ? usage.cost
            : null,

        finishReason:
          choice.finish_reason || null,
      },
    };
  } catch (error) {
    if (
      error instanceof Error &&
      error.name === "AbortError"
    ) {
      throw new Error(
        `${role.name} exceeded ${timeoutMs}ms timeout.`,
      );
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function callClaude(
  role: CouncilRoleSpec,
  roundOne: RoundOneResult,
  comparison: SemanticComparison,
): Promise<RoundTwoRoleResult> {
  const key = getApiKey();

  const controller =
    new AbortController();

  const timeoutMs =
    timeoutForModel(role.model);

  const timeout = setTimeout(
    () => controller.abort(),
    timeoutMs,
  );

  const startedAt = Date.now();

  try {
    const response = await fetch(
      `${openRouterBaseUrl()}/messages`,
      {
        method: "POST",

        headers: {
          Authorization:
            `Bearer ${key}`,

          "Content-Type":
            "application/json",

          "anthropic-version":
            "2023-06-01",

          "HTTP-Referer":
            process.env
              .OPENROUTER_APP_URL ||
            "http://localhost:3000",

          "X-Title":
            process.env
              .OPENROUTER_APP_NAME ||
            "MY AI Council",
        },

        body: JSON.stringify({
          model: role.model,
          max_tokens: 5000,

          system: [
            buildSystemPrompt(role),
            "",
            "You must call submit_round_two exactly once.",
            "Do not provide the final answer as ordinary text.",
          ].join("\n"),

          messages: [
            {
              role: "user",

              content: JSON.stringify(
                compactRoundTwoInput(
                  role,
                  roundOne,
                  comparison,
                ),
                null,
                2,
              ),
            },
          ],

          tools: [
            {
              name:
                "submit_round_two",

              description:
                "Submit the complete Round 2 position.",

              input_schema:
                roundTwoSchema,
            },
          ],

          tool_choice: {
            type: "tool",
            name: "submit_round_two",
          },

          provider: {
            zdr: true,
            data_collection: "deny",
            allow_fallbacks: true,
          },
        }),

        signal: controller.signal,
      },
    );

    const raw =
      await response.text();

    const data =
      JSON.parse(raw) as AnthropicResponse;

    if (
      !response.ok ||
      data.error
    ) {
      throw new Error(
        data.error?.message ||
          `Claude request failed with status ${response.status}.`,
      );
    }

    const toolBlocks = (
      data.content || []
    ).filter(
      (block) =>
        block.type === "tool_use" &&
        block.name ===
          "submit_round_two",
    );

    if (toolBlocks.length === 0) {
      throw new Error(
        "Claude returned no submit_round_two tool call.",
      );
    }

    let decision:
      | RoundTwoRoleDecision
      | null = null;

    for (const block of toolBlocks) {
      try {
        decision =
          parseDecision(block.input);
      } catch {
        // Используем последний валидный payload.
      }
    }

    if (!decision) {
      throw new Error(
        "Claude returned no valid Round 2 payload.",
      );
    }

    const usage =
      data.usage || {};

    const promptTokens =
      usage.input_tokens ??
      usage.prompt_tokens ??
      0;

    const completionTokens =
      usage.output_tokens ??
      usage.completion_tokens ??
      0;

    return {
      role: {
        id: role.id,
        name: role.name,
        requestedModel:
          role.model,
        usedModel:
          data.model || role.model,
      },

      decision,

      telemetry: {
        requestId:
          data.id || null,

        provider:
          data.provider || null,

        privacyMode: "zdr",

        requestedModel:
          role.model,

        usedModel:
          data.model || role.model,

        latencyMs:
          Date.now() - startedAt,

        promptTokens,
        completionTokens,

        totalTokens:
          usage.total_tokens ??
          promptTokens +
            completionTokens,

        reasoningTokens:
          usage
            .completion_tokens_details
            ?.reasoning_tokens || 0,

        cachedTokens:
          usage
            .cache_read_input_tokens ??
          usage
            .prompt_tokens_details
            ?.cached_tokens ??
          0,

        costUsd:
          typeof usage.cost === "number"
            ? usage.cost
            : null,

        finishReason:
          data.stop_reason || null,
      },
    };
  } catch (error) {
    if (
      error instanceof Error &&
      error.name === "AbortError"
    ) {
      throw new Error(
        `Claude exceeded ${timeoutMs}ms timeout.`,
      );
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function errorMessage(
  error: unknown,
): string {
  return error instanceof Error
    ? error.message
    : "Unknown Round 2 error.";
}

function roundTwoFailuresFromSnapshot(
  snapshot:
    RoundTwoExecutionSnapshot,
): RoundTwoFailure[] {
  return snapshot.roles
    .filter(
      (role) =>
        role.status !==
        "completed",
    )
    .map(
      (role) => ({
        roleId:
          role.roleId,

        roleName:
          role.roleName,

        model:
          role.requestedModel,

        error:
          role.lastError
            ?.message ||
          `Round 2 role ended with status ${role.status}.`,
      }),
    );
}

function roundTwoCostFromRoles(
  roles:
    RoundTwoRoleResult[],
): number {
  return roles.reduce(
    (total, role) =>
      total +
      (
        role.telemetry
          .costUsd ||
        0
      ),
    0,
  );
}

function roundTwoSnapshotIsActive(
  snapshot:
    RoundTwoExecutionSnapshot,
): boolean {
  return (
    snapshot.status ===
      "created" ||
    snapshot.status ===
      "running" ||
    snapshot.roles.some(
      (role) =>
        role.status ===
          "pending" ||
        role.status ===
          "running",
    )
  );
}

async function waitForRoundTwoTerminalSnapshot(
  initial:
    RoundTwoExecutionSnapshot,
): Promise<RoundTwoExecutionSnapshot> {
  let latest =
    initial;

  for (
    let attempt = 0;
    attempt < 390;
    attempt += 1
  ) {
    if (
      !roundTwoSnapshotIsActive(
        latest,
      )
    ) {
      return latest;
    }

    await new Promise<void>(
      (resolve) => {
        setTimeout(
          resolve,
          1000,
        );
      },
    );

    const refreshed =
      await getRoundTwoExecutionSnapshot(
        initial.councilId,
      );

    if (refreshed) {
      latest =
        refreshed;
    }
  }

  return latest;
}

function skippedRoundTwo(
  roundOne:
    RoundOneResult,
): RoundTwoExecutionResult {
  const now =
    new Date().toISOString();

  const roles:
    RoundTwoRoleResult[] =
    roundOne.roles.map(
      (item) => ({
        role: {
          id: item.role.id,
          name: item.role.name,
          requestedModel:
            item.role.requestedModel,
          usedModel:
            item.role.usedModel,
        },

        decision: {
          stance:
            "maintain",

          answer:
            item.decision
              .recommendation,

          responsesToOthers:
            [],

          resolvedPoints:
            [],

          remainingDisagreements:
            [],

          proposedResolution:
            item.decision
              .recommendation,

          confidence:
            item.decision
              .confidence
              .value,
        },

        telemetry: {
          ...item.telemetry,

          requestId: null,
          latencyMs: 0,
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
          reasoningTokens: 0,
          cachedTokens: 0,
          costUsd: 0,

          finishReason:
            "round_two_skipped",
        },
      }),
    );

  return {
    councilId:
      roundOne.councilId,

    status:
      "round_two_completed",

    round: 2,

    councilType:
      roundOne.councilType,

    startedAt: now,
    completedAt: now,
    durationMs: 0,

    roles,

    totals: {
      rolesRequested:
        roles.length,
      rolesCompleted:
        roles.length,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      reasoningTokens: 0,
      cachedTokens: 0,
      costUsd: 0,
    },

    skipped: true,

    duplicateHit:
      false,

    incrementalCostUsd:
      0,
  };
}

export async function runRoundTwo(
  roundOne:
    RoundOneResult,

  comparison:
    SemanticComparison,
): Promise<RoundTwoExecutionResult> {
  // Round 2 needs all five Round 1 positions: the execution snapshot
  // requires exactly 5 roles and every role argues from its own Round 1
  // answer. The old "at least 3" check promised a quorum that never
  // existed (fix-engine, defect 16).
  if (
    roundOne.roles.length !==
    COUNCIL_ROLES.length
  ) {
    throw new Error(
      "Round 2 requires all 5 completed Round 1 roles.",
    );
  }

  // Full agreement: nothing to argue about. Before, this threw
  // "Round 2 is not required." and the user never got a decision, because
  // the UI always calls Round 2 and finalize needs a 5-role Round 2.
  // Now a free, request-less "skipped" Round 2 is returned: every role keeps
  // its Round 1 position, so the chair builds the decision from Round 1
  // (fix-engine, defect 1).
  // speed-skip: also skipped when the comparator agreement is at or
  // above COUNCIL_ROUND2_SKIP_AGREEMENT (default 80 %) and no disagreement is
  // "critical" (nobody is against), see round-two-skip.ts.
  if (
    shouldSkipRoundTwo(
      comparison,
    )
  ) {
    return skippedRoundTwo(
      roundOne,
    );
  }

  const councilId =
    roundOne.councilId;

  const claim =
    await createRoundTwoExecutionSnapshot({
      roundOne,
      comparison,
    });

  if (!claim.created) {
    const existing =
      roundTwoSnapshotIsActive(
        claim.snapshot,
      )
        ? await waitForRoundTwoTerminalSnapshot(
            claim.snapshot,
          )
        : claim.snapshot;

    const completed =
      existing.roles.every(
        (role) =>
          role.status ===
          "completed",
      );

    if (completed) {
      return {
        ...roundTwoResultFromSnapshot(
          existing,
        ),

        duplicateHit:
          true,

        incrementalCostUsd:
          0,
      };
    }

    if (
      !roundTwoSnapshotIsActive(
        existing,
      )
    ) {
      throw new RoundTwoError(
        roundTwoFailuresFromSnapshot(
          existing,
        ),
        councilId,
        true,
        0,
      );
    }

    throw new RoundTwoExecutionInProgressError(
      councilId,
    );
  }

  const startedAtMs =
    Date.now();

  const settled =
    await Promise.allSettled(
      COUNCIL_ROLES.map(
        async (role) => {
          await markRoundTwoRoleRunning(
            councilId,
            role.id,
          );

          try {
            await assertBudgetAvailable(
              councilId,
            );

            const result =
              role.model ===
              "anthropic/claude-opus-5"
                ? await callClaude(
                    role,
                    roundOne,
                    comparison,
                  )
                : await callChatModel(
                    role,
                    roundOne,
                    comparison,
                  );

            if (result.telemetry.costUsd) {
              await recordSpend(
                councilId,
                result.telemetry.costUsd,
              );
            }

            await saveRoundTwoRoleSuccess(
              councilId,
              result,
            );

            return result;
          } catch (error) {
            try {
              await saveRoundTwoRoleFailure(
                councilId,
                role.id,
                error,
              );
            } catch (
              persistenceError
            ) {
              console.error(
                `Could not persist Round 2 failure for ${role.id}:`,
                persistenceError,
              );
            }

            throw error;
          }
        },
      ),
    );

  const roles:
    RoundTwoRoleResult[] =
      [];

  const failures:
    RoundTwoFailure[] =
      [];

  settled.forEach(
    (result, index) => {
      const role =
        COUNCIL_ROLES[index];

      if (
        result.status ===
        "fulfilled"
      ) {
        roles.push(
          result.value,
        );
      } else {
        failures.push({
          roleId:
            role.id,

          roleName:
            role.name,

          model:
            role.model,

          error:
            errorMessage(
              result.reason,
            ),
        });
      }
    },
  );

  await finalizeRoundTwoExecutionSnapshot(
    councilId,
  );

  if (
    failures.length > 0
  ) {
    throw new RoundTwoError(
      failures,
      councilId,
      false,
      roundTwoCostFromRoles(
        roles,
      ),
    );
  }

  const completedAtMs =
    Date.now();

  const totals =
    roles.reduce(
      (total, item) => {
        total.promptTokens +=
          item.telemetry
            .promptTokens;

        total.completionTokens +=
          item.telemetry
            .completionTokens;

        total.totalTokens +=
          item.telemetry
            .totalTokens;

        total.reasoningTokens +=
          item.telemetry
            .reasoningTokens;

        total.cachedTokens +=
          item.telemetry
            .cachedTokens;

        total.costUsd +=
          item.telemetry
            .costUsd ||
          0;

        return total;
      },
      {
        rolesRequested:
          COUNCIL_ROLES.length,

        rolesCompleted:
          roles.length,

        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        reasoningTokens: 0,
        cachedTokens: 0,
        costUsd: 0,
      },
    );

  return {
    councilId,

    status:
      "round_two_completed",

    round: 2,

    councilType:
      roundOne.councilType,

    startedAt:
      new Date(
        startedAtMs,
      ).toISOString(),

    completedAt:
      new Date(
        completedAtMs,
      ).toISOString(),

    durationMs:
      completedAtMs -
      startedAtMs,

    roles,
    totals,

    duplicateHit:
      false,

    incrementalCostUsd:
      totals.costUsd,
  };
}

function roundTwoResultFromSnapshot(
  snapshot:
    RoundTwoExecutionSnapshot,
): RoundTwoResult {
  const roles =
    snapshot.roles
      .map(
        (role) =>
          role.result,
      )
      .filter(
        (
          role,
        ): role is RoundTwoRoleResult =>
          role !== null,
      );

  if (
    roles.length !==
    COUNCIL_ROLES.length
  ) {
    throw new Error(
      "Round 2 snapshot does not contain five completed roles.",
    );
  }

  const startedAt =
    snapshot.startedAt ||
    snapshot.createdAt;

  const completedAt =
    snapshot.completedAt ||
    snapshot.updatedAt;

  const startedAtMs =
    Date.parse(startedAt);

  const completedAtMs =
    Date.parse(completedAt);

  const totals =
    roles.reduce(
      (total, item) => {
        total.promptTokens +=
          item.telemetry.promptTokens;

        total.completionTokens +=
          item.telemetry.completionTokens;

        total.totalTokens +=
          item.telemetry.totalTokens;

        total.reasoningTokens +=
          item.telemetry.reasoningTokens;

        total.cachedTokens +=
          item.telemetry.cachedTokens;

        total.costUsd +=
          item.telemetry.costUsd ||
          0;

        return total;
      },
      {
        rolesRequested:
          COUNCIL_ROLES.length,

        rolesCompleted:
          roles.length,

        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        reasoningTokens: 0,
        cachedTokens: 0,
        costUsd: 0,
      },
    );

  return {
    councilId:
      snapshot.councilId,

    status:
      "round_two_completed",

    round: 2,

    councilType:
      snapshot.roundOne
        .councilType,

    startedAt,
    completedAt,

    durationMs:
      Number.isFinite(
        startedAtMs,
      ) &&
      Number.isFinite(
        completedAtMs,
      )
        ? Math.max(
            0,
            completedAtMs -
              startedAtMs,
          )
        : 0,

    roles,
    totals,
  };
}

export async function retryFailedRoundTwoRoles(
  councilId: string,
): Promise<RoundTwoResult> {
  const snapshot =
    await getRoundTwoExecutionSnapshot(
      councilId,
    );

  if (!snapshot) {
    throw new Error(
      "Round 2 execution snapshot not found.",
    );
  }

  const failedRoles =
    snapshot.roles.filter(
      (role) =>
        role.status ===
        "failed",
    );

  if (
    failedRoles.length === 0
  ) {
    if (
      snapshot.roles.every(
        (role) =>
          role.status ===
          "completed",
      )
    ) {
      return roundTwoResultFromSnapshot(
        snapshot,
      );
    }

    throw new Error(
      "Round 2 execution has no failed roles to retry.",
    );
  }

  await Promise.allSettled(
    failedRoles.map(
      async (failedRole) => {
        const originalRole =
          COUNCIL_ROLES.find(
            (candidate) =>
              candidate.id ===
              failedRole.roleId,
          );

        if (!originalRole) {
          throw new Error(
            `Unknown Round 2 role ${failedRole.roleId}.`,
          );
        }

        // Retry with the configured fallback model instead of
        // hammering the same one that just failed.
        const role: typeof originalRole = {
          ...originalRole,
          model:
            fallbackModelFor(originalRole.model) ??
            originalRole.model,
        };

        await markRoundTwoRoleRunning(
          councilId,
          role.id,
        );

        try {
          await assertBudgetAvailable(
            councilId,
          );

          const result =
            isClaudeNativeMessages(role.model)
              ? await callClaude(
                  role,
                  snapshot.roundOne,
                  snapshot.comparison,
                )
              : await callChatModel(
                  role,
                  snapshot.roundOne,
                  snapshot.comparison,
                );

          if (result.telemetry.costUsd) {
            await recordSpend(
              councilId,
              result.telemetry.costUsd,
            );
          }

          await saveRoundTwoRoleSuccess(
            councilId,
            result,
          );

          return result;
        } catch (error) {
          try {
            await saveRoundTwoRoleFailure(
              councilId,
              role.id,
              error,
            );
          } catch (
            persistenceError
          ) {
            console.error(
              `Could not persist Round 2 retry failure for ${role.id}:`,
              persistenceError,
            );
          }

          throw error;
        }
      },
    ),
  );

  const finalized =
    await finalizeRoundTwoExecutionSnapshot(
      councilId,
    );

  const failures:
    RoundTwoFailure[] =
    finalized.roles
      .filter(
        (role) =>
          role.status !==
          "completed",
      )
      .map(
        (role) => ({
          roleId:
            role.roleId,

          roleName:
            role.roleName,

          model:
            role.requestedModel,

          error:
            role.lastError
              ?.message ||
            "Round 2 role did not complete.",
        }),
      );

  if (
    failures.length > 0
  ) {
    throw new RoundTwoError(
      failures,
      councilId,
    );
  }

  return roundTwoResultFromSnapshot(
    finalized,
  );
}

