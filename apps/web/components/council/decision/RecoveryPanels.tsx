// Step 3: paused round + retry of the missing experts (moved 1:1 from app/page.tsx).
// fix-ui: reason per expert by errorCode, budget stop without a paid retry.
// cost-fast: a budget stop offers the retry with its price when the API says the remaining
// limit covers it (retryAllowed + retryCostUsd); otherwise "Повтор недоступен" as before.
import {
  budgetStop,
  budgetStopText,
  retryBlocked,
  retryPriceText,
  roleFailureText,
} from "@/components/council/lib/error-messages";
import { roleLabel } from "@/components/council/lib/role-labels";
import type {
  CouncilIncompleteResponse,
  RoundTwoIncompleteResponse,
} from "@/components/council/types";
import type { CouncilWorkflow } from "@/components/council/use-council-workflow";

type RoundOneRecoveryPanelProps = Pick<
  CouncilWorkflow,
  | "recoveryError"
  | "stepErrorCode"
  | "resetDecisionResults"
  | "retryingRoundOne"
  | "retryFailedRoundOne"
> & {
  roundOneRecovery: CouncilIncompleteResponse;
};

export function RoundOneRecoveryPanel({
  roundOneRecovery,
  recoveryError,
  stepErrorCode,
  resetDecisionResults,
  retryingRoundOne,
  retryFailedRoundOne,
}: RoundOneRecoveryPanelProps) {
  const budget =
    budgetStop(roundOneRecovery);

  const canRetry =
    (!budget || budget.retryAllowed) &&
    !retryBlocked(stepErrorCode);

  return (
    <div className="space-y-7 py-4">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-400">
          Анализ приостановлен
        </p>

        <h2 className="mt-3 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
          {
            roundOneRecovery
              .execution
              ?.rolesCompleted ??
            Math.max(
              0,
              5 -
                roundOneRecovery
                  .failures
                  .length,
            )
          }{" "}
          из{" "}
          {
            roundOneRecovery
              .execution
              ?.rolesRequested ??
            5
          }{" "}
          экспертов завершили работу
        </h2>

        <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">
          Готовые заключения сохранены.
          Повторно запускаются и
          оплачиваются только
          недостающие эксперты.
        </p>
      </div>

      <div className="rounded-2xl border border-amber-500/20 bg-amber-500/5 p-5">
        <p className="text-sm font-medium text-amber-100">
          Временно не ответили
        </p>

        <div className="mt-4 space-y-3">
          {roundOneRecovery.failures.map(
            (failure) => (
              <div
                key={failure.roleId}
                className="flex items-center justify-between gap-4 rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-3"
              >
                <div>
                  <p className="text-sm font-medium text-white">
                    {roleLabel(
                      failure.roleId,
                      failure.roleName,
                    )}
                  </p>

                  <p className="mt-1 text-xs text-zinc-600">
                    {roleFailureText(
                      failure,
                      roundOneRecovery,
                      "Временная ошибка ответа модели",
                    )}
                  </p>
                </div>

                <span className="shrink-0 rounded-full border border-amber-500/20 bg-amber-500/10 px-3 py-1 text-xs text-amber-200">
                  {canRetry
                    ? "Ожидает повтора"
                    : "Повтор недоступен"}
                </span>
              </div>
            ),
          )}
        </div>
      </div>

      {budget && (
        <div className="whitespace-pre-wrap rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm leading-6 text-red-200">
          {budgetStopText(budget)}
        </div>
      )}

      {recoveryError && (
        <div className="whitespace-pre-wrap rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm leading-6 text-red-200">
          {recoveryError}
        </div>
      )}

      <div className="flex justify-end border-t border-zinc-800 pt-6">
        {canRetry ? (
          <button
            type="button"
            disabled={
              retryingRoundOne
            }
            onClick={() =>
              void retryFailedRoundOne()
            }
            className="inline-flex min-h-12 items-center justify-center rounded-xl bg-white px-7 py-3 text-sm font-semibold text-black transition hover:bg-zinc-200 disabled:cursor-wait disabled:opacity-60"
          >
            {retryingRoundOne
              ? "Повторяем…"
              : budget
                ? `Повторить${retryPriceText(budget.retryCostUsd)} →`
                : roundOneRecovery
                      .failures
                      .length === 1
                  ? "Повторить недостающего эксперта →"
                  : "Повторить недостающих экспертов →"}
          </button>
        ) : (
          <button
            type="button"
            onClick={
              resetDecisionResults
            }
            className="inline-flex min-h-12 items-center justify-center rounded-xl border border-zinc-700 bg-zinc-950 px-6 py-3 text-sm font-semibold text-white transition hover:border-zinc-500"
          >
            Вернуться к брифу
          </button>
        )}
      </div>
    </div>
  );
}

type RoundTwoRecoveryPanelProps = Pick<
  CouncilWorkflow,
  | "roundTwoRecoveryError"
  | "stepErrorCode"
  | "resetDecisionResults"
  | "retryingRoundTwo"
  | "retryFailedRoundTwo"
> & {
  roundTwoRecovery: RoundTwoIncompleteResponse;
};

export function RoundTwoRecoveryPanel({
  roundTwoRecovery,
  roundTwoRecoveryError,
  stepErrorCode,
  resetDecisionResults,
  retryingRoundTwo,
  retryFailedRoundTwo,
}: RoundTwoRecoveryPanelProps) {
  const budget =
    budgetStop(roundTwoRecovery);

  const canRetry =
    (!budget || budget.retryAllowed) &&
    !retryBlocked(stepErrorCode);

  return (
    <div className="space-y-6 py-4">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-400">
          Второй раунд приостановлен
        </p>

        <h2 className="mt-3 text-2xl font-semibold text-white sm:text-3xl">
          {roundTwoRecovery.execution?.rolesCompleted ??
            Math.max(0, 5 - roundTwoRecovery.failures.length)}{" "}
          из{" "}
          {roundTwoRecovery.execution?.rolesRequested ?? 5}{" "}
          экспертов завершили пересмотр
        </h2>

        <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">
          Готовые пересмотры сохранены.
          Повторно запускаются и оплачиваются
          только недостающие эксперты.
        </p>
      </div>

      <div className="space-y-3 rounded-2xl border border-amber-500/20 bg-amber-500/5 p-5">
        {roundTwoRecovery.failures.map(
          (failure) => (
            <div
              key={failure.roleId}
              className="flex items-center justify-between gap-4 rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-3"
            >
              <div>
                <span className="text-sm font-medium text-white">
                  {roleLabel(failure.roleId, failure.roleName)}
                </span>

                {roleFailureText(failure, roundTwoRecovery, "") && (
                  <p className="mt-1 text-xs text-zinc-600">
                    {roleFailureText(failure, roundTwoRecovery, "")}
                  </p>
                )}
              </div>

              <span className="text-xs text-amber-200">
                {canRetry
                  ? "Ожидает повтора"
                  : "Повтор недоступен"}
              </span>
            </div>
          ),
        )}
      </div>

      {budget && (
        <div className="whitespace-pre-wrap rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm leading-6 text-red-200">
          {budgetStopText(budget)}
        </div>
      )}

      {roundTwoRecoveryError && (
        <div className="whitespace-pre-wrap rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
          {roundTwoRecoveryError}
        </div>
      )}

      <div className="flex justify-end border-t border-zinc-800 pt-6">
        {canRetry ? (
          <button
            type="button"
            disabled={retryingRoundTwo}
            onClick={() =>
              void retryFailedRoundTwo()
            }
            className="inline-flex min-h-12 items-center justify-center rounded-xl bg-white px-7 py-3 text-sm font-semibold text-black transition hover:bg-zinc-200 disabled:cursor-wait disabled:opacity-60"
          >
            {retryingRoundTwo
              ? "Повторяем…"
              : budget
                ? `Повторить${retryPriceText(budget.retryCostUsd)} →`
                : roundTwoRecovery.failures.length === 1
                  ? "Повторить недостающего эксперта →"
                  : "Повторить недостающих экспертов →"}
          </button>
        ) : (
          <button
            type="button"
            onClick={
              resetDecisionResults
            }
            className="inline-flex min-h-12 items-center justify-center rounded-xl border border-zinc-700 bg-zinc-950 px-6 py-3 text-sm font-semibold text-white transition hover:border-zinc-500"
          >
            Вернуться к брифу
          </button>
        )}
      </div>
    </div>
  );
}
