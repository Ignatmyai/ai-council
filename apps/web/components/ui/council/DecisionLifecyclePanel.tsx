import {
  confidenceLevelLabel,
  roleLabel,
  stanceLabel,
} from "@/components/council/lib/role-labels";
import { ROUND_TWO_SKIPPED_NOTE } from "@/lib/council/round-two-skip";
import { REVIEW_REASON_FALLBACK } from "@/lib/cases/history-view";
import type { RunMetricsView } from "@/lib/cases/run-metrics";

export type RoundTwoResult = {
  roles: Array<{
    role: {
      id: string;
      name: string;
      usedModel: string;
    };

    decision: {
      stance:
        | "maintain"
        | "revise"
        | "partially_revise";

      answer: string;
      proposedResolution: string;
      remainingDisagreements: string[];
      confidence: number;
    };
  }>;

  totals: {
    rolesCompleted: number;
    totalTokens: number;
    costUsd: number;
  };
};

export type FinalDecisionCard = {
  decisionId: string;
  protocolVersion: string;

  recommendation: {
    summary: string;
    rationale: string[];
  };

  agreement: {
    value: number;
    agreedPoints: number;
    disagreements: number;
  };

  confidence: {
    value: number;
    level: "Low" | "Medium" | "High";
    rationale: string;
  };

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

  humanReview: {
    required: boolean;
    reason: string;
  };

  // speed-skip: Round 2 was skipped because the experts agreed.
  roundTwoSkipped?: boolean;

  execution: {
    roundsUsed: number;
    providerCostUsd: number;
    totalTokens: number;
    durationMs: number;
    status: string;
  };
};

type Props = {
  roundTwo: RoundTwoResult | null;
  roundTwoLoading: boolean;
  roundTwoError: string | null;

  decisionCard: FinalDecisionCard | null;
  finalizing: boolean;
  finalError: string | null;

  // speed-visible: time of each step, shown under "Подробнее"; null/absent = not shown.
  stepTimes?: RunMetricsView | null;
};

function usd(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 4,
    maximumFractionDigits: 4,
  }).format(value);
}

export function DecisionLifecyclePanel({
  roundTwo,
  roundTwoLoading,
  roundTwoError,
  decisionCard,
  finalizing,
  finalError,
  stepTimes,
}: Props) {
  return (
    <div className="space-y-6">
      {roundTwoLoading && (
        <section className="rounded-2xl border border-blue-500/20 bg-blue-500/10 p-6">
          <p className="text-xs uppercase tracking-[0.16em] text-blue-300">
            Второй раунд
          </p>

          <h2 className="mt-2 text-xl font-semibold text-blue-100">
            Пять ролей обсуждают спорные пункты…
          </h2>
        </section>
      )}

      {roundTwoError && (
        <section className="whitespace-pre-wrap rounded-2xl border border-red-500/30 bg-red-500/10 p-6 text-sm text-red-200">
          <strong>Второй раунд не завершён</strong>
          <p className="mt-2">{roundTwoError}</p>
        </section>
      )}

      {roundTwo && (
        <section className="space-y-4 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">
                Раунд возражений
              </p>

              <h2 className="mt-2 text-2xl font-semibold text-white">
                Второй раунд завершён: {roundTwo.totals.rolesCompleted}/5
              </h2>
            </div>

            <div className="text-sm text-zinc-400">
              {usd(roundTwo.totals.costUsd)} · токенов:{" "}
              {roundTwo.totals.totalTokens.toLocaleString("ru-RU")}
            </div>
          </div>

          <div className="grid gap-3">
            {roundTwo.roles.map((item) => (
              <article
                key={item.role.id}
                className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-medium text-white">
                      {roleLabel(item.role.id, item.role.name)}
                    </p>
                  </div>

                  <span className="rounded-full border border-zinc-700 px-3 py-1 text-xs text-zinc-300">
                    {stanceLabel(item.decision.stance)} ·{" "}
                    {Math.round(item.decision.confidence * 100)}%
                  </span>
                </div>

                <p
                  data-model-content
                  className="mt-3 text-sm leading-6 text-zinc-300"
                >
                  {item.decision.proposedResolution}
                </p>

                {item.decision.remainingDisagreements.length > 0 && (
                  <details className="mt-3">
                    <summary className="cursor-pointer text-xs text-amber-300">
                      Оставшиеся возражения
                    </summary>

                    <ul
                      data-model-content
                      className="mt-2 space-y-1 text-sm text-zinc-400"
                    >
                      {item.decision.remainingDisagreements.map(
                        (value, index) => (
                          <li key={`${item.role.id}-${index}`}>
                            • {value}
                          </li>
                        ),
                      )}
                    </ul>
                  </details>
                )}
              </article>
            ))}
          </div>
        </section>
      )}

      {finalizing && (
        <section className="rounded-2xl border border-violet-500/20 bg-violet-500/10 p-6">
          <p className="text-xs uppercase tracking-[0.16em] text-violet-300">
            Председатель совета
          </p>

          <h2 className="mt-2 text-xl font-semibold text-violet-100">
            Формируется итоговое решение…
          </h2>
        </section>
      )}

      {finalError && (
        <section className="whitespace-pre-wrap rounded-2xl border border-red-500/30 bg-red-500/10 p-6 text-sm text-red-200">
          <strong>Итоговое решение не сформировано</strong>
          <p className="mt-2">{finalError}</p>
        </section>
      )}

      {decisionCard && (
        <section data-testid="final-decision-card" className="space-y-6 rounded-2xl border border-white/20 bg-white/[0.06] p-6 shadow-2xl shadow-black/30">
          <div className="flex flex-col gap-4 border-b border-zinc-800 pb-5 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <p className="text-xs uppercase tracking-[0.18em] text-zinc-500">
                Итог председателя совета
              </p>

              <h2 className="mt-2 text-3xl font-semibold text-white">
                Итоговое решение
              </h2>
            </div>

            <div className="flex flex-wrap gap-2 text-xs">
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-emerald-200">
                Согласие{" "}
                {Math.round(decisionCard.agreement.value * 100)}%
              </span>

              <span className="rounded-full border border-blue-500/30 bg-blue-500/10 px-3 py-1.5 text-blue-200">
                Уверенность:{" "}
                {confidenceLevelLabel(decisionCard.confidence.level)} ·{" "}
                {Math.round(decisionCard.confidence.value * 100)}%
              </span>

              <span className="rounded-full border border-zinc-700 px-3 py-1.5 text-zinc-300">
                {usd(decisionCard.execution.providerCostUsd)}
              </span>
            </div>
          </div>

          <div>
            <h3 className="text-sm font-medium text-zinc-500">
              Рекомендация
            </h3>

            <p
              data-model-content
              className="mt-2 whitespace-pre-wrap text-lg leading-8 text-white"
            >
              {decisionCard.recommendation.summary}
            </p>
          </div>

          <div>
            <h3 className="text-sm font-medium text-zinc-500">
              Обоснование
            </h3>

            <ul
              data-model-content
              className="mt-3 space-y-2 text-sm leading-6 text-zinc-300"
            >
              {decisionCard.recommendation.rationale.map(
                (item, index) => (
                  <li key={`rationale-${index}`}>
                    • {item}
                  </li>
                ),
              )}
            </ul>
          </div>

          {decisionCard.risks.length > 0 && (
            <div>
              <h3 className="text-sm font-medium text-zinc-500">
                Главные риски
              </h3>

              <div
                data-model-content
                className="mt-3 grid gap-3 lg:grid-cols-2"
              >
                {decisionCard.risks.map((risk, index) => (
                  <article
                    key={`final-risk-${index}`}
                    className="rounded-xl border border-amber-500/20 bg-amber-500/10 p-4"
                  >
                    <p className="font-medium text-amber-100">
                      {risk.risk}
                    </p>

                    <p className="mt-2 text-sm leading-6 text-amber-100/70">
                      {risk.mitigation}
                    </p>
                  </article>
                ))}
              </div>
            </div>
          )}

          {decisionCard.remainingDissent.length > 0 && (
            <div>
              <h3 className="text-sm font-medium text-zinc-500">
                Оставшиеся разногласия
              </h3>

              <div
                data-model-content
                className="mt-3 space-y-3"
              >
                {decisionCard.remainingDissent.map(
                  (item, index) => (
                    <article
                      key={`dissent-${index}`}
                      className="rounded-xl border border-orange-500/20 bg-orange-500/10 p-4"
                    >
                      <p className="font-medium text-orange-100">
                        {item.topic}
                      </p>

                      <p className="mt-2 text-sm text-orange-100/70">
                        {item.impact}
                      </p>
                    </article>
                  ),
                )}
              </div>
            </div>
          )}

          <div>
            <h3 className="text-sm font-medium text-zinc-500">
              Следующие шаги
            </h3>

            <ol
              data-model-content
              className="mt-3 space-y-2 text-sm leading-6 text-zinc-300"
            >
              {decisionCard.nextActions.map((item, index) => (
                <li key={`action-${index}`}>
                  {index + 1}. {item}
                </li>
              ))}
            </ol>
          </div>

          {/* history-title: only when the chair explicitly flagged human review. */}
          {decisionCard.humanReview.required && (
          <div className="rounded-xl border border-red-500/20 bg-red-500/10 p-4">
            <p className="text-xs uppercase tracking-[0.16em] text-red-300">
              Нужна проверка человеком
            </p>

            <p
              data-model-content
              className="mt-2 text-sm leading-6 text-red-100/80"
            >
              {decisionCard.humanReview.reason ||
                REVIEW_REASON_FALLBACK}
            </p>
          </div>
          )}

          {decisionCard.roundTwoSkipped && (
            <p
              data-testid="round-two-skipped-note"
              className="border-t border-zinc-800 pt-5 text-sm text-emerald-200"
            >
              {ROUND_TWO_SKIPPED_NOTE}
            </p>
          )}

          <div className="grid gap-3 border-t border-zinc-800 pt-5 text-sm text-zinc-400 sm:grid-cols-3">
            <span>
              Раундов: {decisionCard.execution.roundsUsed}
            </span>

            <span>
              Токенов:{" "}
              {decisionCard.execution.totalTokens.toLocaleString("ru-RU")}
            </span>

            <span>
              Стоимость: {usd(decisionCard.execution.providerCostUsd)}
            </span>
          </div>

          <details className="text-xs text-zinc-500">
            <summary className="cursor-pointer">
              Подробнее
            </summary>

            {stepTimes && (
              <p
                data-testid="decision-step-times"
                className="mt-2"
              >
                Время по шагам:{" "}
                {stepTimes.steps
                  .map(
                    (step) =>
                      `${step.label} ${step.duration}`,
                  )
                  .join(" · ")}
              </p>
            )}

            <p className="mt-2">
              Версия протокола: {decisionCard.protocolVersion}
            </p>
          </details>
        </section>
      )}
    </div>
  );
}
