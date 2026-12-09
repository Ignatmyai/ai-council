// Step 3 "Решение": picks one screen, same order of checks as the old page.tsx.
import { CouncilErrorPanel } from "@/components/council/decision/CouncilErrorPanel";
import { CouncilProgress } from "@/components/council/decision/CouncilProgress";
import { DecisionReadyCard } from "@/components/council/decision/DecisionReadyCard";
import {
  RoundOneRecoveryPanel,
  RoundTwoRecoveryPanel,
} from "@/components/council/decision/RecoveryPanels";
import {
  ComparisonRunningPanel,
  FinalRunningPanel,
  RoundOneRunningPanel,
  RoundTwoRunningPanel,
} from "@/components/council/decision/RunningPanels";
import { retryBlocked } from "@/components/council/lib/error-messages";
import type { CouncilWorkflow } from "@/components/council/use-council-workflow";

// Comparison / Round 2 / final step failed (before fix-ui these errors fell through to the
// endless progress screen). Ready rounds are kept by the API, so a retry repeats only that step.
const STEP_FAILURE_LEAD = {
  comparison:
    "Не удалось сравнить заключения экспертов. Готовые заключения первого раунда сохранены — повтор запустит только сравнение.",
  roundTwo:
    "Второй раунд прервался. Готовые заключения сохранены — повтор продолжит со второго раунда.",
  final:
    "Председатель совета не смог подготовить итоговое решение. Оба раунда сохранены — повтор запросит только итоговое решение.",
} as const;

export function DecisionStep({
  council,
}: {
  council: CouncilWorkflow;
}) {
  const {
    roundOneRunning,
    startCouncil,
    roundOneRecovery,
    recoveryError,
    retryingRoundOne,
    retryFailedRoundOne,
    comparisonRunning,
    comparing,
    resumeSemanticComparison,
    roundTwoRunning,
    roundTwoLoading,
    resumeRoundTwoExecution,
    roundTwoRecovery,
    roundTwoRecoveryError,
    retryingRoundTwo,
    retryFailedRoundTwo,
    finalRunning,
    finalizing,
    resumeFinalDecision,
    error,
    resetDecisionResults,
    decisionCard,
    result,
    comparisonExecutionMeta,
    roundTwoExecutionMeta,
    finalExecutionMeta,
    persistenceError,
    startNewDecision,
    showDetails,
    setShowDetails,
    councilStageLabel,
    councilStageNumber,
    councilStartedAt,
    comparisonError,
    roundTwoError,
    finalError,
    stepErrorCode,
  } = council;

  const canRetryStep =
    !retryBlocked(stepErrorCode);

  return (
    <section className="p-6 sm:p-8 lg:p-10">
      {roundOneRunning ? (
        <RoundOneRunningPanel
          roundOneRunning={roundOneRunning}
          startCouncil={startCouncil}
        />
      ) : roundOneRecovery ? (
        <RoundOneRecoveryPanel
          roundOneRecovery={roundOneRecovery}
          recoveryError={recoveryError}
          stepErrorCode={stepErrorCode}
          resetDecisionResults={resetDecisionResults}
          retryingRoundOne={retryingRoundOne}
          retryFailedRoundOne={retryFailedRoundOne}
        />
      ) : comparisonRunning ? (
        <ComparisonRunningPanel
          comparing={comparing}
          resumeSemanticComparison={resumeSemanticComparison}
        />
      ) : roundTwoRunning ? (
        <RoundTwoRunningPanel
          roundTwoRunning={roundTwoRunning}
          roundTwoLoading={roundTwoLoading}
          resumeRoundTwoExecution={resumeRoundTwoExecution}
        />
      ) : roundTwoRecovery ? (
        <RoundTwoRecoveryPanel
          roundTwoRecovery={roundTwoRecovery}
          roundTwoRecoveryError={roundTwoRecoveryError}
          stepErrorCode={stepErrorCode}
          resetDecisionResults={resetDecisionResults}
          retryingRoundTwo={retryingRoundTwo}
          retryFailedRoundTwo={retryFailedRoundTwo}
        />
      ) : finalRunning ? (
        <FinalRunningPanel
          finalizing={finalizing}
          resumeFinalDecision={resumeFinalDecision}
        />
      ) : error ? (
        <CouncilErrorPanel
          error={error}
          resetDecisionResults={resetDecisionResults}
        />
      ) : finalError ? (
        <CouncilErrorPanel
          lead={STEP_FAILURE_LEAD.final}
          error={finalError}
          retry={
            canRetryStep
              ? {
                  label: "Повторить итоговое решение →",
                  run: resumeFinalDecision,
                }
              : undefined
          }
          resetDecisionResults={resetDecisionResults}
        />
      ) : roundTwoError ? (
        <CouncilErrorPanel
          lead={STEP_FAILURE_LEAD.roundTwo}
          error={roundTwoError}
          retry={
            canRetryStep
              ? {
                  label: "Повторить второй раунд →",
                  run: resumeRoundTwoExecution,
                }
              : undefined
          }
          resetDecisionResults={resetDecisionResults}
        />
      ) : comparisonError ? (
        <CouncilErrorPanel
          lead={STEP_FAILURE_LEAD.comparison}
          error={comparisonError}
          retry={
            canRetryStep
              ? {
                  label: "Повторить сравнение →",
                  run: resumeSemanticComparison,
                }
              : undefined
          }
          resetDecisionResults={resetDecisionResults}
        />
      ) : decisionCard ? (
        <DecisionReadyCard
          decisionCard={decisionCard}
          result={result}
          comparisonExecutionMeta={comparisonExecutionMeta}
          roundTwoExecutionMeta={roundTwoExecutionMeta}
          finalExecutionMeta={finalExecutionMeta}
          persistenceError={persistenceError}
          startNewDecision={startNewDecision}
          showDetails={showDetails}
          setShowDetails={setShowDetails}
        />
      ) : (
        <CouncilProgress
          councilStageLabel={councilStageLabel}
          councilStageNumber={councilStageNumber}
          councilStartedAt={councilStartedAt}
        />
      )}
    </section>
  );
}
