import { COUNCIL_ROLES } from "./registry";
import {
  assertBudgetAvailable,
  recordSpend,
} from "./budget-guard";

import {
  claimCouncilDuplicate,
  createCouncilDuplicateIdentity,
  releaseCouncilDuplicateClaim,
} from "./duplicate-guard";

import {
  createCouncilExecutionSnapshot,
  finalizeCouncilExecutionSnapshot,
  getCouncilExecutionSnapshot,
  markCouncilRoleRunning,
  saveCouncilRoleFailure,
  saveCouncilRoleSuccess,
} from "./execution-store";

import type {
  CouncilExecutionSnapshot,
} from "./execution-store";
import type {
  CouncilRoleFailure,
  CouncilRoleSpec,
  CouncilType,
  EvidenceStatus,
  RiskSeverity,
  RoleDecision,
  RoleRoundOneResult,
  RoleTelemetry,
  RoundOneResult,
} from "./types";
import { privacyModeForModel, isClaudeNativeMessages, fallbackModelFor } from "./model-capabilities";
import { openRouterApiKey } from "@/lib/byok/visitor-context";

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
};

type OpenRouterResponse = {
  id?: string;
  model?: string;
  provider?: string;
  choices?: Array<{
    message?: {
      content?: unknown;
    };
    finish_reason?: string;
    error?: {
      message?: string;
    };
  }>;
  usage?: OpenRouterUsage;
  error?: {
    message?: string;
  };
};

type AnthropicContentBlock = {
  type?: string;
  id?: string;
  name?: string;
  input?: unknown;
  text?: string;
};

type OpenRouterAnthropicResponse = {
  id?: string;
  model?: string;
  provider?: string;
  content?: AnthropicContentBlock[];
  stop_reason?: string;
  usage?: OpenRouterUsage & {
    input_tokens?: number;
    output_tokens?: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number;
  };
  error?: {
    message?: string;
  };
};

type RoleModelResult = {
  decision: RoleDecision;
  telemetry: RoleTelemetry;
};

class OpenRouterRequestError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = "OpenRouterRequestError";
  }
}

export type RoundOneExecutionResult =
  RoundOneResult & {
    duplicateHit: boolean;
    incrementalCostUsd: number;
  };

export class CouncilRoundError extends Error {
  constructor(
    public readonly failures:
      CouncilRoleFailure[],

    public readonly councilId:
      string,

    public readonly duplicateHit:
      boolean = false,

    public readonly incrementalCostUsd:
      number = 0,
  ) {
    super(
      `Round 1 failed because ${failures.length} required Council role(s) did not complete.`,
    );

    this.name =
      "CouncilRoundError";
  }
}

export class CouncilExecutionInProgressError
  extends Error {
  constructor(
    public readonly councilId:
      string,
  ) {
    super(
      "An identical Council execution is already running.",
    );

    this.name =
      "CouncilExecutionInProgressError";
  }
}

const roleDecisionJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    summary: {
      type: "string",
      description: "A concise summary of this role's independent analysis.",
    },
    recommendation: {
      type: "string",
      description: "The role's recommended course of action.",
    },
    reasoning: {
      type: "array",
      items: {
        type: "string",
      },
      description:
        "The key arguments supporting the recommendation. Include all material arguments.",
    },
    assumptions: {
      type: "array",
      items: {
        type: "string",
      },
      description:
        "Assumptions that could change the recommendation if proven false.",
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
        required: ["option", "rejectedBecause"],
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
          support: {
            type: "string",
          },
          status: {
            type: "string",
            enum: ["supported", "assumption", "needs_verification"],
          },
        },
        required: ["claim", "support", "status"],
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
            enum: ["low", "medium", "high", "critical"],
          },
          mitigation: {
            type: "string",
          },
        },
        required: ["risk", "severity", "mitigation"],
      },
    },
    confidence: {
      type: "object",
      additionalProperties: false,
      properties: {
        value: {
          type: "number",
          minimum: 0,
          maximum: 1,
        },
        rationale: {
          type: "string",
        },
      },
      required: ["value", "rationale"],
    },
    dissent: {
      type: "array",
      items: {
        type: "string",
      },
      description:
        "Important objections this role expects other Council members may raise.",
    },
    nextActions: {
      type: "array",
      items: {
        type: "string",
      },
    },
  },
  required: [
    "summary",
    "recommendation",
    "reasoning",
    "assumptions",
    "alternatives",
    "evidence",
    "risks",
    "confidence",
    "dissent",
    "nextActions",
  ],
} as const;

const roleDecisionJsonTemplate = JSON.stringify(
  {
    summary: "Concise independent summary",
    recommendation: "Recommended course of action",
    reasoning: [
      "Material supporting argument",
    ],
    assumptions: [
      "Assumption that could change the recommendation",
    ],
    alternatives: [
      {
        option: "Alternative option",
        rejectedBecause: "Why this role did not choose it",
      },
    ],
    evidence: [
      {
        claim: "Claim being made",
        support: "Supporting basis or missing verification",
        status: "supported | assumption | needs_verification",
      },
    ],
    risks: [
      {
        risk: "Material risk",
        severity: "low | medium | high | critical",
        mitigation: "Concrete mitigation",
      },
    ],
    confidence: {
      value: 0.8,
      rationale: "Why this confidence level is justified",
    },
    dissent: [
      "Important objection another Council role may raise",
    ],
    nextActions: [
      "Concrete next action",
    ],
  },
  null,
  2,
);

function asRecord(value: unknown, path: string): JsonRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${path} must be an object.`);
  }

  return value as JsonRecord;
}

function readString(value: unknown, path: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${path} must be a non-empty string.`);
  }

  return value.trim();
}

function readNumber(
  value: unknown,
  path: string,
): number {
  let parsedValue: number | null = null;

  if (typeof value === "number") {
    parsedValue = value;
  } else if (typeof value === "string") {
    const normalized = value
      .trim()
      .toLowerCase()
      .replace(",", ".");

    const qualitativeValues: Record<string, number> = {
      "very low": 0.15,
      "low": 0.35,
      "medium": 0.6,
      "moderate": 0.6,
      "medium-high": 0.75,
      "medium high": 0.75,
      "high": 0.85,
      "very high": 0.95,

      "очень низкая": 0.15,
      "очень низкий": 0.15,
      "низкая": 0.35,
      "низкий": 0.35,
      "средняя": 0.6,
      "средний": 0.6,
      "умеренная": 0.6,
      "умеренный": 0.6,
      "выше средней": 0.75,
      "высокая": 0.85,
      "высокий": 0.85,
      "очень высокая": 0.95,
      "очень высокий": 0.95,
    };

    const fractionMatch = normalized.match(
      /(-?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/
    );

    if (fractionMatch) {
      const numerator = Number(fractionMatch[1]);
      const denominator = Number(fractionMatch[2]);

      if (
        Number.isFinite(numerator) &&
        Number.isFinite(denominator) &&
        denominator > 0
      ) {
        parsedValue = numerator / denominator;
      }
    }

    if (parsedValue === null) {
      const numericMatch = normalized.match(
        /-?\d+(?:\.\d+)?/
      );

      if (numericMatch) {
        parsedValue = Number(numericMatch[0]);
      }
    }

    if (parsedValue === null) {
      const exactQualitative =
        qualitativeValues[normalized];

      if (exactQualitative !== undefined) {
        parsedValue = exactQualitative;
      } else {
        const matchedEntry = Object.entries(
          qualitativeValues,
        ).find(([label]) =>
          normalized.includes(label),
        );

        parsedValue =
          matchedEntry?.[1] ?? null;
      }
    }
  }

  if (
    parsedValue === null ||
    !Number.isFinite(parsedValue)
  ) {
    throw new Error(
      `${path} must be a number, percentage, fraction, ` +
        `or recognized confidence label.`,
    );
  }

  // Claude иногда возвращает 85 вместо 0.85.
  if (parsedValue > 1 && parsedValue <= 100) {
    parsedValue /= 100;
  }

  return parsedValue;
}
function readArray(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) {
    throw new Error(`${path} must be an array.`);
  }

  return value;
}

function readStringArray(
  value: unknown,
  path: string,
): string[] {
  if (typeof value === "string") {
    const normalizedItems = value
      .split(/\n+/)
      .map((item) =>
        item
          .replace(/^\s*[-*•\d.)]+\s*/, "")
          .trim(),
      )
      .filter(Boolean);

    return normalizedItems.length > 0
      ? normalizedItems
      : [readString(value, path)];
  }

  return readArray(value, path).map(
    (item, index) =>
      readString(item, `${path}[${index}]`),
  );
}

function readEvidenceStatus(
  value: unknown,
  path: string,
): EvidenceStatus {
  const status = readString(value, path);

  if (
    status !== "supported" &&
    status !== "assumption" &&
    status !== "needs_verification"
  ) {
    throw new Error(`${path} contains an unsupported evidence status.`);
  }

  return status;
}

function readRiskSeverity(
  value: unknown,
  path: string,
): RiskSeverity {
  const severity = readString(value, path);

  if (
    severity !== "low" &&
    severity !== "medium" &&
    severity !== "high" &&
    severity !== "critical"
  ) {
    throw new Error(`${path} contains an unsupported risk severity.`);
  }

  return severity;
}

function extractJsonPayload(content: string): string {
  const normalized = content
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const firstBrace = normalized.indexOf("{");
  const lastBrace = normalized.lastIndexOf("}");

  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return normalized.slice(firstBrace, lastBrace + 1);
  }

  return normalized;
}

function parseRoleDecision(
  content: string,
): RoleDecision {
  let parsed: unknown;

  try {
    parsed = JSON.parse(
      extractJsonPayload(content),
    );
  } catch {
    const preview = content
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 400);

    throw new Error(
      `The model response was not valid JSON. Preview: ${
        preview || "[empty response]"
      }`,
    );
  }

  const root = asRecord(parsed, "response");

  function firstDefined(
    record: JsonRecord,
    keys: readonly string[],
  ): unknown {
    for (const key of keys) {
      const value = record[key];

      if (value !== undefined && value !== null) {
        return value;
      }
    }

    return undefined;
  }

  function normalizeList(
    value: unknown,
  ): unknown[] {
    if (value === undefined || value === null) {
      return [];
    }

    if (Array.isArray(value)) {
      return value;
    }

    if (typeof value === "string") {
      const lines = value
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

      return lines.length > 0
        ? lines
        : [value];
    }

    if (
      typeof value === "object" &&
      value !== null
    ) {
      const record = value as JsonRecord;

      for (const key of [
        "items",
        "values",
        "list",
        "entries",
        "options",
        "points",
        "actions",
        "steps",
        "objections",
        "concerns",
      ]) {
        if (Array.isArray(record[key])) {
          return record[key] as unknown[];
        }
      }
    }

    return [value];
  }

  function flexibleText(
    value: unknown,
    path: string,
    fallback?: string,
  ): string {
    if (typeof value === "string") {
      const normalized = value.trim();

      if (normalized.length > 0) {
        return normalized;
      }
    }

    if (
      typeof value === "number" ||
      typeof value === "boolean"
    ) {
      return String(value);
    }

    if (Array.isArray(value)) {
      const parts = value
        .map((item, index) => {
          try {
            return flexibleText(
              item,
              `${path}[${index}]`,
            );
          } catch {
            return "";
          }
        })
        .filter(Boolean);

      if (parts.length > 0) {
        return parts.join("\n");
      }
    }

    if (
      typeof value === "object" &&
      value !== null
    ) {
      const record = value as JsonRecord;

      const candidate = firstDefined(
        record,
        [
          "text",
          "summary",
          "recommendation",
          "description",
          "option",
          "claim",
          "risk",
          "action",
          "title",
          "name",
          "value",
          "reasoning",
          "rationale",
          "content",
        ],
      );

      if (
        candidate !== undefined &&
        candidate !== value
      ) {
        return flexibleText(
          candidate,
          path,
          fallback,
        );
      }

      const serialized = JSON.stringify(value);

      if (
        serialized &&
        serialized !== "{}"
      ) {
        return serialized;
      }
    }

    if (fallback !== undefined) {
      return fallback;
    }

    throw new Error(
      `${path} must contain readable text.`,
    );
  }

  function flexibleStringList(
    value: unknown,
    path: string,
  ): string[] {
    return normalizeList(value)
      .map((item, index) => {
        try {
          return flexibleText(
            item,
            `${path}[${index}]`,
          );
        } catch {
          return "";
        }
      })
      .filter(Boolean);
  }

  function flexibleEvidenceStatus(
    value: unknown,
  ): EvidenceStatus {
    if (typeof value !== "string") {
      return "needs_verification";
    }

    const normalized = value
      .trim()
      .toLowerCase();

    if (
      normalized.includes("support") ||
      normalized.includes("confirm") ||
      normalized.includes("подтверж")
    ) {
      return "supported";
    }

    if (
      normalized.includes("assum") ||
      normalized.includes("предполож")
    ) {
      return "assumption";
    }

    return "needs_verification";
  }

  function flexibleRiskSeverity(
    value: unknown,
  ): RiskSeverity {
    if (typeof value !== "string") {
      return "medium";
    }

    const normalized = value
      .trim()
      .toLowerCase();

    if (
      normalized.includes("critical") ||
      normalized.includes("критичес")
    ) {
      return "critical";
    }

    if (
      normalized.includes("high") ||
      normalized.includes("высок")
    ) {
      return "high";
    }

    if (
      normalized.includes("low") ||
      normalized.includes("низк")
    ) {
      return "low";
    }

    return "medium";
  }

  const recommendationSource =
    firstDefined(
      root,
      [
        "recommendation",
        "decision",
        "proposal",
        "recommendedAction",
        "recommended_action",
        "summary",
      ],
    );

  const summarySource =
    firstDefined(
      root,
      [
        "summary",
        "overview",
        "analysisSummary",
        "analysis_summary",
        "recommendation",
      ],
    );

  const recommendation = flexibleText(
    recommendationSource ?? summarySource,
    "response.recommendation",
  );

  const summary = flexibleText(
    summarySource ?? recommendation,
    "response.summary",
    recommendation,
  );

  const alternatives = normalizeList(
    firstDefined(
      root,
      [
        "alternatives",
        "alternativeOptions",
        "alternative_options",
        "optionsConsidered",
        "options_considered",
      ],
    ),
  )
    .map((item, index) => {
      if (
        typeof item === "object" &&
        item !== null &&
        !Array.isArray(item)
      ) {
        const record = item as JsonRecord;

        const option = flexibleText(
          firstDefined(
            record,
            [
              "option",
              "alternative",
              "name",
              "title",
              "proposal",
              "description",
            ],
          ) ?? item,
          `response.alternatives[${index}].option`,
        );

        const rejectedBecause =
          flexibleText(
            firstDefined(
              record,
              [
                "rejectedBecause",
                "rejected_because",
                "reason",
                "rationale",
                "whyNot",
                "why_not",
                "tradeoff",
              ],
            ),
            `response.alternatives[${index}].rejectedBecause`,
            "The role did not provide a separate rejection reason.",
          );

        return {
          option,
          rejectedBecause,
        };
      }

      return {
        option: flexibleText(
          item,
          `response.alternatives[${index}]`,
        ),
        rejectedBecause:
          "The role did not provide a separate rejection reason.",
      };
    })
    .filter(
      (item) => item.option.length > 0,
    );

  const evidence = normalizeList(
    firstDefined(
      root,
      [
        "evidence",
        "sources",
        "supportingEvidence",
        "supporting_evidence",
        "facts",
      ],
    ),
  )
    .map((item, index) => {
      if (
        typeof item === "object" &&
        item !== null &&
        !Array.isArray(item)
      ) {
        const record = item as JsonRecord;

        return {
          claim: flexibleText(
            firstDefined(
              record,
              [
                "claim",
                "assertion",
                "fact",
                "title",
                "text",
                "statement",
              ],
            ) ?? item,
            `response.evidence[${index}].claim`,
          ),

          support: flexibleText(
            firstDefined(
              record,
              [
                "support",
                "source",
                "basis",
                "evidence",
                "description",
                "context",
              ],
            ),
            `response.evidence[${index}].support`,
            "No separate supporting source was provided.",
          ),

          status: flexibleEvidenceStatus(
            firstDefined(
              record,
              [
                "status",
                "evidenceStatus",
                "evidence_status",
                "type",
              ],
            ),
          ),
        };
      }

      return {
        claim: flexibleText(
          item,
          `response.evidence[${index}]`,
        ),
        support:
          "No separate supporting source was provided.",
        status:
          "needs_verification" as EvidenceStatus,
      };
    })
    .filter(
      (item) => item.claim.length > 0,
    );

  const risks = normalizeList(
    firstDefined(
      root,
      [
        "risks",
        "criticalRisks",
        "critical_risks",
        "riskItems",
        "risk_items",
        "concerns",
      ],
    ),
  )
    .map((item, index) => {
      if (
        typeof item === "object" &&
        item !== null &&
        !Array.isArray(item)
      ) {
        const record = item as JsonRecord;

        return {
          risk: flexibleText(
            firstDefined(
              record,
              [
                "risk",
                "description",
                "threat",
                "concern",
                "title",
                "name",
              ],
            ) ?? item,
            `response.risks[${index}].risk`,
          ),

          severity: flexibleRiskSeverity(
            firstDefined(
              record,
              [
                "severity",
                "level",
                "criticality",
                "priority",
              ],
            ),
          ),

          mitigation: flexibleText(
            firstDefined(
              record,
              [
                "mitigation",
                "response",
                "control",
                "recommendation",
                "action",
                "solution",
              ],
            ),
            `response.risks[${index}].mitigation`,
            "Mitigation must be defined during the challenge round.",
          ),
        };
      }

      return {
        risk: flexibleText(
          item,
          `response.risks[${index}]`,
        ),
        severity:
          "medium" as RiskSeverity,
        mitigation:
          "Mitigation must be defined during the challenge round.",
      };
    })
    .filter(
      (item) => item.risk.length > 0,
    );

  const confidenceSource =
    firstDefined(
      root,
      [
        "confidence",
        "confidenceScore",
        "confidence_score",
        "confidenceLevel",
        "confidence_level",
      ],
    );

  let confidenceValue = 0.5;
  let confidenceRationale =
    "Controller fallback: no valid confidence value was provided.";

  try {
    if (
      typeof confidenceSource === "object" &&
      confidenceSource !== null &&
      !Array.isArray(confidenceSource)
    ) {
      const record =
        confidenceSource as JsonRecord;

      const rawValue = firstDefined(
        record,
        [
          "value",
          "score",
          "confidence",
          "level",
          "percentage",
        ],
      );

      if (rawValue !== undefined) {
        confidenceValue = readNumber(
          rawValue,
          "response.confidence.value",
        );
      }

      confidenceRationale =
        flexibleText(
          firstDefined(
            record,
            [
              "rationale",
              "reason",
              "explanation",
              "basis",
            ],
          ),
          "response.confidence.rationale",
          confidenceRationale,
        );
    } else if (
      confidenceSource !== undefined
    ) {
      confidenceValue = readNumber(
        confidenceSource,
        "response.confidence",
      );

      confidenceRationale =
        "The role returned a scalar confidence value.";
    }
  } catch {
    confidenceValue = 0.5;
    confidenceRationale =
      "Controller fallback: malformed role confidence.";
  }

  if (
    !Number.isFinite(confidenceValue) ||
    confidenceValue < 0 ||
    confidenceValue > 1
  ) {
    confidenceValue = 0.5;
    confidenceRationale =
      "Controller fallback: confidence was outside the accepted range.";
  }

  return {
    summary,
    recommendation,

    reasoning: flexibleStringList(
      firstDefined(
        root,
        [
          "reasoning",
          "rationale",
          "arguments",
          "analysis",
          "keyArguments",
          "key_arguments",
        ],
      ),
      "response.reasoning",
    ),

    assumptions: flexibleStringList(
      firstDefined(
        root,
        [
          "assumptions",
          "premises",
          "conditions",
          "unknowns",
        ],
      ),
      "response.assumptions",
    ),

    alternatives,
    evidence,
    risks,

    confidence: {
      value: confidenceValue,
      rationale: confidenceRationale,
    },

    dissent: flexibleStringList(
      firstDefined(
        root,
        [
          "dissent",
          "objections",
          "concerns",
          "counterarguments",
          "counter_arguments",
        ],
      ),
      "response.dissent",
    ),

    nextActions: flexibleStringList(
      firstDefined(
        root,
        [
          "nextActions",
          "next_actions",
          "actions",
          "nextSteps",
          "next_steps",
          "recommendations",
        ],
      ),
      "response.nextActions",
    ),
  };
}
function extractContent(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }

  if (Array.isArray(content)) {
    const text = content
      .map((part) => {
        if (
          typeof part === "object" &&
          part !== null &&
          "text" in part &&
          typeof (part as { text?: unknown }).text === "string"
        ) {
          return (part as { text: string }).text;
        }

        return "";
      })
      .filter(Boolean)
      .join("\n");

    if (text) {
      return text;
    }
  }

  throw new Error("The model returned no readable text content.");
}

function getPositiveInteger(
  environmentName: string,
  fallback: number,
): number {
  const rawValue = process.env[environmentName];

  if (!rawValue) {
    return fallback;
  }

  const parsed = Number.parseInt(rawValue, 10);

  return Number.isFinite(parsed) && parsed > 0
    ? parsed
    : fallback;
}

function requestTimeoutMsForModel(
  model: string,
): number {
  if (model === "moonshotai/kimi-k3") {
    return getPositiveInteger(
      "COUNCIL_KIMI_TIMEOUT_MS",
      360000,
    );
  }

  if (model === "z-ai/glm-5.2") {
    return getPositiveInteger(
      "COUNCIL_GLM_TIMEOUT_MS",
      360000,
    );
  }

  return getPositiveInteger(
    "COUNCIL_REQUEST_TIMEOUT_MS",
    180000,
  );
}

function buildSystemPrompt(role: CouncilRoleSpec): string {
  return [
    `You are ${role.name}, one of five mandatory independent roles in MY AI Council.`,
    "",
    "This is Round 1.",
    "Work independently.",
    "You have not seen and must not assume the opinions of other Council roles.",
    "Do not seek consensus.",
    "",
    `Mission: ${role.mission}`,
    "",
    "Focus areas:",
    ...role.focus.map((item) => `- ${item}`),
    "",
    "Forbidden behavior:",
    ...role.forbidden.map((item) => `- ${item}`),
    "",
    "Required JSON structure:",
    roleDecisionJsonTemplate,
    "",
    "Quality rules:",
    "- Analyze the problem deeply and practically.",
    "- Distinguish facts, assumptions, and claims requiring verification.",
    "- Never fabricate sources or evidence.",
    "- State missing information that could materially change the answer.",
    "- Preserve important objections instead of hiding them.",
    "- Recommend concrete next actions.",
    "- Reply in the same language as the user's challenge.",
    "- Return only valid JSON matching the required schema.",
  ].join("\n");
}

function buildUserPrompt(
  challenge: string,
  councilType: CouncilType,
): string {
  return [
    `Council type: ${councilType}`,
    "",
    "Challenge:",
    challenge,
    "",
    "Provide your complete independent Round 1 analysis.",
  ].join("\n");
}

function useStructuredOutputForModel(
  model: string,
): boolean {
  // Claude Opus 5 via the current Bedrock ZDR endpoint rejects
  // response_format. It still receives the exact JSON template
  // and must return one JSON object without markdown.
  return model !== "anthropic/claude-opus-5";
}

function getApiKey(): string {
  const apiKey = openRouterApiKey();

  if (!apiKey) {
    throw new Error(
      "OPENROUTER_API_KEY is not configured on the server.",
    );
  }

  return apiKey;
}

function isFatalCredentialError(error: unknown): boolean {
  return (
    error instanceof OpenRouterRequestError &&
    (error.status === 401 ||
      error.status === 402 ||
      error.status === 403)
  );
}

function isTransientError(error: unknown): boolean {
  if (error instanceof OpenRouterRequestError) {
    return (
      error.status === undefined ||
      error.status === 429 ||
      error.status === 502 ||
      error.status === 503 ||
      error.status === 504
    );
  }

  // Node fetch normally reports transport/network failures
  // as TypeError. Local JSON/schema errors are not retried.
  return error instanceof TypeError;
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

async function callOpenRouterOnce(
  role: CouncilRoleSpec,
  challenge: string,
  councilType: CouncilType,
  structuredOutput: boolean,
): Promise<RoleModelResult> {
  const apiKey = getApiKey();

  const baseUrl = (
    process.env.OPENROUTER_BASE_URL ||
    "https://openrouter.ai/api/v1"
  ).replace(/\/$/, "");

  const appName =
    process.env.OPENROUTER_APP_NAME || "MY AI Council";

  const appUrl =
    process.env.OPENROUTER_APP_URL ||
    "http://localhost:3000";

  const maxOutputTokens = getPositiveInteger(
    "COUNCIL_MAX_OUTPUT_TOKENS",
    10000,
  );

  const timeoutMs =
    requestTimeoutMsForModel(role.model);

  const controller = new AbortController();

  const timeout = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  const startedAt = Date.now();

  try {
    const privacyMode = privacyModeForModel(role.model);

    const requestBody: Record<string, unknown> = {
      model: role.model,
      messages: [
        {
          role: "system",
          content: buildSystemPrompt(role),
        },
        {
          role: "user",
          content: buildUserPrompt(challenge, councilType),
        },
      ],
      max_tokens: maxOutputTokens,
      stream: false,
      provider: {
        ...(privacyMode === "zdr" ? { zdr: true } : {}),
        data_collection: "deny",
        allow_fallbacks: true,
        require_parameters: structuredOutput,
      },
    };

    if (structuredOutput) {
      requestBody.plugins = [{ id: "response-healing" }];
      requestBody.response_format = {
        type: "json_schema",
        json_schema: {
          name: "my_ai_council_role_decision",
          strict: true,
          schema: roleDecisionJsonSchema,
        },
      };
    }

    const response = await fetch(
      `${baseUrl}/chat/completions`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "HTTP-Referer": appUrl,
          "X-Title": appName,
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      },
    );

    const rawResponse = await response.text();

    let data: OpenRouterResponse;

    try {
      data = JSON.parse(rawResponse) as OpenRouterResponse;
    } catch {
      throw new OpenRouterRequestError(
        `OpenRouter returned a non-JSON response with status ${response.status}.`,
        response.status,
      );
    }

    if (!response.ok || data.error) {
      throw new OpenRouterRequestError(
        data.error?.message ||
          `OpenRouter request failed with status ${response.status}.`,
        response.status,
      );
    }

    const choice = data.choices?.[0];

    if (!choice?.message) {
      throw new OpenRouterRequestError(
        "OpenRouter returned no completion choice.",
      );
    }

    if (choice.error?.message) {
      throw new OpenRouterRequestError(choice.error.message);
    }

    const content = extractContent(choice.message.content);
    const decision = parseRoleDecision(content);

    const usage = data.usage;

    return {
      decision,
      telemetry: {
        requestId: data.id || null,
        provider: data.provider || null,
        privacyMode,
        requestedModel: role.model,
        usedModel: data.model || role.model,
        latencyMs: Date.now() - startedAt,
        promptTokens: usage?.prompt_tokens || 0,
        completionTokens: usage?.completion_tokens || 0,
        totalTokens: usage?.total_tokens || 0,
        reasoningTokens:
          usage?.completion_tokens_details?.reasoning_tokens || 0,
        cachedTokens:
          usage?.prompt_tokens_details?.cached_tokens || 0,
        costUsd:
          typeof usage?.cost === "number" ? usage.cost : null,
        finishReason: choice.finish_reason || null,
      },
    };
  } catch (error) {
    if (
      error instanceof Error &&
      error.name === "AbortError"
    ) {
      throw new OpenRouterRequestError(
        `The request exceeded the ${timeoutMs}ms timeout.`,
        408,
      );
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function callClaudeMessagesOnce(
  role: CouncilRoleSpec,
  challenge: string,
  councilType: CouncilType,
): Promise<RoleModelResult> {
  const apiKey = getApiKey();

  const baseUrl = (
    process.env.OPENROUTER_BASE_URL ||
    "https://openrouter.ai/api/v1"
  ).replace(/\/$/, "");

  const appName =
    process.env.OPENROUTER_APP_NAME ||
    "MY AI Council";

  const appUrl =
    process.env.OPENROUTER_APP_URL ||
    "http://localhost:3000";

  const maxOutputTokens = getPositiveInteger(
    "COUNCIL_MAX_OUTPUT_TOKENS",
    10000,
  );

  const timeoutMs = getPositiveInteger(
    "COUNCIL_REQUEST_TIMEOUT_MS",
    180000,
  );

  const controller = new AbortController();

  const timeout = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  const startedAt = Date.now();

  try {
    const response = await fetch(
      `${baseUrl}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "anthropic-version": "2023-06-01",
          "HTTP-Referer": appUrl,
          "X-Title": appName,
        },
        body: JSON.stringify({
          model: role.model,
          max_tokens: maxOutputTokens,

          system: [
            buildSystemPrompt(role),
            "",
            "You must call submit_role_decision exactly once.",
            "Do not return the final decision as ordinary text.",
            "Put the complete independent analysis into the tool input.",
          ].join("\n"),

          messages: [
            {
              role: "user",
              content: buildUserPrompt(
                challenge,
                councilType,
              ),
            },
          ],

          tools: [
            {
              name: "submit_role_decision",
              description:
                "Submit the complete structured independent decision of this Council role.",
              input_schema: roleDecisionJsonSchema,
            },
          ],

          tool_choice: {
            type: "tool",
            name: "submit_role_decision",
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

    const rawResponse = await response.text();

    let data: OpenRouterAnthropicResponse;

    try {
      data = JSON.parse(
        rawResponse,
      ) as OpenRouterAnthropicResponse;
    } catch {
      throw new OpenRouterRequestError(
        `OpenRouter Messages API returned non-JSON with status ${response.status}.`,
        response.status,
      );
    }

    if (!response.ok || data.error) {
      throw new OpenRouterRequestError(
        data.error?.message ||
          `OpenRouter Messages request failed with status ${response.status}.`,
        response.status,
      );
    }

    const toolBlocks = (
      data.content || []
    ).filter(
      (block) =>
        block.type === "tool_use" &&
        block.name ===
          "submit_role_decision",
    );

    if (toolBlocks.length === 0) {
      throw new Error(
        "Claude returned no submit_role_decision tool call.",
      );
    }

    let decision: RoleDecision | null = null;
    let lastValidationError: unknown;

    for (const toolBlock of toolBlocks) {
      try {
        const serializedInput = JSON.stringify(
          toolBlock.input,
        );

        if (!serializedInput) {
          continue;
        }

        // Если Claude уточнил вывод вторым tool call,
        // используем последний валидный результат.
        decision = parseRoleDecision(
          serializedInput,
        );
      } catch (error) {
        lastValidationError = error;
      }
    }

    if (!decision) {
      throw lastValidationError instanceof Error
        ? lastValidationError
        : new Error(
            "Claude returned tool calls, but none contained a valid Decision Card.",
          );
    }

    if (toolBlocks.length > 1) {
      console.warn(
        `Claude returned ${toolBlocks.length} submit_role_decision tool calls; the last valid payload was used.`,
      );
    }

    const usage = data.usage;

    const promptTokens =
      usage?.input_tokens ??
      usage?.prompt_tokens ??
      0;

    const completionTokens =
      usage?.output_tokens ??
      usage?.completion_tokens ??
      0;

    const totalTokens =
      usage?.total_tokens ??
      promptTokens + completionTokens;

    const reasoningTokens =
      usage
        ?.completion_tokens_details
        ?.reasoning_tokens ?? 0;

    const cachedTokens =
      usage?.cache_read_input_tokens ??
      usage
        ?.prompt_tokens_details
        ?.cached_tokens ??
      0;

    return {
      decision,

      telemetry: {
        requestId: data.id || null,
        provider: data.provider || null,

        privacyMode: "zdr",

        requestedModel: role.model,
        usedModel:
          data.model || role.model,

        latencyMs:
          Date.now() - startedAt,

        promptTokens,
        completionTokens,
        totalTokens,
        reasoningTokens,
        cachedTokens,

        costUsd:
          typeof usage?.cost === "number"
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
      throw new OpenRouterRequestError(
        `Claude request exceeded the ${timeoutMs}ms timeout.`,
        408,
      );
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function callRoleModel(
  role: CouncilRoleSpec,
  challenge: string,
  councilType: CouncilType,
): Promise<RoleModelResult> {
  const runWithModel = (activeRole: CouncilRoleSpec) =>
    isClaudeNativeMessages(activeRole.model)
      ? callClaudeMessagesOnce(
          activeRole,
          challenge,
          councilType,
        )
      : callOpenRouterOnce(
          activeRole,
          challenge,
          councilType,
          true,
        );

  let lastError: unknown;

  for (
    let attempt = 1;
    attempt <= 2;
    attempt += 1
  ) {
    // On the retry attempt, switch to this model's configured
    // fallback (if one exists) instead of hammering the same
    // model that just failed or timed out.
    const activeRole: CouncilRoleSpec =
      attempt === 2
        ? {
            ...role,
            model: fallbackModelFor(role.model) ?? role.model,
          }
        : role;

    try {
      return await runWithModel(activeRole);
    } catch (error) {
      lastError = error;

      if (isFatalCredentialError(error)) {
        throw error;
      }

      if (
        attempt === 2 ||
        !isTransientError(error)
      ) {
        throw error;
      }

      await wait(1000);
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(
        "The required Council role could not complete.",
      );
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return "Unknown model execution error.";
}

async function waitForExistingRoundOneSnapshot(
  councilId: string,
): Promise<
  CouncilExecutionSnapshot | null
> {
  for (
    let attempt = 0;
    attempt < 50;
    attempt += 1
  ) {
    const snapshot =
      await getCouncilExecutionSnapshot(
        councilId,
      );

    if (snapshot) {
      return snapshot;
    }

    await wait(100);
  }

  return null;
}

function existingRoundOneResultOrThrow(
  snapshot:
    CouncilExecutionSnapshot,
): RoundOneExecutionResult {
  const stillRunning =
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
    );

  if (stillRunning) {
    throw new CouncilExecutionInProgressError(
      snapshot.councilId,
    );
  }

  const completed =
    snapshot.roles.every(
      (role) =>
        role.status ===
        "completed",
    );

  if (completed) {
    return {
      ...roundOneResultFromSnapshot(
        snapshot,
      ),

      duplicateHit: true,
      incrementalCostUsd: 0,
    };
  }

  throw new CouncilRoundError(
    roundOneFailuresFromSnapshot(
      snapshot,
    ),
    snapshot.councilId,
    true,
    0,
  );
}

export async function runIndependentRoundOne(
  challenge: string,
  councilType: CouncilType,
): Promise<RoundOneExecutionResult> {
  const identity =
    createCouncilDuplicateIdentity(
      challenge,
      councilType,
    );

  let ownsClaim =
    await claimCouncilDuplicate(
      identity,
    );

  if (!ownsClaim) {
    const existing =
      await waitForExistingRoundOneSnapshot(
        identity.councilId,
      );

    if (existing) {
      return existingRoundOneResultOrThrow(
        existing,
      );
    }

    await releaseCouncilDuplicateClaim(
      identity,
    );

    ownsClaim =
      await claimCouncilDuplicate(
        identity,
      );
  }

  if (!ownsClaim) {
    throw new CouncilExecutionInProgressError(
      identity.councilId,
    );
  }

  const councilId =
    identity.councilId;

  const previousSnapshot =
    await getCouncilExecutionSnapshot(
      councilId,
    );

  if (previousSnapshot) {
    return existingRoundOneResultOrThrow(
      previousSnapshot,
    );
  }

  const startedAtMs =
    Date.now();

  const startedAt =
    new Date(
      startedAtMs,
    ).toISOString();

  try {
    await createCouncilExecutionSnapshot({
      councilId,
      challenge,
      councilType,
    });
  } catch (error) {
    await releaseCouncilDuplicateClaim(
      identity,
    );

    throw error;
  }

  const settledResults =
    await Promise.allSettled(
      COUNCIL_ROLES.map(
        async (
          role,
        ): Promise<RoleRoundOneResult> => {
          try {
            await markCouncilRoleRunning(
              councilId,
              role.id,
            );

            await assertBudgetAvailable(
              councilId,
            );

            const result =
              await callRoleModel(
                role,
                challenge,
                councilType,
              );

            if (
              result.telemetry.costUsd
            ) {
              await recordSpend(
                councilId,
                result.telemetry
                  .costUsd,
              );
            }

            const roleResult:
              RoleRoundOneResult = {
                role: {
                  id:
                    role.id,

                  name:
                    role.name,

                  requestedModel:
                    role.model,

                  usedModel:
                    result.telemetry
                      .usedModel,
                },

                decision:
                  result.decision,

                telemetry:
                  result.telemetry,
              };

            await saveCouncilRoleSuccess(
              councilId,
              roleResult,
            );

            return roleResult;
          } catch (error) {
            try {
              await saveCouncilRoleFailure(
                councilId,
                role.id,
                error,
              );
            } catch (persistenceError) {
              console.error(
                `Could not persist failure for Council role ${role.id}:`,
                persistenceError,
              );
            }

            throw error;
          }
        },
      ),
    );

  const completedRoles: RoleRoundOneResult[] = [];
  const failures: CouncilRoleFailure[] = [];

  settledResults.forEach((result, index) => {
    const role = COUNCIL_ROLES[index];

    if (result.status === "fulfilled") {
      completedRoles.push(result.value);
      return;
    }

    failures.push({
      roleId: role.id,
      roleName: role.name,
      model: role.model,
      error: errorMessage(result.reason),
    });
  });

  await finalizeCouncilExecutionSnapshot(
    councilId,
  );

  if (failures.length > 0) {
    const incrementalCostUsd =
      roundOneTotalsFromRoles(
        completedRoles,
      ).costUsd;

    throw new CouncilRoundError(
      failures,
      councilId,
      false,
      incrementalCostUsd,
    );
  }

  const completedAtMs = Date.now();

  const totals = completedRoles.reduce(
    (current, roleResult) => {
      current.promptTokens +=
        roleResult.telemetry.promptTokens;
      current.completionTokens +=
        roleResult.telemetry.completionTokens;
      current.totalTokens += roleResult.telemetry.totalTokens;
      current.reasoningTokens +=
        roleResult.telemetry.reasoningTokens;
      current.cachedTokens +=
        roleResult.telemetry.cachedTokens;
      current.costUsd +=
        roleResult.telemetry.costUsd || 0;

      return current;
    },
    {
      rolesRequested: COUNCIL_ROLES.length,
      rolesCompleted: completedRoles.length,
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
    status: "round_one_completed",
    round: 1,
    councilType,
    challenge,
    startedAt,
    completedAt: new Date(completedAtMs).toISOString(),
    durationMs: completedAtMs - startedAtMs,
    roles: completedRoles,
    totals,

    duplicateHit: false,

    incrementalCostUsd:
      totals.costUsd,
  };
}

function roundOneTotalsFromRoles(
  roles: RoleRoundOneResult[],
): RoundOneResult["totals"] {
  return roles.reduce(
    (totals, roleResult) => {
      totals.promptTokens +=
        roleResult.telemetry.promptTokens;

      totals.completionTokens +=
        roleResult.telemetry.completionTokens;

      totals.totalTokens +=
        roleResult.telemetry.totalTokens;

      totals.reasoningTokens +=
        roleResult.telemetry.reasoningTokens;

      totals.cachedTokens +=
        roleResult.telemetry.cachedTokens;

      totals.costUsd +=
        roleResult.telemetry.costUsd || 0;

      return totals;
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
}

function roundOneFailuresFromSnapshot(
  snapshot: CouncilExecutionSnapshot,
): CouncilRoleFailure[] {
  return snapshot.roles
    .filter(
      (role) =>
        role.status !== "completed",
    )
    .map((role) => ({
      roleId: role.roleId,
      roleName: role.roleName,
      model: role.requestedModel,

      error:
        role.lastError?.message ||
        `Role ended with status ${role.status}.`,
    }));
}

function roundOneResultFromSnapshot(
  snapshot: CouncilExecutionSnapshot,
): RoundOneResult {
  const completedRoles =
    snapshot.roles
      .map((role) => role.result)
      .filter(
        (
          result,
        ): result is RoleRoundOneResult =>
          result !== null,
      );

  if (
    completedRoles.length !==
    COUNCIL_ROLES.length
  ) {
    throw new CouncilRoundError(
      roundOneFailuresFromSnapshot(
        snapshot,
      ),
      snapshot.councilId,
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

  return {
    councilId:
      snapshot.councilId,

    status:
      "round_one_completed",

    round: 1,

    councilType:
      snapshot.councilType,

    challenge:
      snapshot.challenge,

    startedAt,
    completedAt,

    durationMs:
      Number.isFinite(startedAtMs) &&
      Number.isFinite(completedAtMs)
        ? Math.max(
            0,
            completedAtMs -
              startedAtMs,
          )
        : 0,

    roles:
      completedRoles,

    totals:
      roundOneTotalsFromRoles(
        completedRoles,
      ),
  };
}

export async function retryFailedRoundOneRoles(
  councilId: string,
): Promise<RoundOneResult> {
  const snapshot =
    await getCouncilExecutionSnapshot(
      councilId,
    );

  if (!snapshot) {
    throw new Error(
      "Council execution snapshot not found.",
    );
  }

  if (
    snapshot.status === "completed"
  ) {
    return roundOneResultFromSnapshot(
      snapshot,
    );
  }

  if (
    snapshot.roles.some(
      (role) =>
        role.status === "running",
    )
  ) {
    throw new Error(
      "Council execution is still running.",
    );
  }

  const failedRoles =
    snapshot.roles.filter(
      (role) =>
        role.status === "failed",
    );

  if (failedRoles.length === 0) {
    throw new Error(
      "Council execution has no failed roles to retry.",
    );
  }

  await Promise.allSettled(
    failedRoles.map(
      async (storedRole) => {
        const role =
          COUNCIL_ROLES.find(
            (candidate) =>
              candidate.id ===
              storedRole.roleId,
          );

        if (!role) {
          throw new Error(
            `Council role ${storedRole.roleId} is no longer registered.`,
          );
        }

        await markCouncilRoleRunning(
          councilId,
          role.id,
        );

        try {
          // A retry is a paid call: same budget gate and accounting as the
          // first run (fix-engine; before, retries bypassed the limit).
          await assertBudgetAvailable(
            councilId,
          );

          const modelResult =
            await callRoleModel(
              role,
              snapshot.challenge,
              snapshot.councilType,
            );

          if (
            modelResult.telemetry.costUsd
          ) {
            await recordSpend(
              councilId,
              modelResult.telemetry
                .costUsd,
            );
          }

          const roleResult:
            RoleRoundOneResult = {
              role: {
                id: role.id,
                name: role.name,

                requestedModel:
                  role.model,

                usedModel:
                  modelResult.telemetry
                    .usedModel,
              },

              decision:
                modelResult.decision,

              telemetry:
                modelResult.telemetry,
            };

          await saveCouncilRoleSuccess(
            councilId,
            roleResult,
          );

          return roleResult;
        } catch (error) {
          try {
            await saveCouncilRoleFailure(
              councilId,
              role.id,
              error,
            );
          } catch (
            persistenceError
          ) {
            console.error(
              `Could not persist retry failure for Council role ${role.id}:`,
              persistenceError,
            );
          }

          throw error;
        }
      },
    ),
  );

  const finalized =
    await finalizeCouncilExecutionSnapshot(
      councilId,
    );

  if (
    finalized.status !==
    "completed"
  ) {
    throw new CouncilRoundError(
      roundOneFailuresFromSnapshot(
        finalized,
      ),
      councilId,
    );
  }

  return roundOneResultFromSnapshot(
    finalized,
  );
}
