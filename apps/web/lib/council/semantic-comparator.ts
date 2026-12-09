import {
  createHash,
  randomUUID,
} from "node:crypto";

import {
  mkdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";

import path from "node:path";

import type {
  RoundOneResult,
} from "./types";

import {
  assertBudgetAvailable,
  recordSpend,
} from "./budget-guard";

import { InvalidModelResponseError } from "./error-codes";

import { atomicRename } from "@/lib/atomic-rename";
import { openRouterBaseUrl } from "@/lib/openrouter-base-url";
import { dataRoot, openRouterApiKey } from "@/lib/byok/visitor-context";

export type AgreementStrength =
  | "strong"
  | "moderate";

export type DisagreementCriticality =
  | "critical"
  | "important"
  | "optional";

export type ComparisonRiskSeverity =
  | "low"
  | "medium"
  | "high"
  | "critical";

export type SemanticComparison = {
  summary: string;

  overallAgreement: number;

  agreedPoints: Array<{
    topic: string;
    conclusion: string;
    supportingRoleIds: string[];
    strength: AgreementStrength;
  }>;

  disagreements: Array<{
    topic: string;
    criticality: DisagreementCriticality;

    positions: Array<{
      roleId: string;
      roleName: string;
      position: string;
    }>;

    whyItMatters: string;
    roundTwoQuestion: string;
  }>;

  sharedRisks: Array<{
    risk: string;
    severity: ComparisonRiskSeverity;
    supportingRoleIds: string[];
    mitigationDirection: string;
  }>;

  unresolvedQuestions: string[];

  roundTwoRequired: boolean;

  telemetry: {
    requestedModel: string;
    usedModel: string;
    provider: string | null;
    latencyMs: number;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    costUsd: number | null;
    privacyMode: "zdr";
  };
};

export type SemanticComparisonExecutionResult =
  SemanticComparison & {
    duplicateHit:
      boolean;

    incrementalCostUsd:
      number;
  };

export class SemanticComparisonInProgressError
  extends Error {
  constructor(
    public readonly councilId:
      string,
  ) {
    super(
      "An identical semantic comparison is already running.",
    );

    this.name =
      "SemanticComparisonInProgressError";
  }
}

type OpenRouterResponse = {
  id?: string;
  model?: string;
  provider?: string;

  choices?: Array<{
    message?: {
      content?: unknown;
    };

    finish_reason?: string;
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

const comparisonSchema = {
  type: "object",
  additionalProperties: false,

  properties: {
    summary: {
      type: "string",
    },

    overallAgreement: {
      type: "number",
      minimum: 0,
      maximum: 1,
    },

    agreedPoints: {
      type: "array",

      items: {
        type: "object",
        additionalProperties: false,

        properties: {
          topic: {
            type: "string",
          },

          conclusion: {
            type: "string",
          },

          supportingRoleIds: {
            type: "array",
            items: {
              type: "string",
            },
          },

          strength: {
            type: "string",
            enum: [
              "strong",
              "moderate",
            ],
          },
        },

        required: [
          "topic",
          "conclusion",
          "supportingRoleIds",
          "strength",
        ],
      },
    },

    disagreements: {
      type: "array",

      items: {
        type: "object",
        additionalProperties: false,

        properties: {
          topic: {
            type: "string",
          },

          criticality: {
            type: "string",
            enum: [
              "critical",
              "important",
              "optional",
            ],
          },

          positions: {
            type: "array",

            items: {
              type: "object",
              additionalProperties: false,

              properties: {
                roleId: {
                  type: "string",
                },

                roleName: {
                  type: "string",
                },

                position: {
                  type: "string",
                },
              },

              required: [
                "roleId",
                "roleName",
                "position",
              ],
            },
          },

          whyItMatters: {
            type: "string",
          },

          roundTwoQuestion: {
            type: "string",
          },
        },

        required: [
          "topic",
          "criticality",
          "positions",
          "whyItMatters",
          "roundTwoQuestion",
        ],
      },
    },

    sharedRisks: {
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

          supportingRoleIds: {
            type: "array",
            items: {
              type: "string",
            },
          },

          mitigationDirection: {
            type: "string",
          },
        },

        required: [
          "risk",
          "severity",
          "supportingRoleIds",
          "mitigationDirection",
        ],
      },
    },

    unresolvedQuestions: {
      type: "array",
      items: {
        type: "string",
      },
    },

    roundTwoRequired: {
      type: "boolean",
    },
  },

  required: [
    "summary",
    "overallAgreement",
    "agreedPoints",
    "disagreements",
    "sharedRisks",
    "unresolvedQuestions",
    "roundTwoRequired",
  ],
} as const;

function getApiKey(): string {
  const apiKey =
    openRouterApiKey();

  if (!apiKey) {
    throw new Error(
      "OPENROUTER_API_KEY is not configured.",
    );
  }

  return apiKey;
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
    "Comparator returned no readable content.",
  );
}

function extractJson(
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

  if (
    firstBrace >= 0 &&
    lastBrace > firstBrace
  ) {
    return normalized.slice(
      firstBrace,
      lastBrace + 1,
    );
  }

  return normalized;
}

function truncate(
  value: string,
  maximumLength = 2400,
): string {
  if (value.length <= maximumLength) {
    return value;
  }

  return `${value.slice(
    0,
    maximumLength,
  )}…`;
}

function compactList(
  values: string[],
  maximumItems = 8,
): string[] {
  return values
    .slice(0, maximumItems)
    .map((value) =>
      truncate(value),
    );
}

function buildComparisonInput(
  roundOne: RoundOneResult,
) {
  return {
    councilType:
      roundOne.councilType,

    challenge: truncate(
      roundOne.challenge,
      8000,
    ),

    roles: roundOne.roles.map(
      (roleResult) => ({
        roleId:
          roleResult.role.id,

        roleName:
          roleResult.role.name,

        summary: truncate(
          roleResult.decision.summary,
        ),

        recommendation: truncate(
          roleResult.decision
            .recommendation,
        ),

        reasoning: compactList(
          roleResult.decision.reasoning,
        ),

        assumptions: compactList(
          roleResult.decision.assumptions,
        ),

        risks:
          roleResult.decision.risks
            .slice(0, 8)
            .map((risk) => ({
              risk: truncate(
                risk.risk,
              ),

              severity:
                risk.severity,

              mitigation: truncate(
                risk.mitigation,
              ),
            })),

        dissent: compactList(
          roleResult.decision.dissent,
        ),

        nextActions: compactList(
          roleResult.decision
            .nextActions,
        ),
      }),
    ),
  };
}

// Top-level fields required by comparisonSchema. Extra fields are kept.
function assertComparisonShape(
  value: unknown,
): Omit<
  SemanticComparison,
  "telemetry"
> {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value)
  ) {
    throw new InvalidModelResponseError(
      "Comparator returned an invalid comparison: not a JSON object.",
    );
  }

  const record =
    value as Record<string, unknown>;

  const problems: string[] = [];

  if (typeof record.summary !== "string") {
    problems.push("summary");
  }

  if (
    typeof record.overallAgreement !==
      "number" ||
    !Number.isFinite(
      record.overallAgreement,
    )
  ) {
    problems.push("overallAgreement");
  }

  for (const key of [
    "agreedPoints",
    "disagreements",
    "sharedRisks",
    "unresolvedQuestions",
  ]) {
    if (!Array.isArray(record[key])) {
      problems.push(key);
    }
  }

  if (
    typeof record.roundTwoRequired !==
    "boolean"
  ) {
    problems.push("roundTwoRequired");
  }

  if (problems.length > 0) {
    throw new InvalidModelResponseError(
      `Comparator returned an invalid comparison: missing or wrong ${problems.join(", ")}.`,
    );
  }

  return record as unknown as Omit<
    SemanticComparison,
    "telemetry"
  >;
}

async function executeSemanticComparison(
  roundOne: RoundOneResult,
): Promise<SemanticComparison> {
  if (roundOne.roles.length !== 5) {
    throw new Error(
      "Semantic comparison requires exactly five completed Council roles.",
    );
  }

  const apiKey = getApiKey();

  const model =
    resolveComparatorModel();

  const baseUrl =
    openRouterBaseUrl();

  // The comparator is a paid call of this council: same budget gate and
  // accounting as the experts (fix-engine, defect 14).
  await assertBudgetAvailable(
    roundOne.councilId,
  );

  const startedAt = Date.now();

  const response = await fetch(
    `${baseUrl}/chat/completions`,
    {
      method: "POST",

      headers: {
        Authorization:
          `Bearer ${apiKey}`,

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
              "You are the Semantic Comparator for MY AI Council.",
              "",
              "You are not a sixth Council member.",
              "You must not add recommendations, choose a winner, or judge which role is correct.",
              "",
              "Your only tasks are:",
              "- detect semantically equivalent conclusions;",
              "- identify partial agreement;",
              "- preserve material disagreement;",
              "- identify risks raised independently by multiple roles;",
              "- formulate precise questions for Round 2;",
              "- determine whether Round 2 is required.",
              "",
              "Compare meanings, not wording.",
              "Reply in the same language as the original challenge.",
              "Do not treat consensus as proof of truth.",
              "Return only JSON matching the required schema.",
            ].join("\n"),
          },

          {
            role: "user",

            content: JSON.stringify(
              buildComparisonInput(
                roundOne,
              ),
              null,
              2,
            ),
          },
        ],

        max_tokens: 6000,
        stream: false,

        response_format: {
          type: "json_schema",

          json_schema: {
            name:
              "my_ai_semantic_comparison",

            strict: true,

            schema:
              comparisonSchema,
          },
        },

        plugins: [
          {
            id: "response-healing",
          },
        ],

        provider: {
          zdr: true,
          data_collection: "deny",
          allow_fallbacks: true,
          require_parameters: true,
        },
      }),
    },
  );

  const rawResponse =
    await response.text();

  let data: OpenRouterResponse;

  try {
    data = JSON.parse(
      rawResponse,
    ) as OpenRouterResponse;
  } catch {
    throw new Error(
      `Comparator returned non-JSON with status ${response.status}.`,
    );
  }

  if (
    !response.ok ||
    data.error
  ) {
    throw new Error(
      data.error?.message ||
        `Comparator failed with status ${response.status}.`,
    );
  }

  // Record the real cost as soon as the call is known to be paid, even if
  // the answer turns out to be unusable below.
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

  const choice =
    data.choices?.[0];

  if (!choice?.message) {
    throw new Error(
      "Comparator returned no completion.",
    );
  }

  const content = extractContent(
    choice.message.content,
  );

  let parsedJson: unknown;

  try {
    parsedJson = JSON.parse(
      extractJson(content),
    );
  } catch {
    throw new InvalidModelResponseError(
      "Comparator returned text that is not valid JSON.",
    );
  }

  // Check the shape BEFORE it is cached: a broken comparison used to be
  // cached by input hash and served forever (fix-engine, defect 3).
  const parsed =
    assertComparisonShape(
      parsedJson,
    );

  const usage =
    data.usage || {};

  return {
    ...parsed,

    telemetry: {
      requestedModel: model,
      usedModel:
        data.model || model,

      provider:
        data.provider || null,

      latencyMs:
        Date.now() - startedAt,

      promptTokens:
        usage.prompt_tokens || 0,

      completionTokens:
        usage.completion_tokens || 0,

      totalTokens:
        usage.total_tokens || 0,

      costUsd:
        typeof usage.cost === "number"
          ? usage.cost
          : null,

      privacyMode: "zdr",
    },
  };
}

type SemanticComparisonIdentity = {
  inputHash:
    string;

  councilId:
    string;

  model:
    string;
};

type SemanticComparisonCacheRecord = {
  version:
    1;

  protocolVersion:
    "semantic-comparator-v1";

  inputHash:
    string;

  councilId:
    string;

  model:
    string;

  comparison:
    SemanticComparison;

  createdAt:
    string;
};

const semanticComparisonCacheDirectory = (): string =>
  path.join(
    dataRoot(),
    "semantic-comparisons",
  );

const semanticComparisonClaimDirectory = (): string =>
  path.join(
    dataRoot(),
    "semantic-comparison-claims",
  );

function resolveComparatorModel(): string {
  return (
    process.env
      .COUNCIL_COMPARATOR_MODEL
      ?.trim() ||
    "google/gemini-3.1-pro-preview"
  );
}

function isFileSystemError(
  error: unknown,
  code: string,
): boolean {
  return (
    typeof error ===
      "object" &&
    error !== null &&
    "code" in error &&
    (
      error as {
        code?: unknown;
      }
    ).code === code
  );
}

function createSemanticComparisonIdentity(
  roundOne:
    RoundOneResult,
): SemanticComparisonIdentity {
  const model =
    resolveComparatorModel();

  const inputHash =
    createHash("sha256")
      .update(
        JSON.stringify({
          protocolVersion:
            "semantic-comparator-v1",

          model,

          input:
            buildComparisonInput(
              roundOne,
            ),
        }),
      )
      .digest("hex");

  return {
    inputHash,

    councilId:
      roundOne.councilId,

    model,
  };
}

function semanticComparisonCachePath(
  identity:
    SemanticComparisonIdentity,
): string {
  return path.join(
    semanticComparisonCacheDirectory(),
    `${identity.inputHash}.json`,
  );
}

function semanticComparisonClaimPath(
  identity:
    SemanticComparisonIdentity,
): string {
  return path.join(
    semanticComparisonClaimDirectory(),
    identity.inputHash,
  );
}

async function readCachedSemanticComparison(
  identity:
    SemanticComparisonIdentity,
): Promise<
  SemanticComparisonCacheRecord | null
> {
  try {
    const raw =
      await readFile(
        semanticComparisonCachePath(
          identity,
        ),
        "utf8",
      );

    const cached =
      JSON.parse(
        raw,
      ) as SemanticComparisonCacheRecord;

    if (
      cached.version !== 1 ||
      cached.protocolVersion !==
        "semantic-comparator-v1" ||
      cached.inputHash !==
        identity.inputHash ||
      cached.councilId !==
        identity.councilId ||
      cached.model !==
        identity.model ||
      !cached.comparison ||
      !cached.comparison.telemetry
    ) {
      return null;
    }

    return cached;
  } catch (error) {
    if (
      isFileSystemError(
        error,
        "ENOENT",
      )
    ) {
      return null;
    }

    throw error;
  }
}

async function writeCachedSemanticComparison(
  identity:
    SemanticComparisonIdentity,

  comparison:
    SemanticComparison,
): Promise<void> {
  await mkdir(
    semanticComparisonCacheDirectory(),
    {
      recursive:
        true,
    },
  );

  const targetPath =
    semanticComparisonCachePath(
      identity,
    );

  const temporaryPath =
    `${targetPath}.${process.pid}.${randomUUID()}.tmp`;

  const record:
    SemanticComparisonCacheRecord = {
      version:
        1,

      protocolVersion:
        "semantic-comparator-v1",

      inputHash:
        identity.inputHash,

      councilId:
        identity.councilId,

      model:
        identity.model,

      comparison,

      createdAt:
        new Date().toISOString(),
    };

  await writeFile(
    temporaryPath,
    `${JSON.stringify(
      record,
      null,
      2,
    )}
`,
    "utf8",
  );

  await atomicRename(
    temporaryPath,
    targetPath,
  );
}

async function claimSemanticComparison(
  identity:
    SemanticComparisonIdentity,
): Promise<boolean> {
  await mkdir(
    semanticComparisonClaimDirectory(),
    {
      recursive:
        true,
    },
  );

  const claimPath =
    semanticComparisonClaimPath(
      identity,
    );

  try {
    await mkdir(
      claimPath,
    );

    return true;
  } catch (error) {
    if (
      !isFileSystemError(
        error,
        "EEXIST",
      )
    ) {
      throw error;
    }
  }

  try {
    const details =
      await stat(
        claimPath,
      );

    const stale =
      Date.now() -
        details.mtimeMs >
      15 * 60 * 1000;

    if (!stale) {
      return false;
    }

    await rm(
      claimPath,
      {
        recursive:
          true,

        force:
          true,
      },
    );

    try {
      await mkdir(
        claimPath,
      );

      return true;
    } catch (error) {
      if (
        isFileSystemError(
          error,
          "EEXIST",
        )
      ) {
        return false;
      }

      throw error;
    }
  } catch (error) {
    if (
      !isFileSystemError(
        error,
        "ENOENT",
      )
    ) {
      throw error;
    }

    try {
      await mkdir(
        claimPath,
      );

      return true;
    } catch (retryError) {
      if (
        isFileSystemError(
          retryError,
          "EEXIST",
        )
      ) {
        return false;
      }

      throw retryError;
    }
  }
}

async function releaseSemanticComparisonClaim(
  identity:
    SemanticComparisonIdentity,
): Promise<void> {
  await rm(
    semanticComparisonClaimPath(
      identity,
    ),
    {
      recursive:
        true,

      force:
        true,
    },
  );
}

export async function compareRoundOne(
  roundOne:
    RoundOneResult,
): Promise<
  SemanticComparisonExecutionResult
> {
  if (
    roundOne.roles.length !== 5
  ) {
    throw new Error(
      "Semantic comparison requires exactly five completed Council roles.",
    );
  }

  const identity =
    createSemanticComparisonIdentity(
      roundOne,
    );

  const cached =
    await readCachedSemanticComparison(
      identity,
    );

  if (cached) {
    return {
      ...cached.comparison,

      duplicateHit:
        true,

      incrementalCostUsd:
        0,
    };
  }

  const ownsClaim =
    await claimSemanticComparison(
      identity,
    );

  if (!ownsClaim) {
    const completedDuringClaim =
      await readCachedSemanticComparison(
        identity,
      );

    if (completedDuringClaim) {
      return {
        ...completedDuringClaim
          .comparison,

        duplicateHit:
          true,

        incrementalCostUsd:
          0,
      };
    }

    throw new SemanticComparisonInProgressError(
      identity.councilId,
    );
  }

  try {
    const cachedAfterClaim =
      await readCachedSemanticComparison(
        identity,
      );

    if (cachedAfterClaim) {
      return {
        ...cachedAfterClaim
          .comparison,

        duplicateHit:
          true,

        incrementalCostUsd:
          0,
      };
    }

    const comparison =
      await executeSemanticComparison(
        roundOne,
      );

    await writeCachedSemanticComparison(
      identity,
      comparison,
    );

    return {
      ...comparison,

      duplicateHit:
        false,

      incrementalCostUsd:
        comparison.telemetry
          .costUsd ||
        0,
    };
  } finally {
    await releaseSemanticComparisonClaim(
      identity,
    );
  }
}
