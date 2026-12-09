// Hidden block "Открыть заключения экспертов" under the form (moved 1:1 from app/page.tsx).
// finalError is also rendered here (inside DecisionLifecyclePanel); since fix-ui step 3
// shows it too (DecisionStep -> CouncilErrorPanel), because this block stays hidden until a decision exists.
import { SemanticComparisonPanel } from "@/components/ui/council/SemanticComparisonPanel";
import { DecisionLifecyclePanel } from "@/components/ui/council/DecisionLifecyclePanel";
import { RoundOneResults } from "@/components/council/details/RoundOneResults";
import type { CouncilWorkflow } from "@/components/council/use-council-workflow";
import { describeLiveRunMetrics } from "@/lib/cases/run-metrics";

export function ExpertDetails({
  council,
}: {
  council: CouncilWorkflow;
}) {
  const {
    showDetails,
    loading,
    error,
    result,
    comparison,
    comparing,
    comparisonError,
    roundTwo,
    roundTwoLoading,
    roundTwoError,
    decisionCard,
    finalizing,
    finalError,
    briefResult,
  } = council;

  // speed-visible: seconds of each step under "Подробнее" of the decision card.
  const stepTimes = decisionCard
    ? describeLiveRunMetrics({
        brief: briefResult,
        roundOne: result?.roundOne,
        comparison,
        roundTwo,
        decisionCard,
      })
    : null;

  return (
    <div
      className={
        showDetails
          ? "space-y-8"
          : "hidden"
      }
    >
      {loading && (
        <section className="rounded-2xl border border-blue-500/20 bg-blue-500/10 p-6">
          <h2 className="text-lg font-semibold text-blue-100">
            Первый раунд: независимые заключения
          </h2>

          <p className="mt-2 text-sm leading-6 text-blue-200/70">
            Пять экспертов работают параллельно.
            Заседание завершится только после
            получения всех пяти обязательных
            заключений. Это может занять несколько
            минут.
          </p>
        </section>
      )}

      {error && (
        <section className="whitespace-pre-wrap rounded-2xl border border-red-500/30 bg-red-500/10 p-6 text-sm leading-6 text-red-200">
          <strong className="block text-base">
            Заседание не завершено
          </strong>

          <span className="mt-2 block">
            {error}
          </span>
        </section>
      )}

      {result && (
        <RoundOneResults
          result={result}
        />
      )}

      <SemanticComparisonPanel
        comparison={comparison}
        loading={comparing}
        error={comparisonError}
      />

      <DecisionLifecyclePanel
        roundTwo={roundTwo}
        roundTwoLoading={roundTwoLoading}
        roundTwoError={roundTwoError}
        decisionCard={decisionCard}
        finalizing={finalizing}
        finalError={finalError}
        stepTimes={stepTimes}
      />
    </div>
  );
}
