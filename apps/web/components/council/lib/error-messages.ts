// Plain-Russian texts for failed Council steps (fix-ui).
// Contract with fix-engine: every JSON error answer of app/api/council/** and every failed
// role of Round 1/2 may carry `errorCode` (+ `budgetLimitUsd`, `budgetSpentUsd` for the budget).
// errorCode present -> text by code; absent -> the old text / the raw API message (backward compatible).
import { roleLabel } from "@/components/council/lib/role-labels";

export type CouncilErrorCode =
  | "budget_exhausted"
  | "model_failed"
  | "upstream_unavailable"
  | "invalid_model_response"
  | "retry_not_possible"
  | "internal_error";

const CODES: readonly CouncilErrorCode[] = [
  "budget_exhausted",
  "model_failed",
  "upstream_unavailable",
  "invalid_model_response",
  "retry_not_possible",
  "internal_error",
];

function field(value: unknown, name: string): unknown {
  return typeof value === "object" && value !== null && name in value
    ? (value as Record<string, unknown>)[name]
    : undefined;
}

export function councilErrorCode(value: unknown): CouncilErrorCode | null {
  const code = field(value, "errorCode");
  return typeof code === "string" && (CODES as readonly string[]).includes(code)
    ? (code as CouncilErrorCode)
    : null;
}

// First finite `budgetLimitUsd` among the given objects (role failure, then the response).
export function budgetLimitUsd(...sources: unknown[]): number | null {
  for (const source of sources) {
    const limit = field(source, "budgetLimitUsd");
    if (typeof limit === "number" && Number.isFinite(limit)) return limit;
  }
  return null;
}

export function budgetLimitText(limitUsd: number | null): string {
  return limitUsd === null
    ? "Достигнут лимит бюджета на заседание"
    : `Достигнут лимит бюджета на заседание ($${limitUsd.toFixed(2)})`;
}

// Retry is not offered for these codes: the budget will not grow by itself, and
// "retry_not_possible" means the server has nothing to retry.
export function retryBlocked(code: CouncilErrorCode | null): boolean {
  return code === "budget_exhausted" || code === "retry_not_possible";
}

export function errorCodeMessage(code: CouncilErrorCode, limitUsd: number | null = null): string {
  switch (code) {
    case "budget_exhausted":
      return `${budgetLimitText(limitUsd)}. Повтор не предлагается: он потребовал бы платных запросов сверх лимита.`;
    case "model_failed":
      return "Модель эксперта не ответила или вернула ошибку.";
    case "upstream_unavailable":
      return "Сервис моделей сейчас недоступен или связь с ним оборвалась.";
    case "invalid_model_response":
      return "Модель вернула повреждённый или неполный ответ.";
    case "retry_not_possible":
      return "Повтор этого шага сейчас невозможен. Начните решение заново с брифа.";
    case "internal_error":
      return "Внутренняя ошибка сервиса.";
  }
}

// Short line under an expert's name on a pause screen.
export function roleFailureText(
  failure: unknown,
  response: unknown,
  fallback: string,
): string {
  const code = councilErrorCode(failure) ?? null;
  if (!code) return fallback;
  if (code === "budget_exhausted") return budgetLimitText(budgetLimitUsd(failure, response));
  return errorCodeMessage(code);
}

export type BudgetStop = {
  limitUsd: number | null;
  // cost-fast: the API says the remaining limit covers a retry of the missing experts
  // (retryAllowed: true) and how much it should cost (retryCostUsd). Absent -> no retry, as before.
  retryAllowed: boolean;
  retryCostUsd: number | null;
};

// Budget stop on a pause screen: a failed role or the response itself has budget_exhausted.
export function budgetStop(
  response: { failures?: unknown[] } & object,
): BudgetStop | null {
  const failed = (response.failures ?? []).find(
    (failure) => councilErrorCode(failure) === "budget_exhausted",
  );
  if (failed !== undefined || councilErrorCode(response) === "budget_exhausted") {
    const cost = field(response, "retryCostUsd");
    return {
      limitUsd: budgetLimitUsd(failed, response),
      retryAllowed: field(response, "retryAllowed") === true,
      retryCostUsd: typeof cost === "number" && Number.isFinite(cost) && cost >= 0 ? cost : null,
    };
  }
  return null;
}

// "$0.0041" / "$0.06" — same format as the cost in History (lib/cases/run-metrics.ts).
export function retryPriceText(costUsd: number | null): string {
  if (costUsd === null) return "";
  return ` за ≈ $${costUsd.toFixed(costUsd < 1 ? 4 : 2)}`;
}

// Red block of a budget stop: retry allowed within the remaining limit, or not.
export function budgetStopText(budget: BudgetStop): string {
  return budget.retryAllowed
    ? `${budgetLimitText(budget.limitUsd)}. Остатка лимита хватает на повтор недостающих экспертов` +
        `${retryPriceText(budget.retryCostUsd)}. Готовые заключения сохранены.`
    : `${budgetLimitText(budget.limitUsd)}. Повтор не предлагается: он потребовал бы платных запросов сверх лимита.` +
        " Готовые заключения сохранены — чтобы продолжить, начните решение заново.";
}

// Brief stopped by its own budget limit (cost-fast, /api/briefs/prepare 409 budget_exhausted).
export function briefBudgetMessage(payload: unknown): string | null {
  if (councilErrorCode(payload) !== "budget_exhausted") return null;
  const limit = budgetLimitUsd(payload);
  return (
    (limit === null
      ? "Достигнут лимит бюджета на подготовку брифа"
      : `Достигнут лимит бюджета на подготовку брифа ($${limit.toFixed(2)})`) +
    ". Модели не вызывались, деньги не потрачены. Измените запрос или попробуйте позже."
  );
}

// "Role: reason" lines for a failed retry (reason by code, else the raw API text).
export function failureLines(
  failures: Array<{ roleId?: string; roleName: string; error: string }> | undefined,
  response: unknown,
): string {
  return (failures ?? [])
    .map((failure) => `${roleLabel(failure.roleId, failure.roleName)}: ${roleFailureText(failure, response, failure.error)}`)
    .join("\n");
}

// Error thrown inside the workflow: keeps the API code for the screen that shows it.
export class CouncilStepError extends Error {
  code: CouncilErrorCode | null;

  constructor(message: string, code: CouncilErrorCode | null) {
    super(message);
    this.name = "CouncilStepError";
    this.code = code;
  }
}

// Error for a non-OK API answer: text by code when the API sent one, else the old raw text.
export function apiStepError(payload: unknown, rawMessage: string): CouncilStepError {
  const code = councilErrorCode(payload);
  return new CouncilStepError(
    code ? errorCodeMessage(code, budgetLimitUsd(payload)) : rawMessage,
    code,
  );
}

// Any error caught in the workflow -> text for the user.
// fetch() rejects with TypeError when the connection drops; response.json() throws SyntaxError
// when the server (or a proxy in front of it) answers with something that is not JSON.
export function requestErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof CouncilStepError) return error.message;
  if (error instanceof TypeError) {
    return "Связь с сервисом оборвалась: ответ не получен. Проверьте подключение и повторите.";
  }
  if (error instanceof SyntaxError) {
    return "Сервис вернул неожиданный ответ — возможно, он временно недоступен.";
  }
  return error instanceof Error ? error.message : fallback;
}

export function requestErrorCode(error: unknown): CouncilErrorCode | null {
  return error instanceof CouncilStepError ? error.code : null;
}
