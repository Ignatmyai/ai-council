import type {
  RoundOneResult,
} from "./types";

import { openRouterBaseUrl } from "@/lib/openrouter-base-url";

import {
  assertBudgetAvailable,
  recordSpend,
} from "./budget-guard";

import { InvalidModelResponseError } from "./error-codes";

import type {
  SemanticComparison,
} from "./semantic-comparator";

import type {
  RoundTwoResult,
} from "./round-two";
import { openRouterApiKey } from "@/lib/byok/visitor-context";

type JsonRecord =
  Record<string, unknown>;

type OpenRouterResponse = {
  model?: string;
  provider?: string;

  choices?: Array<{
    message?: {
      content?: unknown;
    };
  }>;

  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    cost?: number;
  };

  error?: {
    message?: string;
  };
};

type SynthesisPayload = {
  recommendation: {
    summary: string;
    rationale: string[];
  };

  alternatives: Array<{
    option: string;
    rejectedBecause: string;
  }>;

  assumptions: string[];

  evidence: Array<{
    claim: string;
    basis: string;
    status:
      | "supported"
      | "assumption"
      | "needs_verification";
  }>;

  remainingDissent: Array<{
    topic: string;
    positions: string[];
    impact: string;
  }>;

  risks: Array<{
    risk: string;
    severity:
      | "low"
      | "medium"
      | "high"
      | "critical";
    mitigation: string;
  }>;

  nextActions: string[];
  confidenceRationale: string;
  // history-title: true only when the chair explicitly asks for a human check before acting.
  // Optional in the type: answers without it (old models, lenient parsing) mean "not flagged".
  humanReviewRequired?: boolean;
  humanReviewReason: string;
};

export type FinalDecisionCard =
  SynthesisPayload & {
    decisionId: string;
    protocolVersion: "1.0-alpha";

    councilType:
      RoundOneResult["councilType"];

    agreement: {
      value: number;
      agreedPoints: number;
      disagreements: number;
    };

    confidence: {
      value: number;
      level:
        | "Low"
        | "Medium"
        | "High";
      calibrationStatus:
        "provisional";
      rationale: string;
    };

    humanReview: {
      required: boolean;
      reason: string;
    };

    // speed-skip: true when Round 2 was skipped (the experts agreed);
    // the UI then shows ROUND_TWO_SKIPPED_NOTE and "1 раунд".
    roundTwoSkipped?: boolean;

    execution: {
      roundsUsed: 1 | 2;
      providerCostUsd: number;
      totalTokens: number;
      durationMs: number;
      status: "completed";
    };

    telemetry: {
      requestedModel: string;
      usedModel: string;
      provider: string | null;
      latencyMs: number;
      costUsd: number;
    };
  };

const synthesisSchema = {
  type: "object",
  additionalProperties: false,

  properties: {
    recommendation: {
      type: "object",
      additionalProperties: false,

      properties: {
        summary: {
          type: "string",
        },

        rationale: {
          type: "array",
          items: {
            type: "string",
          },
        },
      },

      required: [
        "summary",
        "rationale",
      ],
    },

    alternatives: {
      type: "array",

      items: {
        type: "object",
        additionalProperties: false,

        properties: {
          option: {
            type: "string",
          },

          rejectedBecause: {
            type: "string",
          },
        },

        required: [
          "option",
          "rejectedBecause",
        ],
      },
    },

    assumptions: {
      type: "array",
      items: {
        type: "string",
      },
    },

    evidence: {
      type: "array",

      items: {
        type: "object",
        additionalProperties: false,

        properties: {
          claim: {
            type: "string",
          },

          basis: {
            type: "string",
          },

          status: {
            type: "string",

            enum: [
              "supported",
              "assumption",
              "needs_verification",
            ],
          },
        },

        required: [
          "claim",
          "basis",
          "status",
        ],
      },
    },

    remainingDissent: {
      type: "array",

      items: {
        type: "object",
        additionalProperties: false,

        properties: {
          topic: {
            type: "string",
          },

          positions: {
            type: "array",
            items: {
              type: "string",
            },
          },

          impact: {
            type: "string",
          },
        },

        required: [
          "topic",
          "positions",
          "impact",
        ],
      },
    },

    risks: {
      type: "array",

      items: {
        type: "object",
        additionalProperties: false,

        properties: {
          risk: {
            type: "string",
          },

          severity: {
            type: "string",

            enum: [
              "low",
              "medium",
              "high",
              "critical",
            ],
          },

          mitigation: {
            type: "string",
          },
        },

        required: [
          "risk",
          "severity",
          "mitigation",
        ],
      },
    },

    nextActions: {
      type: "array",
      items: {
        type: "string",
      },
    },

    confidenceRationale: {
      type: "string",
    },

    humanReviewRequired: {
      type: "boolean",
    },

    humanReviewReason: {
      type: "string",
    },
  },

  required: [
    "recommendation",
    "alternatives",
    "assumptions",
    "evidence",
    "remainingDissent",
    "risks",
    "nextActions",
    "confidenceRationale",
    "humanReviewRequired",
    "humanReviewReason",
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
            part as JsonRecord
          ).text === "string"
        ) {
          return String(
            (part as JsonRecord).text,
          );
        }

        return "";
      })
      .filter(Boolean)
      .join("\n");
  }

  throw new Error(
    "Synthesizer returned no readable content.",
  );
}

function compactText(
  value: string,
  limit = 1800,
): string {
  return value.length <= limit
    ? value
    : `${value.slice(0, limit)}…`;
}

function compactInput(
  roundOne: RoundOneResult,
  comparison: SemanticComparison,
  roundTwo: RoundTwoResult,
) {
  return {
    challenge:
      compactText(
        roundOne.challenge,
        8000,
      ),

    councilType:
      roundOne.councilType,

    // speed-skip: only when Round 2 was skipped, so the chair input of a
    // normal council is unchanged.
    ...(roundTwo.skipped === true
      ? {
          roundTwoSkipped:
            "Round 2 was skipped: the experts agreed (high comparator agreement, no critical disagreement). roundTwo repeats each role's Round 1 position.",
        }
      : {}),

    roundOne: roundOne.roles.map(
      (item) => ({
        roleId: item.role.id,
        roleName: item.role.name,

        recommendation:
          compactText(
            item.decision
              .recommendation,
          ),

        assumptions:
          item.decision
            .assumptions
            .slice(0, 5),

        alternatives:
          item.decision
            .alternatives
            .slice(0, 5),

        evidence:
          item.decision
            .evidence
            .slice(0, 5),
      }),
    ),

    comparison: {
      summary:
        comparison.summary,

      overallAgreement:
        comparison
          .overallAgreement,

      agreedPoints:
        comparison.agreedPoints,

      disagreements:
        comparison.disagreements,

      sharedRisks:
        comparison.sharedRisks,

      unresolvedQuestions:
        comparison
          .unresolvedQuestions,
    },

    roundTwo:
      roundTwo.roles.map(
        (item) => ({
          roleId:
            item.role.id,

          roleName:
            item.role.name,

          stance:
            item.decision.stance,

          answer:
            compactText(
              item.decision.answer,
            ),

          resolvedPoints:
            item.decision
              .resolvedPoints,

          remainingDisagreements:
            item.decision
              .remainingDisagreements,

          proposedResolution:
            compactText(
              item.decision
                .proposedResolution,
            ),

          confidence:
            item.decision
              .confidence,
        }),
      ),
  };
}

function clamp(
  value: number,
): number {
  return Math.max(
    0,
    Math.min(1, value),
  );
}

function calculateConfidence(
  comparison: SemanticComparison,
  roundTwo: RoundTwoResult,
): number {
  const averageRoundTwo =
    roundTwo.roles.reduce(
      (sum, item) =>
        sum +
        item.decision.confidence,
      0,
    ) / roundTwo.roles.length;

  const unresolvedPenalty =
    comparison.unresolvedQuestions
      .length > 0
      ? 0.05
      : 0;

  const disagreementPenalty =
    comparison.disagreements
      .some(
        (item) =>
          item.criticality ===
          "critical",
      )
      ? 0.08
      : 0;

  return clamp(
    comparison.overallAgreement *
      0.6 +
      averageRoundTwo *
        0.4 -
      unresolvedPenalty -
      disagreementPenalty,
  );
}

function confidenceLevel(
  value: number,
): "Low" | "Medium" | "High" {
  if (value >= 0.8) {
    return "High";
  }

  if (value >= 0.6) {
    return "Medium";
  }

  return "Low";
}

function extractJsonObject(
  content: string,
): string {
  const normalized = content
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const firstBrace =
    normalized.indexOf("{");

  const lastBrace =
    normalized.lastIndexOf("}");

  return firstBrace >= 0 &&
    lastBrace > firstBrace
    ? normalized.slice(
        firstBrace,
        lastBrace + 1,
      )
    : normalized;
}

function parseSynthesisPayload(
  content: string,
): SynthesisPayload {
  let parsed: unknown;

  try {
    parsed = JSON.parse(
      extractJsonObject(content),
    );
  } catch {
    throw new InvalidModelResponseError(
      "Synthesizer returned text that is not valid JSON.",
    );
  }

  if (
    typeof parsed !== "object" ||
    parsed === null ||
    Array.isArray(parsed)
  ) {
    throw new InvalidModelResponseError(
      "Synthesizer returned an invalid Decision Card: not a JSON object.",
    );
  }

  const record =
    parsed as JsonRecord;

  const problems: string[] = [];

  const recommendation =
    record.recommendation as
      | JsonRecord
      | undefined;

  if (
    typeof recommendation !== "object" ||
    recommendation === null ||
    typeof recommendation.summary !==
      "string" ||
    !recommendation.summary.trim() ||
    !Array.isArray(
      recommendation.rationale,
    )
  ) {
    problems.push("recommendation");
  }

  for (const key of [
    "alternatives",
    "assumptions",
    "evidence",
    "remainingDissent",
    "risks",
    "nextActions",
  ]) {
    if (!Array.isArray(record[key])) {
      problems.push(key);
    }
  }

  for (const key of [
    "confidenceRationale",
    "humanReviewReason",
  ]) {
    if (typeof record[key] !== "string") {
      problems.push(key);
    }
  }

  if (problems.length > 0) {
    throw new InvalidModelResponseError(
      `Synthesizer returned an invalid Decision Card: missing or wrong ${problems.join(", ")}.`,
    );
  }

  return record as unknown as SynthesisPayload;
}

// history-title: "Требует проверки" only on the chair's explicit flag. A reason without
// humanReviewRequired: true is not a flag (before this change every answer carried a reason).
export function humanReviewFromPayload(
  payload: Pick<
    SynthesisPayload,
    | "humanReviewRequired"
    | "humanReviewReason"
  >,
): FinalDecisionCard["humanReview"] {
  if (
    payload.humanReviewRequired !== true
  ) {
    return {
      required: false,
      reason: "",
    };
  }

  return {
    required: true,

    reason:
      typeof payload.humanReviewReason ===
      "string"
        ? payload.humanReviewReason.trim()
        : "",
  };
}

export const DEFAULT_CHAIR_MODEL = "openai/gpt-5.6-sol-pro";

// Chair (final synthesizer) model (cost-fast). First set wins:
//   1. COUNCIL_CHAIR_MODEL        — new name;
//   2. COUNCIL_SYNTHESIZER_MODEL  — existing name, still honoured (synonym);
//   3. DEFAULT_CHAIR_MODEL        — unchanged default.
export function chairModel(): string {
  return (
    process.env.COUNCIL_CHAIR_MODEL?.trim() ||
    process.env.COUNCIL_SYNTHESIZER_MODEL?.trim() ||
    DEFAULT_CHAIR_MODEL
  );
}

export async function synthesizeFinalDecision(
  roundOne: RoundOneResult,
  comparison: SemanticComparison,
  roundTwo: RoundTwoResult,
): Promise<FinalDecisionCard> {
  const key = getApiKey();

  const model = chairModel();

  // The chair is a paid call of this council: same budget gate and
  // accounting as the experts (fix-engine, defect 14).
  await assertBudgetAvailable(
    roundOne.councilId,
  );

  const startedAt = Date.now();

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
        model,

        messages: [
          {
            role: "system",

            content: [
              "You are the Chair Synthesizer for MY AI Council.",
              "You are not a sixth voting member.",
              "Do not introduce new recommendations or facts.",
              "Synthesize only the supplied Round 1, Comparator, and Round 2 material.",
              "Preserve meaningful dissent and uncertainty.",
              "Do not turn consensus into a claim of truth.",
              "Produce one actionable Decision Card.",
              "Set humanReviewRequired to true only if a person must check this decision before acting on it; then say why in humanReviewReason in one or two sentences. Otherwise set humanReviewRequired to false and humanReviewReason to an empty string.",
              "Reply in the same language as the original challenge.",
              "Return only JSON matching the required schema.",
            ].join("\n"),
          },

          {
            role: "user",

            content:
              JSON.stringify(
                compactInput(
                  roundOne,
                  comparison,
                  roundTwo,
                ),
                null,
                2,
              ),
          },
        ],

        max_tokens: 7000,
        stream: false,

        response_format: {
          type: "json_schema",

          json_schema: {
            name:
              "my_ai_final_decision_card",

            strict: true,
            schema:
              synthesisSchema,
          },
        },

        plugins: [
          {
            id: "response-healing",
          },
        ],

        provider: {
          data_collection: "deny",
          allow_fallbacks: true,
          require_parameters: true,
        },
      }),
    },
  );

  const raw =
    await response.text();

  // A non-JSON body (e.g. an HTML 502 page) keeps its HTTP status in the
  // error (fix-engine, defect 12).
  let data: OpenRouterResponse;

  try {
    data =
      JSON.parse(
        raw,
      ) as OpenRouterResponse;
  } catch {
    throw new Error(
      `Synthesizer returned non-JSON with status ${response.status}.`,
    );
  }

  if (
    !response.ok ||
    data.error
  ) {
    throw new Error(
      data.error?.message ||
        `Synthesizer failed with status ${response.status}.`,
    );
  }

  if (
    typeof data.usage?.cost ===
      "number" &&
    data.usage.cost > 0
  ) {
    await recordSpend(
      roundOne.councilId,
      data.usage.cost,
    );
  }

  const content =
    extractContent(
      data.choices?.[0]
        ?.message?.content,
    );

  // ```json blocks and text around the object are accepted like in every
  // other step (defect 6); the shape is checked before a Decision Card is
  // built from it (defect 7).
  const payload =
    parseSynthesisPayload(
      content,
    );

  const latencyMs =
    Date.now() - startedAt;

  const confidenceValue =
    calculateConfidence(
      comparison,
      roundTwo,
    );

  const synthesisCost =
    data.usage?.cost || 0;

  return {
    ...payload,

    decisionId:
      crypto.randomUUID(),

    protocolVersion:
      "1.0-alpha",

    councilType:
      roundOne.councilType,

    agreement: {
      value:
        comparison
          .overallAgreement,

      agreedPoints:
        comparison
          .agreedPoints.length,

      disagreements:
        comparison
          .disagreements.length,
    },

    confidence: {
      value:
        confidenceValue,

      level:
        confidenceLevel(
          confidenceValue,
        ),

      calibrationStatus:
        "provisional",

      rationale:
        payload
          .confidenceRationale,
    },

    humanReview:
      humanReviewFromPayload(
        payload,
      ),

    roundTwoSkipped:
      roundTwo.skipped === true,

    execution: {
      roundsUsed:
        roundTwo.skipped === true
          ? 1
          : 2,

      providerCostUsd:
        roundOne.totals.costUsd +
        roundTwo.totals.costUsd +
        (comparison.telemetry
          .costUsd || 0) +
        synthesisCost,

      totalTokens:
        roundOne.totals
          .totalTokens +
        roundTwo.totals
          .totalTokens +
        comparison.telemetry
          .totalTokens +
        (data.usage
          ?.total_tokens || 0),

      durationMs:
        roundOne.durationMs +
        roundTwo.durationMs +
        comparison.telemetry
          .latencyMs +
        latencyMs,

      status:
        "completed",
    },

    telemetry: {
      requestedModel:
        model,

      usedModel:
        data.model || model,

      provider:
        data.provider || null,

      latencyMs,

      costUsd:
        synthesisCost,
    },
  };
}
