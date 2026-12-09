// Step 2 "Бриф": prepared brief, clarifying questions, start button (moved 1:1 from app/page.tsx).
// cost-fast: line "≈ N минут, ≈ $N" above the start button (GET /api/council/estimate).
import { useEffect, useState } from "react";

import type { BriefBuilderResult } from "@/components/council/types";
import {
  estimateSourceLabel,
  formatEstimate,
  type CouncilEstimate,
} from "@/lib/cases/run-estimate";
import type { CouncilWorkflow } from "@/components/council/use-council-workflow";

type BriefReviewProps = Pick<
  CouncilWorkflow,
  | "clarificationAnswers"
  | "setClarificationAnswers"
  | "loading"
  | "briefError"
  | "setBriefError"
  | "composerBusy"
  | "clearPreparedBrief"
  | "clarificationComplete"
> & {
  briefResult: BriefBuilderResult;
};

export function BriefReview({
  briefResult,
  clarificationAnswers,
  setClarificationAnswers,
  loading,
  briefError,
  setBriefError,
  composerBusy,
  clearPreparedBrief,
  clarificationComplete,
}: BriefReviewProps) {
  const [estimate, setEstimate] =
    useState<CouncilEstimate | null>(null);

  useEffect(() => {
    let active = true;

    fetch("/api/council/estimate", {
      cache: "no-store",
    })
      .then((response) =>
        response.ok
          ? (response.json() as Promise<CouncilEstimate>)
          : null,
      )
      .then((value) => {
        if (
          active &&
          value &&
          (value.source === "history" ||
            value.source === "default") &&
          Number.isFinite(value.durationMs) &&
          Number.isFinite(value.costUsd)
        ) {
          setEstimate(value);
        }
      })
      // No estimate is not an error: the line is simply not shown.
      .catch(() => undefined);

    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="space-y-7">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-400">
          Бриф подготовлен
        </p>

        <h2 className="mt-3 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
          Проверьте задачу перед
          исследованием
        </h2>

        <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">
          Именно эту формулировку
          получат пять экспертов
          совета.
        </p>
      </div>

      <div className="rounded-2xl border border-zinc-700 bg-zinc-950 p-5 sm:p-6">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-zinc-500">
          Что нужно решить
        </p>

        <p
          data-model-content
          className="mt-3 text-lg font-medium leading-8 text-white"
        >
          {
            briefResult.brief
              .decision
          }
        </p>

        {briefResult.brief
          .domains.length > 0 && (
          <div
            data-model-content
            className="mt-5 flex flex-wrap gap-2"
          >
            {briefResult.brief.domains
              .slice(0, 6)
              .map(
                (domain) => (
                  <span
                    key={domain}
                    className="rounded-full border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-400"
                  >
                    {domain}
                  </span>
                ),
              )}
          </div>
        )}
      </div>

      {briefResult.brief
        .clarifyingQuestions
        .length > 0 && (
        <div className="space-y-5">
          <div>
            <h3 className="text-lg font-semibold text-white">
              Уточните важные детали
            </h3>

            <p className="mt-2 text-sm leading-6 text-zinc-500">
              Только вопросы, ответы
              на которые могут изменить
              итоговую рекомендацию.
            </p>
          </div>

          {briefResult.brief
            .clarifyingQuestions
            .map(
              (
                question,
                index,
              ) => (
                <label
                  key={question}
                  className="block rounded-2xl border border-zinc-800 bg-zinc-950 p-5"
                >
                  <span className="flex gap-3 text-sm font-medium leading-6 text-zinc-200">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-zinc-800 text-xs text-white">
                      {index + 1}
                    </span>

                    <span data-model-content>
                      {question}
                    </span>
                  </span>

                  <textarea
                    value={
                      clarificationAnswers[
                        index
                      ] || ""
                    }
                    disabled={loading}
                    onChange={(
                      event,
                    ) => {
                      const value =
                        event.target
                          .value;

                      setClarificationAnswers(
                        (
                          current,
                        ) => {
                          const next =
                            [
                              ...current,
                            ];

                          next[
                            index
                          ] =
                            value;

                          return next;
                        },
                      );

                      setBriefError(
                        null,
                      );
                    }}
                    placeholder="Ваш ответ"
                    className="mt-4 min-h-24 w-full resize-y rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-3 text-sm leading-6 text-white outline-none transition placeholder:text-zinc-600 focus:border-white focus:ring-4 focus:ring-white/5"
                  />
                </label>
              ),
            )}
        </div>
      )}

      {briefError && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm leading-6 text-red-200">
          {briefError}
        </div>
      )}

      <div className="rounded-2xl border border-blue-500/20 bg-blue-500/5 p-5">
        <p className="text-sm font-medium text-blue-100">
          Что произойдёт дальше
        </p>

        <p className="mt-2 text-sm leading-6 text-blue-200/70">
          Пять экспертов проведут два
          раунда независимого анализа,
          сравнят выводы и сформируют
          одно итоговое решение. Оно
          появится в шаге 3.
        </p>
      </div>

      <div className="flex flex-col-reverse gap-3 border-t border-zinc-800 pt-6 sm:flex-row sm:items-center sm:justify-between">
        <button
          type="button"
          disabled={composerBusy}
          onClick={
            clearPreparedBrief
          }
          className="inline-flex min-h-12 items-center justify-center rounded-xl px-5 py-3 text-sm font-medium text-zinc-400 transition hover:bg-zinc-800 hover:text-white disabled:opacity-50"
        >
          ← Изменить запрос
        </button>

        <div className="flex flex-col gap-2 sm:items-end">
          {estimate && (
            <p
              data-testid="council-estimate"
              className="text-sm text-zinc-400 sm:text-right"
            >
              {formatEstimate(estimate)}{" "}
              <span className="text-xs text-zinc-600">
                · {estimateSourceLabel(estimate.source)}
              </span>
            </p>
          )}

          <button
            type="submit"
            disabled={
              composerBusy ||
              !clarificationComplete
            }
            className="inline-flex min-h-12 items-center justify-center rounded-xl bg-white px-7 py-3 text-sm font-semibold text-black transition hover:bg-zinc-200 disabled:cursor-wait disabled:opacity-60"
          >
            Получить решение →
          </button>
        </div>
      </div>
    </div>
  );
}
