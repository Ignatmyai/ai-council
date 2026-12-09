// Step 3: final decision is ready (moved 1:1 from app/page.tsx).
import type { FinalDecisionCard } from "@/components/ui/council/DecisionLifecyclePanel";
import { formatUsd } from "@/components/council/lib/format";
import { DecisionExportButtons } from "@/components/council/decision/DecisionExportButtons";
import type { CouncilWorkflow } from "@/components/council/use-council-workflow";
import { ROUND_TWO_SKIPPED_NOTE } from "@/lib/council/round-two-skip";

type DecisionReadyCardProps = Pick<
  CouncilWorkflow,
  | "result"
  | "comparisonExecutionMeta"
  | "roundTwoExecutionMeta"
  | "finalExecutionMeta"
  | "persistenceError"
  | "startNewDecision"
  | "showDetails"
  | "setShowDetails"
> & {
  decisionCard: FinalDecisionCard;
};

export function DecisionReadyCard({
  decisionCard,
  result,
  comparisonExecutionMeta,
  roundTwoExecutionMeta,
  finalExecutionMeta,
  persistenceError,
  startNewDecision,
  showDetails,
  setShowDetails,
}: DecisionReadyCardProps) {
  return (
    <div className="space-y-7">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-400">
          Итоговое решение готово
        </p>

        <h2 className="mt-3 text-3xl font-semibold tracking-tight text-white">
          Решение совета
        </h2>
      </div>

      <div className="rounded-2xl border border-zinc-700 bg-zinc-950 p-6 sm:p-8">
        <p
          data-model-content
          className="text-lg font-medium leading-8 text-white sm:text-xl"
        >
          {
            decisionCard
              .recommendation
              .summary
          }
        </p>
      </div>

      {(
        result?.duplicateHit ||
        comparisonExecutionMeta
          ?.duplicateHit ||
        roundTwoExecutionMeta
          ?.duplicateHit ||
        finalExecutionMeta
          ?.duplicateHit
      ) && (
        <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-4 text-sm leading-6 text-emerald-100">
          Готовые этапы этого заседания были
          использованы повторно.
          Дополнительная стоимость повторно
          использованных этапов — $0.
        </div>
      )}

      {decisionCard.roundTwoSkipped && (
        <div
          data-testid="round-two-skipped-note"
          className="rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-4 text-sm leading-6 text-emerald-100"
        >
          {ROUND_TWO_SKIPPED_NOTE}
        </div>
      )}

      {persistenceError && (
        <div className="rounded-2xl border border-amber-500/25 bg-amber-500/10 p-4 text-sm leading-6 text-amber-100">
          Решение готово, но история
          не обновилась:{" "}
          {persistenceError}
        </div>
      )}

      <div className="flex flex-wrap gap-3">
        <span className="rounded-full border border-zinc-800 bg-zinc-950 px-4 py-2 text-xs text-zinc-300">
          5 экспертов
        </span>

        <span className="rounded-full border border-zinc-800 bg-zinc-950 px-4 py-2 text-xs text-zinc-300">
          {decisionCard.roundTwoSkipped
            ? "1 раунд"
            : "2 раунда"}
        </span>

        <span className="rounded-full border border-zinc-800 bg-zinc-950 px-4 py-2 text-xs text-zinc-300">
          Уверенность{" "}
          {Math.round(
            decisionCard
              .confidence
              .value * 100,
          )}
          %
        </span>

        <span className="rounded-full border border-zinc-800 bg-zinc-950 px-4 py-2 text-xs text-zinc-300">
          {formatUsd(
            decisionCard
              .execution
              .providerCostUsd,
          )}
        </span>
      </div>

      <DecisionExportButtons
        decisionCard={decisionCard}
      />

      <div className="flex flex-col-reverse gap-3 border-t border-zinc-800 pt-6 sm:flex-row sm:items-center sm:justify-between">
        <button
          type="button"
          onClick={
            startNewDecision
          }
          className="inline-flex min-h-12 items-center justify-center rounded-xl px-5 py-3 text-sm font-medium text-zinc-400 transition hover:bg-zinc-800 hover:text-white"
        >
          Новое решение
        </button>

        <button
          type="button"
          onClick={() =>
            setShowDetails(
              (current) =>
                !current,
            )
          }
          className="inline-flex min-h-12 items-center justify-center rounded-xl border border-zinc-700 bg-zinc-950 px-6 py-3 text-sm font-semibold text-white transition hover:border-zinc-500"
        >
          {showDetails
            ? "Скрыть заключения"
            : "Открыть заключения экспертов"}
        </button>
      </div>
    </div>
  );
}
