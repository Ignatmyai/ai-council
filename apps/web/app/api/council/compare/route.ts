import { withAbuseGuard } from "@/lib/abuse/guard";
import { NextResponse } from "next/server";

import {
  compareRoundOne,
  SemanticComparisonInProgressError,
} from "@/lib/council/semantic-comparator";

import { errorCodeFields } from "@/lib/council/error-codes";

import type {
  RoundOneResult,
} from "@/lib/council/types";
import { withVisitorKey } from "@/lib/byok/route";

export const runtime = "nodejs";
export const maxDuration = 240;

type CompareRequest = {
  roundOne?: RoundOneResult;
};

// abuse-guard outside (rate/concurrency refusal needs no key, ceiling covers the whole call),
// visitor key context inside (byok).
export const POST = withAbuseGuard(withVisitorKey(async function POST(
  request: Request,
) {
  try {
    const body =
      (await request.json()) as CompareRequest;

    if (
      !body.roundOne ||
      !Array.isArray(
        body.roundOne.roles,
      ) ||
      body.roundOne.roles.length !== 5
    ) {
      return NextResponse.json(
        {
          error:
            "A completed five-role Round 1 result is required.",

          errorCode:
            "internal_error",
        },
        {
          status: 400,
        },
      );
    }

    const execution =
      await compareRoundOne(
        body.roundOne,
      );

    const {
      duplicateHit,
      incrementalCostUsd,
      ...comparison
    } = execution;

    return NextResponse.json({
      status:
        "comparison_completed",

      councilId:
        body.roundOne.councilId,

      duplicateHit,
      incrementalCostUsd,

      comparison,
    });
  } catch (error) {
    if (
      error instanceof
      SemanticComparisonInProgressError
    ) {
      return NextResponse.json(
        {
          status:
            "comparison_running",

          councilId:
            error.councilId,

          duplicateHit:
            true,

          incrementalCostUsd:
            0,

          error:
            "An identical semantic comparison is already running.",

          // In progress, not a failure: check `status` first.
          errorCode:
            "internal_error",
        },
        {
          status:
            409,
        },
      );
    }

    console.error(
      "Semantic comparator error:",
      error,
    );

    return NextResponse.json(
      {
        error:
          "Semantic comparison could not be completed.",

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
