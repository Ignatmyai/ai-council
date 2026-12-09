// Machine-readable error codes for app/api/council/** (fix-engine,
// contract with fix-ui). Every JSON error answer of those routes and
// every failed role (Round 1 / Round 2 `failures`) carries `errorCode`.
//
// Most failures reach the routes only as a message string (role failures
// are persisted in snapshots as { message }), so the classification works
// on the error name, an optional HTTP status and the message text.

import { budgetRetryOffer } from "./budget-guard";

export type CouncilErrorCode =
  | "budget_exhausted"
  | "model_failed"
  | "upstream_unavailable"
  | "invalid_model_response"
  | "retry_not_possible"
  | "internal_error";

// Thrown when a model answered, but not in the expected shape.
export class InvalidModelResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidModelResponseError";
  }
}

function readStatus(error: unknown): number | undefined {
  if (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    typeof (error as { status?: unknown }).status === "number"
  ) {
    return (error as { status: number }).status;
  }

  return undefined;
}

function readName(error: unknown): string {
  return error instanceof Error ? error.name : "";
}

function readMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return typeof error === "string" ? error : String(error ?? "");
}

const BUDGET_PATTERN = /exceeded budget/i;

const UPSTREAM_PATTERN =
  /status (408|429|502|503|504)\b|timeout|timed out|rate limit|unavailable|fetch failed|network|socket|econnreset|econnrefused|enotfound|terminated|aborted|other side closed|non-json/i;

const INVALID_PATTERN =
  /json|invalid|must be|must contain|no readable|no completion|no decision|empty response|unsupported|missing|not a valid|returned no/i;

// `fallback` is used when nothing specific is recognised:
// "model_failed" for a failed expert/model call, "internal_error" elsewhere.
export function councilErrorCode(
  error: unknown,
  fallback: CouncilErrorCode = "internal_error",
): CouncilErrorCode {
  const name = readName(error);
  const message = readMessage(error);
  const status = readStatus(error);

  if (name === "BudgetExceededError" || BUDGET_PATTERN.test(message)) {
    return "budget_exhausted";
  }

  if (
    name === "AbortError" ||
    status === 408 ||
    status === 429 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    (error instanceof TypeError && /fetch|network/i.test(message)) ||
    UPSTREAM_PATTERN.test(message)
  ) {
    return "upstream_unavailable";
  }

  if (
    name === "InvalidModelResponseError" ||
    name === "SyntaxError" ||
    INVALID_PATTERN.test(message)
  ) {
    return "invalid_model_response";
  }

  return fallback;
}

// "Council run exceeded budget: $0.1200 spent/reserved of $0.10 limit."
export function budgetFromMessage(
  message: string,
): { budgetSpentUsd: number; budgetLimitUsd: number } | null {
  const match = message.match(
    /\$([\d.]+) spent\/reserved of \$([\d.]+) limit/,
  );

  if (!match) {
    return null;
  }

  const spent = Number(match[1]);
  const limit = Number(match[2]);

  return Number.isFinite(spent) && Number.isFinite(limit)
    ? { budgetSpentUsd: spent, budgetLimitUsd: limit }
    : null;
}

// Fields for a route's error JSON built from a thrown error.
// Errors raised by the comparator/chair call itself ("Comparator ...",
// "Synthesizer ...") default to model_failed, anything else to `fallback`.
export function errorCodeFields(
  error: unknown,
  fallback: CouncilErrorCode = "internal_error",
): {
  errorCode: CouncilErrorCode;
  budgetLimitUsd?: number;
  budgetSpentUsd?: number;
} {
  const message = readMessage(error);
  const modelFallback: CouncilErrorCode =
    /^(Comparator|Synthesizer)\b/.test(message) ? "model_failed" : fallback;
  const errorCode = councilErrorCode(error, modelFallback);

  if (errorCode === "budget_exhausted") {
    if (
      typeof error === "object" &&
      error !== null &&
      typeof (error as { spentUsd?: unknown }).spentUsd === "number" &&
      typeof (error as { maxBudgetUsd?: unknown }).maxBudgetUsd === "number"
    ) {
      return {
        errorCode,
        budgetLimitUsd: (error as { maxBudgetUsd: number }).maxBudgetUsd,
        budgetSpentUsd: (error as { spentUsd: number }).spentUsd,
      };
    }

    return { errorCode, ...(budgetFromMessage(message) ?? {}) };
  }

  return { errorCode };
}

type FailureLike = {
  error: string;
};

// Adds errorCode to every failed role. The code is computed from the
// original message, so it must run BEFORE a route masks the message.
export function withFailureCodes<T extends FailureLike>(
  failures: T[],
): Array<T & { errorCode: CouncilErrorCode }> {
  return failures.map((failure) => ({
    ...failure,
    errorCode: councilErrorCode(failure.error, "model_failed"),
  }));
}

// Average real cost of the completed roles of a round snapshot
// (roles[].result.telemetry.costUsd > 0), null when none is known.
export function averageCompletedRoleCost(
  roles: unknown,
): number | null {
  if (!Array.isArray(roles)) {
    return null;
  }

  const costs = roles
    .map(
      (role) =>
        (role as {
          result?: { telemetry?: { costUsd?: unknown } } | null;
        } | null)?.result?.telemetry?.costUsd,
    )
    .filter(
      (value): value is number =>
        typeof value === "number" &&
        Number.isFinite(value) &&
        value > 0,
    );

  return costs.length > 0
    ? costs.reduce((sum, value) => sum + value, 0) / costs.length
    : null;
}

export type RoundBudgetContext = {
  councilId: string;
  // Snapshot roles, used for the average real cost of a completed role.
  roles?: unknown;
};

// Top-level code of a "round incomplete" answer plus budget numbers
// when a role was stopped by the budget guard.
// With `budget` (cost-fast) a budget stop also says whether the
// remaining limit allows a retry of the failed roles and its expected cost:
// retryAllowed, retryCostUsd, budgetRemainingUsd. errorCode is unchanged.
export function incompleteRoundErrorFields(
  failures: FailureLike[],
  budget?: RoundBudgetContext,
): {
  errorCode: CouncilErrorCode;
  budgetLimitUsd?: number;
  budgetSpentUsd?: number;
  retryAllowed?: boolean;
  retryCostUsd?: number;
  budgetRemainingUsd?: number;
} {
  const budgetFailure = failures.find(
    (failure) =>
      councilErrorCode(failure.error, "model_failed") === "budget_exhausted",
  );

  if (budgetFailure) {
    const numbers = budgetFromMessage(budgetFailure.error);

    return {
      errorCode: "budget_exhausted",
      ...(numbers ?? {}),
      ...(budget
        ? budgetRetryOffer(
            budget.councilId,
            failures.length,
            averageCompletedRoleCost(budget.roles),
          )
        : {}),
    };
  }

  const codes = failures.map((failure) =>
    councilErrorCode(failure.error, "model_failed"),
  );

  if (codes.length > 0 && codes.every((code) => code === codes[0])) {
    return { errorCode: codes[0] };
  }

  return { errorCode: "model_failed" };
}
