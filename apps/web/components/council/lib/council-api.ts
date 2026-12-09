// Stateless API helpers used by the Council workflow (moved 1:1 from HomePage in app/page.tsx).
import type { SemanticComparison } from "@/components/ui/council/SemanticComparisonPanel";
import type {
  FinalDecisionCard,
  RoundTwoResult,
} from "@/components/ui/council/DecisionLifecyclePanel";

import type {
  ActiveCaseReference,
  ExecutionReuseMeta,
  RoundOneResult,
} from "@/components/council/types";
import { isByokActive } from "@/components/byok/byok-client";
import { saveRunLocally, type StoredCase } from "@/components/byok/local-history";
import { DEMO_MODE } from "@/lib/demo/mode";

export async function markCaseIncomplete(
  caseReference:
    ActiveCaseReference,
): Promise<void> {
  try {
    await fetch(
      `/api/cases/${caseReference.caseId}`,
      {
        method: "PATCH",

        headers: {
          "Content-Type":
            "application/json",
        },

        body: JSON.stringify({
          status: "incomplete",
        }),
      },
    );
  } catch (historyError) {
    console.warn(
      "Case status update failed:",
      historyError,
    );
  }
}

export async function saveCompletedRun(
  caseReference:
    ActiveCaseReference,

  roundOne: RoundOneResult,

  semanticComparison:
    SemanticComparison,

  completedRoundTwo:
    RoundTwoResult,

  completedDecisionCard:
    FinalDecisionCard,
): Promise<void> {
  const response = await fetch(
    `/api/cases/${caseReference.caseId}/runs`,
    {
      method: "POST",

      headers: {
        "Content-Type":
          "application/json",
      },

      body: JSON.stringify({
        briefVersionId:
          caseReference
            .briefVersionId,

        roundOne,

        comparison:
          semanticComparison,

        roundTwo:
          completedRoundTwo,

        decisionCard:
          completedDecisionCard,
      }),
    },
  );

  const payload =
    (await response.json()) as {
      error?: string;
      run?: { id?: string };
      case?: StoredCase;
    };

  if (!response.ok) {
    throw new Error(
      payload.error ||
        "Решение не сохранилось в истории.",
    );
  }

  // byok: the visitor's history lives in this browser (the server copy is temporary).
  // pages-demo: the demo has no server, its history lives in the browser too.
  if ((isByokActive() || DEMO_MODE) && payload.case && payload.run?.id) {
    try {
      saveRunLocally(payload.case, payload.run.id, completedDecisionCard);
    } catch {
      throw new Error(
        "Решение не сохранилось в истории браузера: место в браузере закончилось. Скачайте свои решения и очистите историю.",
      );
    }
  }
}

export function executionMetaFromResponse(
  value: {
    duplicateHit?: boolean;
    incrementalCostUsd?: number;
  },
): ExecutionReuseMeta {
  return {
    duplicateHit:
      Boolean(
        value.duplicateHit,
      ),

    incrementalCostUsd:
      typeof value
        .incrementalCostUsd ===
        "number"
        ? value
            .incrementalCostUsd
        : 0,
  };
}

export async function waitForStatusCheck(
  milliseconds: number,
): Promise<void> {
  await new Promise<void>(
    (resolve) => {
      window.setTimeout(
        resolve,
        milliseconds,
      );
    },
  );
}
