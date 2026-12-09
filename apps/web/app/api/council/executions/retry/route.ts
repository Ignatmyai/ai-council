import { withAbuseGuard } from "@/lib/abuse/guard";
import {
  NextResponse,
} from "next/server";

import {
  CouncilRoundError,
  retryFailedRoundOneRoles,
} from "@/lib/council/round-one";

import {
  getCouncilExecutionSnapshot,
  toCouncilExecutionProgress,
} from "@/lib/council/execution-store";

import {
  errorCodeFields,
  incompleteRoundErrorFields,
  withFailureCodes,
} from "@/lib/council/error-codes";
import { withVisitorKey } from "@/lib/byok/route";

export const runtime =
  "nodejs";

export const maxDuration =
  420;

type RetryRequest = {
  councilId?: unknown;
};

// abuse-guard outside (rate/concurrency refusal needs no key, ceiling covers the whole call),
// visitor key context inside (byok).
export const POST = withAbuseGuard(withVisitorKey(async function POST(
  request: Request,
) {
  try {
    const body =
      (await request.json()) as
        RetryRequest;

    if (
      typeof body.councilId !==
        "string" ||
      body.councilId.trim().length <
        10
    ) {
      return NextResponse.json(
        {
          error:
            "councilId is required.",

          errorCode:
            "internal_error",
        },
        {
          status: 400,
        },
      );
    }

    const result =
      await retryFailedRoundOneRoles(
        body.councilId.trim(),
      );

    return NextResponse.json({
      sessionId:
        result.councilId,

      status:
        result.status,

      councilType:
        result.councilType,

      providerCostUsd:
        result.totals.costUsd,

      roundOne:
        result,
    });
  } catch (error) {
    if (
      error instanceof
      CouncilRoundError
    ) {
      const snapshot =
        await getCouncilExecutionSnapshot(
          error.councilId,
        );

      return NextResponse.json(
        {
          sessionId:
            error.councilId,

          status:
            "round_one_incomplete",

          error:
            "Retry completed, but one or more experts are still unavailable.",

          ...incompleteRoundErrorFields(
            error.failures,
            // cost-fast: retryAllowed / retryCostUsd on a budget stop.
            { councilId: error.councilId, roles: snapshot?.roles },
          ),

          execution:
            snapshot
              ? toCouncilExecutionProgress(
                  snapshot,
                )
              : null,

          failures:
            withFailureCodes(
              error.failures,
            ),
        },
        {
          status: 409,
        },
      );
    }

    const message =
      error instanceof Error
        ? error.message
        : "Council retry failed.";

    return NextResponse.json(
      {
        error: message,

        // Nothing to retry (unknown/finished/running snapshot) is
        // retry_not_possible; otherwise classify the error.
        ...(/snapshot not found|no failed roles|still running/i.test(
          message,
        )
          ? {
              errorCode:
                "retry_not_possible" as const,
            }
          : errorCodeFields(error)),
      },
      {
        status:
          message ===
          "Council execution snapshot not found."
            ? 404
            : 400,
      },
    );
  }
}));
