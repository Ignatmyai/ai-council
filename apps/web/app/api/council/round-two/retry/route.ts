import { withAbuseGuard } from "@/lib/abuse/guard";
import { NextResponse } from "next/server";

import {
  retryFailedRoundTwoRoles,
  RoundTwoError,
} from "@/lib/council/round-two";

import {
  getRoundTwoExecutionSnapshot,
  toRoundTwoExecutionProgress,
} from "@/lib/council/round-two-execution-store";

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

type RetryRoundTwoRequest = {
  councilId?: string;
};

// abuse-guard outside (rate/concurrency refusal needs no key, ceiling covers the whole call),
// visitor key context inside (byok).
export const POST = withAbuseGuard(withVisitorKey(async function POST(
  request: Request,
) {
  try {
    const body =
      (await request.json()) as
        RetryRoundTwoRequest;

    const councilId =
      body.councilId?.trim();

    if (!councilId) {
      return NextResponse.json(
        {
          error:
            "Council execution identifier is required.",

          errorCode:
            "internal_error",
        },
        {
          status: 400,
        },
      );
    }

    const snapshot =
      await getRoundTwoExecutionSnapshot(
        councilId,
      );

    if (!snapshot) {
      return NextResponse.json(
        {
          error:
            "Round 2 execution snapshot not found.",

          errorCode:
            "retry_not_possible",
        },
        {
          status: 404,
        },
      );
    }

    const failedRoles =
      snapshot.roles.filter(
        (role) =>
          role.status ===
          "failed",
      );

    if (
      failedRoles.length === 0 &&
      snapshot.status !==
        "completed"
    ) {
      return NextResponse.json(
        {
          status:
            "round_two_not_retryable",

          councilId,

          error:
            "Round 2 currently has no failed roles to retry.",

          errorCode:
            "retry_not_possible",

          execution:
            toRoundTwoExecutionProgress(
              snapshot,
            ),
        },
        {
          status: 409,
        },
      );
    }

    try {
      const roundTwo =
        await retryFailedRoundTwoRoles(
          councilId,
        );

      return NextResponse.json({
        status:
          "round_two_completed",

        councilId,
        roundTwo,
      });
    } catch (error) {
      if (
        error instanceof
        RoundTwoError
      ) {
        const updatedSnapshot =
          await getRoundTwoExecutionSnapshot(
            councilId,
          );

        return NextResponse.json(
          {
            status:
              "round_two_incomplete",

            councilId,

            error:
              "Round 2 remains incomplete.",

            ...incompleteRoundErrorFields(
              error.failures,
              // cost-fast: retryAllowed / retryCostUsd on a budget stop.
              { councilId, roles: updatedSnapshot?.roles },
            ),

            execution:
              updatedSnapshot
                ? toRoundTwoExecutionProgress(
                    updatedSnapshot,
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

      throw error;
    }
  } catch (error) {
    console.error(
      "Round 2 retry error:",
      error,
    );

    return NextResponse.json(
      {
        error:
          "Round 2 retry could not be completed.",

        ...errorCodeFields(error),

        details:
          process.env.NODE_ENV ===
            "development" &&
          error instanceof Error
            ? error.message
            : undefined,
      },
      {
        status: 500,
      },
    );
  }
}));
