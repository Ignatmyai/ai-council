import { withAbuseGuard } from "@/lib/abuse/guard";
import { NextResponse } from "next/server";

import {
  RoundTwoError,
  RoundTwoExecutionInProgressError,
  runRoundTwo,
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

import type {
  RoundOneResult,
} from "@/lib/council/types";

import type {
  SemanticComparison,
} from "@/lib/council/semantic-comparator";
import { withVisitorKey } from "@/lib/byok/route";

export const runtime = "nodejs";
export const maxDuration = 420;

type RoundTwoRequest = {
  roundOne?: RoundOneResult;
  comparison?: SemanticComparison;
};

// abuse-guard outside (rate/concurrency refusal needs no key, ceiling covers the whole call),
// visitor key context inside (byok).
export const POST = withAbuseGuard(withVisitorKey(async function POST(
  request: Request,
) {
  try {
    const body =
      (await request.json()) as RoundTwoRequest;

    if (
      !body.roundOne ||
      (body.roundOne.roles?.length ?? 0) !== 5
    ) {
      // Round 2 needs all five Round 1 positions; the old "3 of 5"
      // promise was never true (fix-engine, defect 16).
      return NextResponse.json(
        {
          error:
            "All 5 roles must complete Round 1 to proceed.",

          errorCode:
            "internal_error",
        },
        {
          status: 400,
        },
      );
    }

    if (!body.comparison) {
      return NextResponse.json(
        {
          error:
            "Semantic comparison is required.",

          errorCode:
            "internal_error",
        },
        {
          status: 400,
        },
      );
    }

    const execution =
      await runRoundTwo(
        body.roundOne,
        body.comparison,
      );

    const {
      duplicateHit,
      incrementalCostUsd,
      ...roundTwo
    } = execution;

    return NextResponse.json({
      status:
        "round_two_completed",

      councilId:
        roundTwo.councilId,

      duplicateHit,
      incrementalCostUsd,

      roundTwo,
    });
  } catch (error) {
    if (
      error instanceof
      RoundTwoExecutionInProgressError
    ) {
      const snapshot =
        await getRoundTwoExecutionSnapshot(
          error.councilId,
        );

      return NextResponse.json(
        {
          status:
            "round_two_running",

          councilId:
            error.councilId,

          duplicateHit:
            true,

          incrementalCostUsd:
            0,

          error:
            "An identical Round 2 execution is already running.",

          // In progress, not a failure: check `status` first.
          errorCode:
            "internal_error",

          execution:
            snapshot
              ? toRoundTwoExecutionProgress(
                  snapshot,
                )
              : null,
        },
        {
          status:
            409,
        },
      );
    }

    if (
      error instanceof
      RoundTwoError
    ) {
      const snapshot =
        await getRoundTwoExecutionSnapshot(
          error.councilId,
        );

      return NextResponse.json(
        {
          status:
            "round_two_incomplete",

          councilId:
            error.councilId,

          duplicateHit:
            error.duplicateHit,

          incrementalCostUsd:
            error.incrementalCostUsd,

          error:
            "Round 2 paused because one or more experts did not complete.",

          ...incompleteRoundErrorFields(
            error.failures,
            // cost-fast: retryAllowed / retryCostUsd on a budget stop.
            { councilId: error.councilId, roles: snapshot?.roles },
          ),

          execution:
            snapshot
              ? toRoundTwoExecutionProgress(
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

    console.error(
      "Round 2 error:",
      error,
    );

    return NextResponse.json(
      {
        error:
          "Round 2 could not be completed.",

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
