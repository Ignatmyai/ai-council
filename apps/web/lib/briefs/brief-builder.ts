import {
  createHash,
  randomUUID,
} from "node:crypto";
import {
  BRIEF_CACHE_VERSION,
  briefCacheKey,
} from "./cache-key";
import {
  clearProgress,
  writeProgress,
} from "./progress-store";
import type { BriefRoleProgress } from "./progress-store";

import {
  mkdir,
  readFile,
  writeFile,
} from "node:fs/promises";

import path from "node:path";

import { atomicRename } from "@/lib/atomic-rename";
import { COUNCIL_ROLES as COUNCIL_ROLES_REGISTRY } from "@/lib/council/registry";
import { openRouterBaseUrl } from "@/lib/openrouter-base-url";
import type { CouncilRoleSpec } from "@/lib/council/types";
import { privacyModeForModel, timeoutForModel, supportsJsonSchema } from "../council/model-capabilities";
import {
  BudgetExceededError,
  briefMaxBudgetUsd,
  recordSpend,
  reserveBudgetSlots,
} from "@/lib/council/budget-guard";
import { dataRoot, openRouterApiKey } from "@/lib/byok/visitor-context";

// Brief model of one role. By default the brief uses the same model as the
// role in Round 1 (registry). Priority, first set wins (cost-fast):
//   1. BRIEF_COUNCIL_MODEL_<ROLE>  — brief model of this one role (existing);
//   2. COUNCIL_BRIEF_MODEL         — one brief model for all five roles (new);
//   3. COUNCIL_MODEL_<ROLE>        — the role's Round 1 model (existing);
//   4. the registry default.
// Without any of these variables the models are exactly as before.
export function briefModelForRole(envKey: string, registryModel: string): string {
  const briefEnvKey = `BRIEF_${envKey}`;
  return (
    process.env[briefEnvKey]?.trim() ||
    process.env.COUNCIL_BRIEF_MODEL?.trim() ||
    process.env[envKey]?.trim() ||
    registryModel
  );
}

const COUNCIL_ROLES: readonly CouncilRoleSpec[] = COUNCIL_ROLES_REGISTRY.map((role) => ({
  ...role,
  model: briefModelForRole(
    `COUNCIL_MODEL_${role.id.toUpperCase()}`,
    role.model,
  ),
}));

// speed-fast-models: with COUNCIL_BRIEF_MODEL set (and no per-role
// BRIEF_COUNCIL_MODEL_<ROLE>), the brief is ONE call to that model that covers
// all five perspectives, instead of five calls to the same model. The answer has
// the same shape and goes through the same merge (up to three clarifying
// questions). Without the variable: five calls, exactly as before.
export const SINGLE_BRIEF_ROLE_ID = "fast_brief_council";
const SINGLE_BRIEF_ROLE_NAME = "Fast Brief Council";

export function singleBriefModel(): string | null {
  const model = process.env.COUNCIL_BRIEF_MODEL?.trim();
  if (!model) return null;
  const perRoleOverride = COUNCIL_ROLES_REGISTRY.some((role) =>
    process.env[`BRIEF_COUNCIL_MODEL_${role.id.toUpperCase()}`]?.trim(),
  );
  return perRoleOverride ? null : model;
}

type BriefCall = {
  id: string;
  name: string;
  model: string;
  systemPrompt: string;
  // max_tokens for the chat / Messages API request.
  chatMaxTokens: number;
  claudeMaxTokens: number;
};

function briefCalls(): BriefCall[] {
  const single = singleBriefModel();
  if (single) {
    return [{
      id: SINGLE_BRIEF_ROLE_ID,
      name: SINGLE_BRIEF_ROLE_NAME,
      model: single,
      systemPrompt: buildSingleSystemPrompt(),
      // One answer stands in for five: more room than one role's share.
      chatMaxTokens: 2400,
      claudeMaxTokens: 2400,
    }];
  }
  return COUNCIL_ROLES.map((role) => ({
    id: role.id,
    name: role.name,
    model: role.model,
    systemPrompt: buildSystemPrompt(role),
    chatMaxTokens: 1400,
    claudeMaxTokens: 1600,
  }));
}

export type BriefRiskLevel =
  | "low"
  | "medium"
  | "high"
  | "critical";

export type CouncilBrief = {
  decision: string;
  context: string[];
  objectives: string[];
  constraints: string[];
  successCriteria: string[];
  knownFacts: string[];
  assumptions: string[];
  unknowns: string[];
  domains: string[];
  riskLevel: BriefRiskLevel;
  clarifyingQuestions: string[];
};

type BriefContribution = CouncilBrief;

type RoleContribution = {
  roleId: string;
  roleName: string;
  model: string;
  contribution: BriefContribution;
  latencyMs: number;
  costUsd: number;
  totalTokens: number;
};

export type BriefFailure = {
  roleId: string;
  roleName: string;
  model: string;
  error: string;
};

export type BriefBuilderResult = {
  briefId: string;
  status:
    | "brief_ready"
    | "needs_clarification";
  sourceText: string;
  brief: CouncilBrief;
  preparedBy: Array<{
    roleId: string;
    roleName: string;
    model: string;
  }>;
  telemetry: {
    durationMs: number;
    providerCostUsd: number;
    totalTokens: number;
    cacheHit: boolean;
  };
};

type JsonRecord =
  Record<string, unknown>;

type ChatResponse = {
  model?: string;
  provider?: string;
  choices?: Array<{
    message?: {
      content?: unknown;
      reasoning_content?: unknown;
      reasoning?: unknown;
    };
  }>;
  usage?: {
    total_tokens?: number;
    cost?: number;
  };
  error?: {
    message?: string;
  };
};

type AnthropicResponse = {
  model?: string;
  provider?: string;
  content?: Array<{
    type?: string;
    name?: string;
    input?: unknown;
  }>;
  usage?: {
    total_tokens?: number;
    input_tokens?: number;
    output_tokens?: number;
    cost?: number;
  };
  error?: {
    message?: string;
  };
};

class BriefModelError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = "BriefModelError";
  }
}

// The brief did not fit its own budget limit (cost-fast). Thrown before
// any paid request; the route answers 409 with errorCode "budget_exhausted".
export class BriefBudgetError extends Error {
  constructor(
    public readonly spentUsd: number,
    public readonly maxBudgetUsd: number,
  ) {
    super(
      "Brief budget limit reached: $" +
        spentUsd.toFixed(4) +
        " spent/reserved of $" +
        maxBudgetUsd.toFixed(2) +
        " limit.",
    );
    this.name = "BriefBudgetError";
  }
}

export class BriefBuilderError extends Error {
  constructor(
    public readonly failures: BriefFailure[],
  ) {
    super(
      "Brief Builder could not complete all five Core Council models.",
    );

    this.name = "BriefBuilderError";
  }
}

const briefCacheDirectory = (): string =>
  path.join(
    dataRoot(),
    "brief-cache",
  );

function briefCachePath(
  sourceText: string,
): string {
  return path.join(
    briefCacheDirectory(),
    `${briefCacheKey(sourceText)}.json`,
  );
}

function isMissingCacheFile(
  error: unknown,
): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  );
}

export async function readCachedBrief(
  sourceText: string,
): Promise<BriefBuilderResult | null> {
  try {
    const raw = await readFile(
      briefCachePath(sourceText),
      "utf8",
    );

    const cached =
      JSON.parse(raw) as BriefBuilderResult;

    if (
      cached.sourceText !== sourceText ||
      !cached.brief ||
      !Array.isArray(cached.preparedBy) ||
      cached.preparedBy.length !==
        briefCalls().length
    ) {
      return null;
    }

    return cached;
  } catch (error) {
    if (isMissingCacheFile(error)) {
      return null;
    }

    throw error;
  }
}

async function writeCachedBrief(
  sourceText: string,
  result: BriefBuilderResult,
): Promise<void> {
  await mkdir(
    briefCacheDirectory(),
    {
      recursive: true,
    },
  );

  const targetPath =
    briefCachePath(sourceText);

  const temporaryPath =
    `${targetPath}.${process.pid}.${randomUUID()}.tmp`;

  await writeFile(
    temporaryPath,
    `${JSON.stringify(result, null, 2)}\n`,
    "utf8",
  );

  await atomicRename(
    temporaryPath,
    targetPath,
  );
}

const briefSchema = {
  type: "object",
  additionalProperties: false,

  properties: {
    decision: {
      type: "string",
    },

    context: {
      type: "array",
      items: {
        type: "string",
      },
    },

    objectives: {
      type: "array",
      items: {
        type: "string",
      },
    },

    constraints: {
      type: "array",
      items: {
        type: "string",
      },
    },

    successCriteria: {
      type: "array",
      items: {
        type: "string",
      },
    },

    knownFacts: {
      type: "array",
      items: {
        type: "string",
      },
    },

    assumptions: {
      type: "array",
      items: {
        type: "string",
      },
    },

    unknowns: {
      type: "array",
      items: {
        type: "string",
      },
    },

    domains: {
      type: "array",
      items: {
        type: "string",
      },
    },

    riskLevel: {
      type: "string",
      enum: [
        "low",
        "medium",
        "high",
        "critical",
      ],
    },

    clarifyingQuestions: {
      type: "array",
      maxItems: 3,
      items: {
        type: "string",
      },
    },
  },

  required: [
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

function cleanText(
  value: string,
): string {
  return value
    .replace(/\s+/g, " ")
    .trim();
}

function asRecord(
  value: unknown,
): JsonRecord {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value)
  ) {
    throw new Error(
      "Brief contribution must be an object.",
    );
  }

  return value as JsonRecord;
}

function readText(
  value: unknown,
  fallback = "",
): string {
  if (typeof value === "string") {
    return cleanText(value);
  }

  if (
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return String(value);
  }

  return fallback;
}

function readList(
  value: unknown,
): string[] {
  if (Array.isArray(value)) {
    return value
      .map((item) =>
        readText(item),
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

function readRiskLevel(
  value: unknown,
): BriefRiskLevel {
  const normalized =
    readText(value)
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

function extractJson(
  value: string,
): string {
  const normalized = value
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

function parseContribution(
  value: unknown,
  fallbackDecision = "",
): BriefContribution {
  const parsed =
    typeof value === "string"
      ? JSON.parse(extractJson(value))
      : value;

  const outer = asRecord(parsed);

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

  const nested = firstDefined(
    outer,
    [
      "brief",
      "councilBrief",
      "council_brief",
      "result",
      "payload",
      "case",
    ],
  );

  const root =
    typeof nested === "object" &&
    nested !== null &&
    !Array.isArray(nested)
      ? asRecord(nested)
      : outer;

  function flexibleText(
    candidate: unknown,
    fallback = "",
  ): string {
    if (typeof candidate === "string") {
      // An empty string counts as a missing value (fix-engine).
      return cleanText(candidate) || fallback;
    }

    if (
      typeof candidate === "number" ||
      typeof candidate === "boolean"
    ) {
      return String(candidate);
    }

    if (Array.isArray(candidate)) {
      return candidate
        .map((item) =>
          flexibleText(item),
        )
        .filter(Boolean)
        .join(" ");
    }

    if (
      typeof candidate === "object" &&
      candidate !== null
    ) {
      const record =
        candidate as JsonRecord;

      const inner = firstDefined(
        record,
        [
          "text",
          "value",
          "title",
          "description",
          "decision",
          "question",
          "objective",
          "summary",
          "content",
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
          flexibleText(item),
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

    if (
      typeof candidate === "object"
    ) {
      const record =
        candidate as JsonRecord;

      const wrapped = firstDefined(
        record,
        [
          "items",
          "values",
          "list",
          "questions",
          "facts",
          "points",
        ],
      );

      if (wrapped !== undefined) {
        return flexibleList(wrapped);
      }
    }

    const single =
      flexibleText(candidate);

    return single ? [single] : [];
  }

  const decision =
    flexibleText(
      firstDefined(
        root,
        [
          "decision",
          "decisionQuestion",
          "decision_question",
          "question",
          "problem",
          "objective",
          "goal",
          "summary",
          "case",
        ],
      ),
      cleanText(fallbackDecision),
    );

  if (!decision) {
    throw new Error(
      "Brief contribution has no decision statement.",
    );
  }

  return {
    decision,

    context: flexibleList(
      firstDefined(
        root,
        [
          "context",
          "background",
          "situation",
          "caseContext",
          "case_context",
        ],
      ),
    ),

    objectives: flexibleList(
      firstDefined(
        root,
        [
          "objectives",
          "goals",
          "aims",
          "desiredOutcomes",
          "desired_outcomes",
        ],
      ),
    ),

    constraints: flexibleList(
      firstDefined(
        root,
        [
          "constraints",
          "limitations",
          "boundaries",
          "restrictions",
        ],
      ),
    ),

    successCriteria: flexibleList(
      firstDefined(
        root,
        [
          "successCriteria",
          "success_criteria",
          "criteria",
          "decisionCriteria",
          "decision_criteria",
        ],
      ),
    ),

    knownFacts: flexibleList(
      firstDefined(
        root,
        [
          "knownFacts",
          "known_facts",
          "facts",
          "confirmedFacts",
          "confirmed_facts",
        ],
      ),
    ),

    assumptions: flexibleList(
      firstDefined(
        root,
        [
          "assumptions",
          "premises",
          "hypotheses",
        ],
      ),
    ),

    unknowns: flexibleList(
      firstDefined(
        root,
        [
          "unknowns",
          "missingInformation",
          "missing_information",
          "informationGaps",
          "information_gaps",
        ],
      ),
    ),

    domains: flexibleList(
      firstDefined(
        root,
        [
          "domains",
          "areas",
          "topics",
          "expertise",
        ],
      ),
    ),

    riskLevel: readRiskLevel(
      firstDefined(
        root,
        [
          "riskLevel",
          "risk_level",
          "risk",
          "criticality",
          "severity",
        ],
      ),
    ),

    clarifyingQuestions: flexibleList(
      firstDefined(
        root,
        [
          "clarifyingQuestions",
          "clarifying_questions",
          "questions",
          "followUpQuestions",
          "follow_up_questions",
          "missingQuestions",
          "missing_questions",
        ],
      ),
    ).slice(0, 3),
  };
}
function extractChatContent(
  value: unknown,
): string {
  if (typeof value === "string") {
    return value;
  }

  if (Array.isArray(value)) {
    return value
      .map((item) => {
        if (
          typeof item === "object" &&
          item !== null &&
          "text" in item &&
          typeof (
            item as {
              text?: unknown;
            }
          ).text === "string"
        ) {
          return (
            item as {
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
    "Model returned no readable brief content.",
  );
}

function buildSystemPrompt(
  role: CouncilRoleSpec,
): string {
  return [
    `You are ${role.name} in the Fast Brief Council.`,
    "",
    "You are not solving the case yet.",
    "Your task is to prepare the user's situation for deeper analysis.",
    "",
    `Professional perspective: ${role.mission}`,
    "",
    "Rules:",
    "- Preserve every fact supplied by the user.",
    "- Never invent missing facts.",
    "- Separate facts from assumptions.",
    "- Identify information that could materially change the final recommendation.",
    "- Ask no more than three important clarifying questions.",
    "- Do not ask cosmetic or low-impact questions.",
    "- Reply in the same language as the user.",
    "- Keep the response concise.",
    "- Return only the required structured object.",
  ].join("\n");
}

// One call for the whole brief (COUNCIL_BRIEF_MODEL): the five role missions in
// one prompt, the same rules and the same output object.
function buildSingleSystemPrompt(): string {
  return [
    `You are the ${SINGLE_BRIEF_ROLE_NAME}: one analyst who prepares the brief from five professional perspectives at once.`,
    "",
    "You are not solving the case yet.",
    "Your task is to prepare the user's situation for deeper analysis.",
    "",
    "Perspectives to cover (all of them, in one combined brief):",
    ...COUNCIL_ROLES.map((role) => `- ${role.name}: ${role.mission}`),
    "",
    "Rules:",
    "- Preserve every fact supplied by the user.",
    "- Never invent missing facts.",
    "- Separate facts from assumptions.",
    "- Identify information that could materially change the final recommendation, from any of the perspectives.",
    "- Ask no more than three important clarifying questions in total: the ones that matter most across all perspectives.",
    "- Do not ask cosmetic or low-impact questions.",
    "- Reply in the same language as the user.",
    "- Keep the response concise.",
    "- Return only the required structured object.",
  ].join("\n");
}

async function callChatModel(
  role: BriefCall,
  sourceText: string,
): Promise<RoleContribution> {
  const apiKey = getApiKey();
  const startedAt = Date.now();

  const privacyMode =
    privacyModeForModel(role.model);

  const controller =
    new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    timeoutForModel(role.model),
  );

  try {
    const response = await fetch(
      `${openRouterBaseUrl()}/chat/completions`,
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
          model: role.model,

          messages: [
            {
              role: "system",
              content:
                role.systemPrompt,
            },

            {
              role: "user",
              content: sourceText,
            },
          ],

          max_tokens: role.chatMaxTokens,
          stream: false,

          ...(supportsJsonSchema(role.model) ? {
            response_format: {
              type: "json_schema",
              json_schema: {
                name: "my_ai_brief_contribution",
                strict: true,
                schema: briefSchema,
              },
            },
            plugins: [{ id: "response-healing" }],
          } : {}),
          provider: {
            ...(privacyMode === "zdr" ? { zdr: true } : {}),
            data_collection: "deny",
            allow_fallbacks: true,
            ...(supportsJsonSchema(role.model) ? { require_parameters: true } : {}),
          },
        }),

        signal: controller.signal,
      },
    );

    const raw =
      await response.text();

    let data: ChatResponse;

    try {
      data =
        JSON.parse(raw) as ChatResponse;
    } catch {
      throw new BriefModelError(
        "Provider returned a non-JSON response.",
        response.status,
      );
    }

    if (
      !response.ok ||
      data.error
    ) {
      throw new BriefModelError(
        data.error?.message ||
          `Provider returned status ${response.status}.`,
        response.status,
      );
    }

    const msg = data.choices?.[0]?.message;
    const content =
      extractChatContent(
        msg?.content ??
        msg?.reasoning_content ??
        msg?.reasoning,
      );

    return {
      roleId: role.id,
      roleName: role.name,

      model:
        data.model || role.model,

      contribution:
        parseContribution(content, sourceText),

      latencyMs:
        Date.now() - startedAt,

      costUsd:
        data.usage?.cost || 0,

      totalTokens:
        data.usage
          ?.total_tokens || 0,
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function callClaude(
  role: BriefCall,
  sourceText: string,
): Promise<RoleContribution> {
  const apiKey = getApiKey();
  const startedAt = Date.now();

  const response = await fetch(
    `${openRouterBaseUrl()}/messages`,
    {
      method: "POST",

      headers: {
        Authorization:
          `Bearer ${apiKey}`,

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
        max_tokens: role.claudeMaxTokens,

        system: [
          role.systemPrompt,
          "",
          "Call submit_brief exactly once.",
          "Do not provide the result as ordinary text.",
        ].join("\n"),

        messages: [
          {
            role: "user",
            content: sourceText,
          },
        ],

        tools: [
          {
            name: "submit_brief",

            description:
              "Submit the structured Fast Brief contribution.",

            input_schema: briefSchema,
          },
        ],

        tool_choice: {
          type: "tool",
          name: "submit_brief",
        },

        provider: {
          zdr: true,
          data_collection: "deny",
          allow_fallbacks: true,
        },
      }),
    },
  );

  const raw =
    await response.text();

  let data: AnthropicResponse;

  try {
    data =
      JSON.parse(raw) as AnthropicResponse;
  } catch {
    throw new BriefModelError(
      "Claude returned a non-JSON response.",
      response.status,
    );
  }

  if (
    !response.ok ||
    data.error
  ) {
    throw new BriefModelError(
      data.error?.message ||
        `Claude returned status ${response.status}.`,
      response.status,
    );
  }

  const toolBlocks = (
    data.content || []
  ).filter(
    (block) =>
      block.type === "tool_use" &&
      block.name === "submit_brief",
  );

  let contribution:
    | BriefContribution
    | null = null;

  for (const block of toolBlocks) {
    try {
      contribution =
        parseContribution(block.input, sourceText);
    } catch {
      // Используем последний валидный payload.
    }
  }

  if (!contribution) {
    const preview = JSON.stringify(
      toolBlocks.map((block) => block.input),
    ).slice(0, 800);

    throw new Error(
      `Claude returned no valid brief payload. Preview: ${preview}`,
    );
  }

  const totalTokens =
    data.usage?.total_tokens ??
    (data.usage?.input_tokens || 0) +
      (data.usage?.output_tokens || 0);

  return {
    roleId: role.id,
    roleName: role.name,

    model:
      data.model || role.model,

    contribution,

    latencyMs:
      Date.now() - startedAt,

    costUsd:
      data.usage?.cost || 0,

    totalTokens,
  };
}

function uniqueList(
  values: string[],
  limit: number,
): string[] {
  const seen =
    new Set<string>();

  const result: string[] = [];

  for (const value of values) {
    const cleaned =
      cleanText(value);

    const key =
      cleaned.toLowerCase();

    if (
      !cleaned ||
      seen.has(key)
    ) {
      continue;
    }

    seen.add(key);
    result.push(cleaned);

    if (result.length >= limit) {
      break;
    }
  }

  return result;
}

function mergeContributions(
  contributions: RoleContribution[],
): CouncilBrief {
  const riskOrder: Record<
    BriefRiskLevel,
    number
  > = {
    low: 1,
    medium: 2,
    high: 3,
    critical: 4,
  };

  const decision =
    contributions
      .map(
        (item) =>
          item.contribution.decision,
      )
      .sort(
        (left, right) =>
          right.length - left.length,
      )[0];

  const riskLevel =
    contributions
      .map(
        (item) =>
          item.contribution.riskLevel,
      )
      .sort(
        (left, right) =>
          riskOrder[right] -
          riskOrder[left],
      )[0];

  return {
    decision,

    context: uniqueList(
      contributions.flatMap(
        (item) =>
          item.contribution.context,
      ),
      12,
    ),

    objectives: uniqueList(
      contributions.flatMap(
        (item) =>
          item.contribution.objectives,
      ),
      8,
    ),

    constraints: uniqueList(
      contributions.flatMap(
        (item) =>
          item.contribution.constraints,
      ),
      10,
    ),

    successCriteria: uniqueList(
      contributions.flatMap(
        (item) =>
          item.contribution
            .successCriteria,
      ),
      8,
    ),

    knownFacts: uniqueList(
      contributions.flatMap(
        (item) =>
          item.contribution.knownFacts,
      ),
      12,
    ),

    assumptions: uniqueList(
      contributions.flatMap(
        (item) =>
          item.contribution.assumptions,
      ),
      10,
    ),

    unknowns: uniqueList(
      contributions.flatMap(
        (item) =>
          item.contribution.unknowns,
      ),
      10,
    ),

    domains: uniqueList(
      contributions.flatMap(
        (item) =>
          item.contribution.domains,
      ),
      8,
    ),

    riskLevel,

    clarifyingQuestions: uniqueList(
      contributions.flatMap(
        (item) =>
          item.contribution
            .clarifyingQuestions,
      ),
      3,
    ),
  };
}

function errorMessage(
  error: unknown,
): string {
  return error instanceof Error
    ? error.message
    : "Unknown Brief Builder error.";
}

export async function readCachedBriefByKey(
  key: string,
): Promise<BriefBuilderResult | null> {
  try {
    const raw = await readFile(
      path.join(briefCacheDirectory(), `${key}.json`),
      "utf8",
    );
    const cached = JSON.parse(raw) as BriefBuilderResult;
    if (
      !cached.brief ||
      !Array.isArray(cached.preparedBy) ||
      cached.preparedBy.length !== briefCalls().length
    ) {
      return null;
    }
    return cached;
  } catch (error) {
    if (isMissingCacheFile(error)) {
      return null;
    }
    return null;
  }
}

export async function prepareCouncilBrief(
  sourceText: string,
): Promise<BriefBuilderResult> {
  const normalizedSource =
    sourceText.trim();

  if (normalizedSource.length < 10) {
    throw new Error(
      "Describe the case in at least 10 characters.",
    );
  }

  const cacheLookupStartedAt =
    Date.now();

  try {
    const cached =
      await readCachedBrief(
        normalizedSource,
      );

    if (cached) {
      return {
        ...cached,

        briefId:
          randomUUID(),

        telemetry: {
          durationMs:
            Date.now() -
            cacheLookupStartedAt,

          providerCostUsd: 0,
          totalTokens: 0,
          cacheHit: true,
        },
      };
    }
  } catch (cacheError) {
    console.warn(
      "Brief cache read failed:",
      cacheError,
    );
  }

  // The brief is part of the budget (cost-fast): its own ledger per
  // brief text with the limit COUNCIL_BRIEF_MAX_BUDGET_USD (default $1).
  // All calls (five, or one with COUNCIL_BRIEF_MODEL) are reserved at once, before any request.
  const briefBudgetId = `brief-${briefCacheKey(normalizedSource)}`;
  // Five role calls, or one call with COUNCIL_BRIEF_MODEL (speed-fast-models).
  const calls = briefCalls();

  try {
    reserveBudgetSlots(
      briefBudgetId,
      calls.length,
      briefMaxBudgetUsd(),
    );
  } catch (budgetError) {
    if (budgetError instanceof BudgetExceededError) {
      throw new BriefBudgetError(
        budgetError.spentUsd,
        budgetError.maxBudgetUsd,
      );
    }

    throw budgetError;
  }

  const startedAt = Date.now();
  let completedCount = 0;
  const roleStatuses: BriefRoleProgress[] = calls.map((role) => ({
    roleId: role.id,
    roleName: role.name,
    status: "running",
  }));
  void writeProgress(normalizedSource, {
    total: calls.length,
    completed: 0,
    roles: roleStatuses,
    startedAt: new Date(startedAt).toISOString(),
  });
  const settled =
    await Promise.allSettled(
      calls.map((role, index) => {
        const rolePromise =
          role.model ===
          "anthropic/claude-opus-5"
            ? callClaude(
                role,
                normalizedSource,
              )
            : callChatModel(
                role,
                normalizedSource,
              );
        return rolePromise.then(
          async (value) => {
            // Real cost replaces the reservation; without a reported cost
            // the flat reservation stays (same rule as the council steps).
            if (value.costUsd > 0) {
              await recordSpend(briefBudgetId, value.costUsd).catch(
                (spendError: unknown) =>
                  console.warn("Brief budget record failed:", spendError),
              );
            }

            completedCount += 1;
            roleStatuses[index] = {
              roleId: role.id,
              roleName: role.name,
              status: "completed",
            };
            void writeProgress(normalizedSource, {
              total: calls.length,
              completed: completedCount,
              roles: roleStatuses,
              startedAt: new Date(startedAt).toISOString(),
            });
            return value;
          },
          (reason) => {
            completedCount += 1;
            roleStatuses[index] = {
              roleId: role.id,
              roleName: role.name,
              status: "failed",
            };
            void writeProgress(normalizedSource, {
              total: calls.length,
              completed: completedCount,
              roles: roleStatuses,
              startedAt: new Date(startedAt).toISOString(),
            });
            throw reason;
          },
        );
      }),
    );

  const contributions:
    RoleContribution[] = [];

  const failures:
    BriefFailure[] = [];

  settled.forEach(
    (result, index) => {
      const role =
        calls[index];

      if (
        result.status ===
        "fulfilled"
      ) {
        contributions.push(
          result.value,
        );
      } else {
        failures.push({
          roleId: role.id,
          roleName: role.name,
          model: role.model,
          error: errorMessage(
            result.reason,
          ),
        });
      }
    },
  );

  if (failures.length > 0) {
    await clearProgress(normalizedSource);
    throw new BriefBuilderError(
      failures,
    );
  }

  const brief =
    mergeContributions(
      contributions,
    );

  const result: BriefBuilderResult = {
    briefId: randomUUID(),

    status:
      brief.clarifyingQuestions.length >
      0
        ? "needs_clarification"
        : "brief_ready",

    sourceText:
      normalizedSource,

    brief,

    preparedBy:
      contributions.map(
        (item) => ({
          roleId: item.roleId,
          roleName: item.roleName,
          model: item.model,
        }),
      ),

    telemetry: {
      durationMs:
        Date.now() - startedAt,

      providerCostUsd:
        contributions.reduce(
          (sum, item) =>
            sum + item.costUsd,
          0,
        ),

      totalTokens:
        contributions.reduce(
          (sum, item) =>
            sum +
            item.totalTokens,
          0,
        ),

      cacheHit: false,
    },
  };

  try {
    await writeCachedBrief(
      normalizedSource,
      result,
    );
    await clearProgress(normalizedSource);
  } catch (cacheError) {
    console.warn(
      "Brief cache write failed:",
      cacheError,
    );
  }

  return result;
}