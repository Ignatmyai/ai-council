"use client";

// All state and handlers of the main screen (moved 1:1 from HomePage in app/page.tsx).
// Same useState calls in the same order, same handlers; nothing else changed.
import {
  useState,
  type FormEvent,
} from "react";

import type { SemanticComparison } from "@/components/ui/council/SemanticComparisonPanel";
import type {
  FinalDecisionCard,
  RoundTwoResult,
} from "@/components/ui/council/DecisionLifecyclePanel";

import type {
  ActiveCaseReference,
  BriefBuilderErrorResponse,
  BriefBuilderResult,
  ComparisonApiResponse,
  ComparisonRunningResponse,
  CouncilApiResponse,
  CouncilIncompleteResponse,
  CouncilRunningResponse,
  CouncilSuccessResponse,
  ExecutionReuseMeta,
  FinalDecisionApiResponse,
  FinalDecisionRunningResponse,
  RoundOneResult,
  RoundTwoApiResponse,
  RoundTwoIncompleteResponse,
  RoundTwoRunningResponse,
} from "@/components/council/types";

import {
  isComparisonRunningResponse,
  isComparisonSuccessResponse,
  isCouncilIncompleteResponse,
  isCouncilRunningResponse,
  isCouncilSuccessResponse,
  isFinalDecisionRunningResponse,
  isFinalDecisionSuccessResponse,
  isRoundTwoIncompleteResponse,
  isRoundTwoRunningResponse,
  isRoundTwoSuccessResponse,
} from "@/components/council/lib/api-guards";

import {
  buildCouncilChallenge,
  inferCouncilType,
} from "@/components/council/lib/brief";

import { tryRecoverBriefFromCache } from "@/components/council/lib/brief-cache";

import {
  executionMetaFromResponse,
  markCaseIncomplete,
  saveCompletedRun,
  waitForStatusCheck,
} from "@/components/council/lib/council-api";

import {
  apiStepError,
  briefBudgetMessage,
  budgetStop,
  failureLines,
  requestErrorCode,
  requestErrorMessage,
  type CouncilErrorCode,
} from "@/components/council/lib/error-messages";
import { roleLabel } from "@/components/council/lib/role-labels";
import { DEMO_MODE, DEMO_QUESTION } from "@/lib/demo/mode";

export function useCouncilWorkflow() {
  // pages-demo: the demo starts with the question of the recorded example.
  const [challenge, setChallenge] =
    useState(DEMO_MODE ? DEMO_QUESTION : "");

  const [briefResult, setBriefResult] =
    useState<BriefBuilderResult | null>(
      null,
    );

  const [briefLoading, setBriefLoading] =
    useState(false);

  const [briefError, setBriefError] =
    useState<string | null>(null);

  const [
    clarificationAnswers,
    setClarificationAnswers,
  ] = useState<string[]>([]);

  const [loading, setLoading] =
    useState(false);
  const [result, setResult] =
    useState<CouncilSuccessResponse | null>(
      null,
    );
  const [error, setError] =
    useState<string | null>(null);

  const [comparison, setComparison] =
    useState<SemanticComparison | null>(
      null,
    );

  const [comparing, setComparing] =
    useState(false);

  const [
    comparisonError,
    setComparisonError,
  ] = useState<string | null>(null);

  const [
    comparisonRunning,
    setComparisonRunning,
  ] = useState<
    ComparisonRunningResponse | null
  >(null);

  const [
    comparisonExecutionMeta,
    setComparisonExecutionMeta,
  ] = useState<
    ExecutionReuseMeta | null
  >(null);

  const [roundTwo, setRoundTwo] =
    useState<RoundTwoResult | null>(null);

  const [roundTwoLoading, setRoundTwoLoading] =
    useState(false);

  const [roundTwoError, setRoundTwoError] =
    useState<string | null>(null);

  const [decisionCard, setDecisionCard] =
    useState<FinalDecisionCard | null>(null);

  const [finalizing, setFinalizing] =
    useState(false);

  const [finalError, setFinalError] =
    useState<string | null>(null);

  const [showDetails, setShowDetails] =
    useState(false);

  const [activeCase, setActiveCase] =
    useState<ActiveCaseReference | null>(
      null,
    );

  const [
    persistenceError,
    setPersistenceError,
  ] = useState<string | null>(null);

  const [
    roundOneRecovery,
    setRoundOneRecovery,
  ] = useState<
    CouncilIncompleteResponse | null
  >(null);

  const [
    roundOneRunning,
    setRoundOneRunning,
  ] = useState<
    CouncilRunningResponse | null
  >(null);

  const [
    retryingRoundOne,
    setRetryingRoundOne,
  ] = useState(false);

  const [
    recoveryError,
    setRecoveryError,
  ] = useState<string | null>(null);

  const [
    roundTwoRecovery,
    setRoundTwoRecovery,
  ] = useState<
    RoundTwoIncompleteResponse | null
  >(null);

  const [
    roundTwoRunning,
    setRoundTwoRunning,
  ] = useState<
    RoundTwoRunningResponse | null
  >(null);

  const [
    retryingRoundTwo,
    setRetryingRoundTwo,
  ] = useState(false);

  const [
    roundTwoRecoveryError,
    setRoundTwoRecoveryError,
  ] = useState<string | null>(null);

  const [
    finalRunning,
    setFinalRunning,
  ] = useState<
    FinalDecisionRunningResponse | null
  >(null);

  const [
    roundTwoExecutionMeta,
    setRoundTwoExecutionMeta,
  ] = useState<
    ExecutionReuseMeta | null
  >(null);

  const [
    finalExecutionMeta,
    setFinalExecutionMeta,
  ] = useState<
    ExecutionReuseMeta | null
  >(null);

  // speed-visible: when this Council run started (Round 1 request), for "прошло 0:42" on the
  // waiting screen; null = no run started. Kept across "Проверить готовность" and resumes.
  const [
    councilStartedAt,
    setCouncilStartedAt,
  ] = useState<number | null>(null);

  // errorCode (fix-engine contract) of the step error shown now; null = no code.
  const [
    stepErrorCode,
    setStepErrorCode,
  ] = useState<
    CouncilErrorCode | null
  >(null);

  async function createCouncilCase(
    preparedChallenge: string,
  ): Promise<ActiveCaseReference> {
    if (!briefResult) {
      throw new Error(
        "Бриф ещё не подготовлен.",
      );
    }

    const response = await fetch(
      "/api/cases/from-brief",
      {
        method: "POST",

        headers: {
          "Content-Type":
            "application/json",
        },

        body: JSON.stringify({
          sourceText:
            challenge.trim(),

          title:
            briefResult.brief
              .decision,

          summary:
            challenge.trim(),

          tags:
            briefResult.brief
              .domains
              .slice(0, 8),

          preparedBrief:
            preparedChallenge,

          domains:
            briefResult.brief
              .domains,

          riskLevel:
            briefResult.brief
              .riskLevel,
        }),
      },
    );

    const payload =
      (await response.json()) as {
        case?: {
          id: string;

          briefVersions: Array<{
            id: string;
          }>;
        };

        error?: string;
      };

    const briefVersion =
      payload.case
        ?.briefVersions?.[0];

    if (
      !response.ok ||
      !payload.case ||
      !briefVersion
    ) {
      throw new Error(
        payload.error ||
          "Не удалось сохранить кейс в истории.",
      );
    }

    return {
      caseId:
        payload.case.id,

      briefVersionId:
        briefVersion.id,
    };
  }

  async function finalizeCouncilDecision(
    roundOne: RoundOneResult,
    semanticComparison:
      SemanticComparison,
    completedRoundTwo:
      RoundTwoResult,
    caseReference:
      ActiveCaseReference,
    automaticCheck = 0,
  ): Promise<void> {
    setRoundTwo(
      completedRoundTwo,
    );

    setRoundTwoRecovery(null);
    setRoundTwoRunning(null);
    setRoundTwoRecoveryError(null);

    setFinalizing(true);
    setFinalError(null);
    setStepErrorCode(null);

    try {
      const finalResponse =
        await fetch(
          "/api/council/finalize",
          {
            method: "POST",

            headers: {
              "Content-Type":
                "application/json",
            },

            body: JSON.stringify({
              roundOne,

              comparison:
                semanticComparison,

              roundTwo:
                completedRoundTwo,
            }),
          },
        );

      const finalPayload =
        (await finalResponse.json()) as
          FinalDecisionApiResponse;

      if (
        isFinalDecisionRunningResponse(
          finalPayload,
        )
      ) {
        setFinalRunning(
          finalPayload,
        );

        setFinalExecutionMeta(
          executionMetaFromResponse(
            finalPayload,
          ),
        );

        if (automaticCheck < 1) {
          await waitForStatusCheck(
            5000,
          );

          await finalizeCouncilDecision(
            roundOne,
            semanticComparison,
            completedRoundTwo,
            caseReference,
            automaticCheck + 1,
          );
        }

        return;
      }

      if (
        !finalResponse.ok ||
        !isFinalDecisionSuccessResponse(
          finalPayload,
        )
      ) {
        const details =
          "details" in finalPayload
            ? finalPayload.details
            : undefined;

        const apiError =
          "error" in finalPayload
            ? finalPayload.error
            : undefined;

        throw apiStepError(
          finalPayload,
          details ||
            apiError ||
            "Итоговое решение не сформировано.",
        );
      }

      setFinalRunning(null);

      setFinalExecutionMeta(
        executionMetaFromResponse(
          finalPayload,
        ),
      );

      setDecisionCard(
        finalPayload.decisionCard,
      );

      try {
        await saveCompletedRun(
          caseReference,
          roundOne,
          semanticComparison,
          completedRoundTwo,
          finalPayload.decisionCard,
        );

        setPersistenceError(null);
      } catch (saveError) {
        setPersistenceError(
          saveError instanceof Error
            ? saveError.message
            : "Решение не сохранилось в истории.",
        );
      }
    } catch (requestError) {
      await markCaseIncomplete(
        caseReference,
      );

      setFinalRunning(null);

      setFinalError(
        requestErrorMessage(
          requestError,
          "Итоговое решение не сформировано.",
        ),
      );

      setStepErrorCode(
        requestErrorCode(requestError),
      );
    } finally {
      setFinalizing(false);
    }
  }

  async function runRoundTwoAndFinalize(
    roundOne: RoundOneResult,
    semanticComparison:
      SemanticComparison,
    caseReference:
      ActiveCaseReference,
    automaticCheck = 0,
  ): Promise<void> {
    // roundTwoRequired can be false when experts already agree, but
    // the finalize API hard-requires a completed Round 2 payload
    // regardless. Previously this returned early with setFinalError,
    // but the UI never surfaced that error -- none of the loading
    // flags below got set, so the screen just showed the default
    // "independently researching" spinner forever. Running Round 2
    // unconditionally costs a bit more when experts agree quickly, but
    // guarantees the flow always reaches a Decision Card.

    setRoundTwoLoading(true);
    setRoundTwoError(null);
    setStepErrorCode(null);

    setRoundTwoRecovery(null);
    setRoundTwoRunning(null);
    setRoundTwoRecoveryError(null);

    try {
      const response = await fetch(
        "/api/council/round-two",
        {
          method: "POST",

          headers: {
            "Content-Type":
              "application/json",
          },

          body: JSON.stringify({
            roundOne,

            comparison:
              semanticComparison,
          }),
        },
      );

      const payload =
        (await response.json()) as
          RoundTwoApiResponse;

      if (
        isRoundTwoRunningResponse(
          payload,
        )
      ) {
        setRoundTwoRunning(
          payload,
        );

        setRoundTwoExecutionMeta(
          executionMetaFromResponse(
            payload,
          ),
        );

        if (automaticCheck < 1) {
          await waitForStatusCheck(
            5000,
          );

          await runRoundTwoAndFinalize(
            roundOne,
            semanticComparison,
            caseReference,
            automaticCheck + 1,
          );
        }

        return;
      }

      if (
        isRoundTwoIncompleteResponse(
          payload,
        )
      ) {
        setRoundTwoRecovery(
          payload,
        );

        setRoundTwoRunning(null);

        setRoundTwoExecutionMeta(
          executionMetaFromResponse(
            payload,
          ),
        );

        setRoundTwo(null);

        await markCaseIncomplete(
          caseReference,
        );

        return;
      }

      if (
        !response.ok ||
        !isRoundTwoSuccessResponse(
          payload,
        )
      ) {
        const failures =
          "failures" in payload &&
          payload.failures?.length
            ? payload.failures
                .map(
                  (item) =>
                    `${roleLabel(item.roleId, item.roleName)}: ${item.error}`,
                )
                .join("\n")
            : "";

        const details =
          "details" in payload
            ? payload.details
            : undefined;

        const apiError =
          "error" in payload
            ? payload.error
            : undefined;

        throw apiStepError(
          payload,
          failures ||
            details ||
            apiError ||
            "Второй раунд не завершён.",
        );
      }

      setRoundTwoRunning(null);
      setRoundTwoRecovery(null);

      setRoundTwoExecutionMeta(
        executionMetaFromResponse(
          payload,
        ),
      );

      await finalizeCouncilDecision(
        roundOne,
        semanticComparison,
        payload.roundTwo,
        caseReference,
      );
    } catch (requestError) {
      await markCaseIncomplete(
        caseReference,
      );

      setRoundTwoRunning(null);

      setRoundTwoError(
        requestErrorMessage(
          requestError,
          "Второй раунд не завершён.",
        ),
      );

      setStepErrorCode(
        requestErrorCode(requestError),
      );
    } finally {
      setRoundTwoLoading(false);
    }
  }

  async function resumeRoundTwoExecution() {
    if (
      !result ||
      !comparison ||
      !activeCase
    ) {
      setRoundTwoError(
        "Не удалось восстановить данные второго раунда.",
      );

      return;
    }

    await runRoundTwoAndFinalize(
      result.roundOne,
      comparison,
      activeCase,
    );
  }

  async function retryFailedRoundTwo() {
    if (
      !roundTwoRecovery ||
      !result ||
      !comparison ||
      !activeCase
    ) {
      setRoundTwoRecoveryError(
        "Не удалось восстановить данные второго раунда.",
      );

      return;
    }

    setRetryingRoundTwo(true);
    setRoundTwoRecoveryError(null);
    setRoundTwoError(null);
    setStepErrorCode(null);

    try {
      const response = await fetch(
        "/api/council/round-two/retry",
        {
          method: "POST",

          headers: {
            "Content-Type":
              "application/json",
          },

          body: JSON.stringify({
            councilId:
              roundTwoRecovery
                .councilId,
          }),
        },
      );

      const payload =
        (await response.json()) as
          RoundTwoApiResponse;

      if (
        isRoundTwoRunningResponse(
          payload,
        )
      ) {
        setRoundTwoRunning(
          payload,
        );

        setRoundTwoRecovery(null);

        setRoundTwoExecutionMeta(
          executionMetaFromResponse(
            payload,
          ),
        );

        return;
      }

      if (
        isRoundTwoIncompleteResponse(
          payload,
        )
      ) {
        setRoundTwoRecovery(
          payload,
        );

        setRoundTwoRunning(null);

        setRoundTwoExecutionMeta(
          executionMetaFromResponse(
            payload,
          ),
        );

        // The retry did not help: say so instead of silently showing the same pause again
        // (a budget stop has its own message on the pause screen).
        if (!budgetStop(payload)) {
          setRoundTwoRecoveryError(
            [
              "Повтор не удался — второй раунд всё ещё не завершён.",
              failureLines(
                payload.failures,
                payload,
              ),
            ]
              .filter(Boolean)
              .join("\n"),
          );
        }

        await markCaseIncomplete(
          activeCase,
        );

        return;
      }

      if (
        !response.ok ||
        !isRoundTwoSuccessResponse(
          payload,
        )
      ) {
        const failures =
          "failures" in payload &&
          payload.failures?.length
            ? payload.failures
                .map(
                  (failure) =>
                    `${roleLabel(failure.roleId, failure.roleName)}: ${failure.error}`,
                )
                .join("\n")
            : "";

        const details =
          "details" in payload
            ? payload.details
            : undefined;

        const apiError =
          "error" in payload
            ? payload.error
            : undefined;

        throw apiStepError(
          payload,
          failures ||
            details ||
            apiError ||
            "Повтор второго раунда не завершён.",
        );
      }

      setRoundTwoRunning(null);
      setRoundTwoRecovery(null);

      setRoundTwoExecutionMeta(
        executionMetaFromResponse(
          payload,
        ),
      );

      await finalizeCouncilDecision(
        result.roundOne,
        comparison,
        payload.roundTwo,
        activeCase,
      );
    } catch (retryError) {
      await markCaseIncomplete(
        activeCase,
      );

      setRoundTwoRunning(null);

      setRoundTwoRecoveryError(
        requestErrorMessage(
          retryError,
          "Не удалось повторить второй раунд.",
        ),
      );

      setStepErrorCode(
        requestErrorCode(retryError),
      );
    } finally {
      setRetryingRoundTwo(false);
    }
  }

  async function resumeFinalDecision() {
    if (
      !result ||
      !comparison ||
      !roundTwo ||
      !activeCase
    ) {
      setFinalError(
        "Не удалось восстановить данные итогового синтеза.",
      );

      return;
    }

    await finalizeCouncilDecision(
      result.roundOne,
      comparison,
      roundTwo,
      activeCase,
    );
  }

  function resetDecisionResults() {
    setShowDetails(false);
    setPersistenceError(null);

    setRoundOneRecovery(null);
    setRoundOneRunning(null);
    setRetryingRoundOne(false);
    setRecoveryError(null);

    setRoundTwoRecovery(null);
    setRoundTwoRunning(null);
    setRetryingRoundTwo(false);
    setRoundTwoRecoveryError(null);

    setFinalRunning(null);

    setRoundTwoExecutionMeta(null);
    setFinalExecutionMeta(null);

    setResult(null);
    setError(null);

    setComparison(null);
    setComparisonRunning(null);
    setComparisonExecutionMeta(null);
    setComparisonError(null);
    setComparing(false);

    setRoundTwo(null);
    setRoundTwoError(null);
    setRoundTwoLoading(false);

    setDecisionCard(null);
    setFinalError(null);
    setFinalizing(false);
    setStepErrorCode(null);
    setCouncilStartedAt(null);
  }

  function clearPreparedBrief() {
    setBriefResult(null);
    setBriefError(null);
    setClarificationAnswers([]);
    setActiveCase(null);
    setPersistenceError(null);

    resetDecisionResults();
  }

  function startNewDecision() {
    setChallenge("");
    clearPreparedBrief();
  }

  async function prepareBrief() {
    const normalizedSource =
      challenge.trim();

    if (normalizedSource.length < 10) {
      setBriefError(
        "Опиши задачу подробнее — минимум 10 символов.",
      );

      return;
    }

    setBriefLoading(true);
    setBriefError(null);

    resetDecisionResults();

    try {
      const response = await fetch(
        "/api/briefs/prepare",
        {
          method: "POST",

          headers: {
            "Content-Type":
              "application/json",
          },

          body: JSON.stringify({
            sourceText:
              normalizedSource,
          }),
        },
      );

      const payload =
        (await response.json()) as
          | BriefBuilderResult
          | BriefBuilderErrorResponse;

      if (
        !response.ok ||
        "error" in payload
      ) {
        const failures =
          "failures" in payload &&
          payload.failures?.length
            ? payload.failures
                .map(
                  (failure) =>
                    `${roleLabel(failure.roleId, failure.roleName)}: ${failure.error}`,
                )
                .join("\n")
            : "";

        throw new Error(
          [
            // cost-fast: brief stopped by its budget limit -> plain text.
            briefBudgetMessage(payload) ??
            ("error" in payload
              ? payload.error
              : "Бриф не подготовлен."),
            failures,
          ]
            .filter(Boolean)
            .join("\n\n"),
        );
      }

      setBriefResult(payload);

      setClarificationAnswers(
        payload.brief
          .clarifyingQuestions
          .map(() => ""),
      );
    } catch (requestError) {
      const recovered = await tryRecoverBriefFromCache(normalizedSource);
      if (recovered) {
        setBriefResult(recovered);
        setClarificationAnswers(
          recovered.brief.clarifyingQuestions.map(() => ""),
        );
        setBriefError(null);
      } else {
        setBriefError(
          requestError instanceof Error
            ? requestError.message
            : "Не удалось подготовить бриф.",
        );
      }
    } finally {
      setBriefLoading(false);
    }
  }

  async function continueCouncilAfterRoundOne(
    data:
      CouncilSuccessResponse,

    caseReference:
      ActiveCaseReference,

    automaticCheck = 0,
  ): Promise<void> {
    setResult(
      data,
    );

    setRoundOneRecovery(null);
    setRoundOneRunning(null);
    setRecoveryError(null);

    setRoundTwoRunning(null);
    setFinalRunning(null);

    setRoundTwoExecutionMeta(null);
    setFinalExecutionMeta(null);

    setComparing(true);
    setComparisonError(null);
    setStepErrorCode(null);

    try {
      const comparisonResponse =
        await fetch(
          "/api/council/compare",
          {
            method:
              "POST",

            headers: {
              "Content-Type":
                "application/json",
            },

            body:
              JSON.stringify({
                roundOne:
                  data.roundOne,
              }),
          },
        );

      const comparisonPayload =
        (await comparisonResponse
          .json()) as
          ComparisonApiResponse;

      if (
        isComparisonRunningResponse(
          comparisonPayload,
        )
      ) {
        setComparisonRunning(
          comparisonPayload,
        );

        setComparison(null);

        setComparisonExecutionMeta(
          executionMetaFromResponse(
            comparisonPayload,
          ),
        );

        if (
          automaticCheck < 1
        ) {
          await waitForStatusCheck(
            5000,
          );

          await continueCouncilAfterRoundOne(
            data,
            caseReference,
            automaticCheck + 1,
          );
        }

        return;
      }

      if (
        !comparisonResponse.ok ||
        !isComparisonSuccessResponse(
          comparisonPayload,
        )
      ) {
        const details =
          "details" in
            comparisonPayload
            ? comparisonPayload
                .details
            : undefined;

        const apiError =
          "error" in
            comparisonPayload
            ? comparisonPayload
                .error
            : undefined;

        throw apiStepError(
          comparisonPayload,
          details ||
            apiError ||
            "Сравнение заключений не завершилось.",
        );
      }

      const resolvedComparison =
        comparisonPayload
          .comparison;

      setComparisonRunning(null);

      setComparisonExecutionMeta(
        executionMetaFromResponse(
          comparisonPayload,
        ),
      );

      setComparison(
        resolvedComparison,
      );

      await runRoundTwoAndFinalize(
        data.roundOne,
        resolvedComparison,
        caseReference,
      );
    } catch (
      comparisonFailure
    ) {
      await markCaseIncomplete(
        caseReference,
      );

      setComparisonRunning(null);

      setComparisonError(
        requestErrorMessage(
          comparisonFailure,
          "Сравнение заключений не завершилось.",
        ),
      );

      setStepErrorCode(
        requestErrorCode(comparisonFailure),
      );
    } finally {
      setComparing(false);
    }
  }

  async function resumeSemanticComparison() {
    if (
      !result ||
      !activeCase
    ) {
      setComparisonError(
        "Не удалось восстановить данные семантического сравнения.",
      );

      return;
    }

    await continueCouncilAfterRoundOne(
      result,
      activeCase,
    );
  }

  async function startCouncil() {
    if (!briefResult) {
      setError(
        "Сначала подготовьте бриф.",
      );

      return;
    }

    const hasMissingAnswers =
      briefResult.brief
        .clarifyingQuestions
        .some(
          (_question, index) =>
            !clarificationAnswers[
              index
            ]?.trim(),
        );

    if (hasMissingAnswers) {
      setBriefError(
        "Ответь на все важные уточняющие вопросы.",
      );

      return;
    }

    const normalizedChallenge =
      buildCouncilChallenge(
        challenge,
        briefResult.brief,
        clarificationAnswers,
      );

    const resolvedCouncilType =
      inferCouncilType(
        briefResult.brief,
      );

    let caseReference =
      activeCase;

    setCouncilStartedAt(
      (current) =>
        current ?? Date.now(),
    );

    setLoading(true);
    setResult(null);
    setError(null);

    setRoundOneRecovery(null);
    setRoundOneRunning(null);
    setRecoveryError(null);

    setComparison(null);
    setComparisonRunning(null);
    setComparisonExecutionMeta(null);
    setComparisonError(null);
    setComparing(false);

    setRoundTwo(null);
    setRoundTwoError(null);
    setRoundTwoLoading(false);

    setRoundTwoRecovery(null);
    setRoundTwoRunning(null);
    setRoundTwoRecoveryError(null);

    setDecisionCard(null);
    setFinalRunning(null);
    setFinalError(null);
    setFinalizing(false);

    setRoundTwoExecutionMeta(null);
    setFinalExecutionMeta(null);
    setPersistenceError(null);
    setStepErrorCode(null);

    try {
      if (!caseReference) {
        caseReference =
          await createCouncilCase(
            normalizedChallenge,
          );

        setActiveCase(
          caseReference,
        );
      }

      const currentCaseReference =
        caseReference;

      const response = await fetch(
        "/api/council",
        {
          method: "POST",

          headers: {
            "Content-Type":
              "application/json",
          },

          body: JSON.stringify({
            challenge:
              normalizedChallenge,

            councilType:
              resolvedCouncilType,
          }),
        },
      );

      const data =
        (await response.json()) as
          CouncilApiResponse;

      if (
        isCouncilRunningResponse(
          data,
        )
      ) {
        setRoundOneRunning(
          data,
        );

        setRoundOneRecovery(null);
        setRecoveryError(null);

        return;
      }

      if (
        isCouncilIncompleteResponse(
          data,
        )
      ) {
        setRoundOneRecovery(data);

        await markCaseIncomplete(
          currentCaseReference,
        );

        return;
      }

      if (
        !response.ok ||
        !isCouncilSuccessResponse(
          data,
        )
      ) {
        const failureDetails =
          "failures" in data &&
          data.failures?.length
            ? data.failures
                .map(
                  (failure) =>
                    `${roleLabel(failure.roleId, failure.roleName)}: ${failure.error}`,
                )
                .join("\n")
            : "";

        throw apiStepError(
          data,
          [
            "error" in data
              ? data.error
              : "Заседание совета не завершилось.",

            failureDetails,
          ]
            .filter(Boolean)
            .join("\n\n"),
        );
      }

      await continueCouncilAfterRoundOne(
        data,
        currentCaseReference,
      );
    } catch (requestError) {
      if (caseReference) {
        await markCaseIncomplete(
          caseReference,
        );
      }

      setError(
        requestErrorMessage(
          requestError,
          "Не удалось завершить заседание совета.",
        ),
      );

      setStepErrorCode(
        requestErrorCode(requestError),
      );
    } finally {
      setLoading(false);
    }
  }

  async function retryFailedRoundOne() {
    if (!roundOneRecovery) {
      return;
    }

    if (!activeCase) {
      setRecoveryError(
        "Связанный кейс не найден. Начни новое решение.",
      );

      return;
    }

    setRetryingRoundOne(true);
    setLoading(true);
    setRecoveryError(null);
    setError(null);
    setStepErrorCode(null);

    try {
      const response = await fetch(
        "/api/council/executions/retry",
        {
          method: "POST",

          headers: {
            "Content-Type":
              "application/json",
          },

          body: JSON.stringify({
            councilId:
              roundOneRecovery
                .sessionId,
          }),
        },
      );

      const data =
        (await response.json()) as
          CouncilApiResponse;

      if (
        isCouncilIncompleteResponse(
          data,
        )
      ) {
        setRoundOneRecovery(data);

        // The retry did not help: say so instead of silently showing the same pause again
        // (a budget stop has its own message on the pause screen).
        if (!budgetStop(data)) {
          setRecoveryError(
            [
              "Повтор не удался — не все эксперты ответили.",
              failureLines(
                data.failures,
                data,
              ),
            ]
              .filter(Boolean)
              .join("\n"),
          );
        }

        await markCaseIncomplete(
          activeCase,
        );

        return;
      }

      if (
        !response.ok ||
        !isCouncilSuccessResponse(
          data,
        )
      ) {
        const failureDetails =
          "failures" in data &&
          data.failures?.length
            ? data.failures
                .map(
                  (failure) =>
                    `${roleLabel(failure.roleId, failure.roleName)}: ${failure.error}`,
                )
                .join("\n")
            : "";

        throw apiStepError(
          data,
          [
            "error" in data
              ? data.error
              : "Повторная попытка не завершена.",

            failureDetails,
          ]
            .filter(Boolean)
            .join("\n\n"),
        );
      }

      await continueCouncilAfterRoundOne(
        data,
        activeCase,
      );
    } catch (retryError) {
      await markCaseIncomplete(
        activeCase,
      );

      setRecoveryError(
        requestErrorMessage(
          retryError,
          "Не удалось повторить недостающего эксперта.",
        ),
      );

      setStepErrorCode(
        requestErrorCode(retryError),
      );
    } finally {
      setRetryingRoundOne(false);
      setLoading(false);
    }
  }

  async function handleComposerSubmit(
    event: FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    if (briefResult) {
      await startCouncil();
      return;
    }

    await prepareBrief();
  }

  const clarificationComplete =
    briefResult?.brief
      .clarifyingQuestions
      .every(
        (_question, index) =>
          Boolean(
            clarificationAnswers[
              index
            ]?.trim(),
          ),
      ) ?? true;

  const composerBusy =
    briefLoading ||
    loading ||
    retryingRoundOne ||
    retryingRoundTwo;

  const workflowStep: 1 | 2 | 3 =
    decisionCard ||
    finalRunning ||
    roundOneRunning ||
    roundOneRecovery ||
    comparisonRunning ||
    roundTwoRunning ||
    roundTwoRecovery ||
    loading ||
    result ||
    comparing ||
    roundTwoLoading ||
    roundTwo ||
    finalizing ||
    Boolean(briefResult && error)
      ? 3
      : briefLoading || briefResult
        ? 2
        : 1;

  const councilStageLabel =
    retryingRoundTwo
      ? "Повторяем недостающий пересмотр"
      : retryingRoundOne
        ? "Повторяем недостающего эксперта"
      : finalizing
        ? "Формируем итоговое решение"
      : roundTwoLoading
        ? "Эксперты пересматривают выводы"
        : comparing
          ? "Сравниваем заключения экспертов"
          : "Эксперты независимо исследуют задачу";

  // speed-visible: "Этап N из 4" on the waiting screen. The four Council stages are
  // Round 1, comparison, Round 2, final decision; the brief comes before and has its own
  // waiting screen (step 2 "Бриф"), so it is not counted here.
  const councilStageNumber: 1 | 2 | 3 | 4 =
    finalizing
      ? 4
      : roundTwoLoading ||
          retryingRoundTwo
        ? 3
        : comparing
          ? 2
          : 1;

  return {
    challenge,
    setChallenge,
    briefResult,
    briefLoading,
    briefError,
    setBriefError,
    clarificationAnswers,
    setClarificationAnswers,
    loading,
    result,
    error,
    comparison,
    comparing,
    comparisonError,
    comparisonRunning,
    comparisonExecutionMeta,
    roundTwo,
    roundTwoLoading,
    roundTwoError,
    decisionCard,
    finalizing,
    finalError,
    showDetails,
    setShowDetails,
    persistenceError,
    roundOneRecovery,
    roundOneRunning,
    retryingRoundOne,
    recoveryError,
    roundTwoRecovery,
    roundTwoRunning,
    retryingRoundTwo,
    roundTwoRecoveryError,
    finalRunning,
    roundTwoExecutionMeta,
    finalExecutionMeta,
    stepErrorCode,
    startCouncil,
    retryFailedRoundOne,
    resumeSemanticComparison,
    resumeRoundTwoExecution,
    retryFailedRoundTwo,
    resumeFinalDecision,
    resetDecisionResults,
    clearPreparedBrief,
    startNewDecision,
    handleComposerSubmit,
    clarificationComplete,
    composerBusy,
    workflowStep,
    councilStageLabel,
    councilStageNumber,
    councilStartedAt,
  };
}

export type CouncilWorkflow = ReturnType<
  typeof useCouncilWorkflow
>;
