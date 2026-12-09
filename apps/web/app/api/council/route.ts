import { councilChallengeTooLong, withAbuseGuard } from "@/lib/abuse/guard";
import { NextResponse } from "next/server";

import {
  CouncilExecutionInProgressError,
  CouncilRoundError,
  runIndependentRoundOne,
} from "@/lib/council/round-one";

import {
  getCouncilExecutionSnapshot,
  toCouncilExecutionProgress,
} from "@/lib/council/execution-store";
import type { CouncilType } from "@/lib/council/types";
import {
  errorCodeFields,
  incompleteRoundErrorFields,
  withFailureCodes,
} from "@/lib/council/error-codes";
import { withVisitorKey } from "@/lib/byok/route";

export const runtime = "nodejs";
export const maxDuration = 420;

type CouncilRequestBody = {
  challenge?: unknown;
  councilType?: unknown;
};

function normalizeCouncilType(value: unknown): CouncilType | null {
  if (typeof value !== "string") {
    return null;
  }

  const normalized = value.trim().toLowerCase();

  const values: Record<string, CouncilType> = {
    architecture: "architecture",
    "architecture council": "architecture",
    business: "business",
    "business council": "business",
    security: "security",
    "security council": "security",
  };

  return values[normalized] || null;
}

// abuse-guard outside (rate/concurrency refusal needs no key, ceiling covers the whole call),
// visitor key context inside (byok).
export const POST = withAbuseGuard(withVisitorKey(async function POST(request: Request) {
  try {
    const body = (await request.json()) as CouncilRequestBody;

    if (
      typeof body.challenge !== "string" ||
      body.challenge.trim().length < 10
    ) {
      return NextResponse.json(
        {
          error:
            "Challenge must contain at least 10 non-whitespace characters.",
          errorCode: "internal_error",
        },
        {
          status: 400,
        },
      );
    }

    // abuse-guard: the challenge is question + brief + answers (was a flat 30 000 with an
    // English error, so a question that passed the brief could stop here). 413 too_large in Russian.
    const tooLong = councilChallengeTooLong(body.challenge);
    if (tooLong) return tooLong;

    const councilType = normalizeCouncilType(body.councilType);

    if (!councilType) {
      return NextResponse.json(
        {
          error:
            "Council type must be architecture, business, or security.",
          errorCode: "internal_error",
        },
        {
          status: 400,
        },
      );
    }

    const execution =
      await runIndependentRoundOne(
        body.challenge.trim(),
        councilType,
      );

    const {
      duplicateHit,
      incrementalCostUsd,
      ...result
    } = execution;

    return NextResponse.json({
      sessionId:
        result.councilId,

      status:
        result.status,

      councilType:
        result.councilType,

      providerCostUsd:
        result.totals.costUsd,

      duplicateHit,
      incrementalCostUsd,

      roundOne:
        result,
    });
  } catch (error) {
    if (
      error instanceof
      CouncilExecutionInProgressError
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
            "round_one_running",

          duplicateHit: true,
          incrementalCostUsd: 0,

          error:
            "An identical Council execution is already running.",

          // In progress, not a failure: check `status` first.
          errorCode: "internal_error",

          execution:
            snapshot
              ? toCouncilExecutionProgress(
                  snapshot,
                )
              : null,
        },
        {
          status: 409,
        },
      );
    }

    if (
      error instanceof
      CouncilRoundError
    ) {
      console.error(
        "Required Council roles failed:",
        error.failures,
      );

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

          duplicateHit:
            error.duplicateHit,

          incrementalCostUsd:
            error.incrementalCostUsd,

          error:
            "Round 1 paused because one or more required experts did not complete.",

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
            ).map(
              (failure) => ({
                roleId:
                  failure.roleId,

                roleName:
                  failure.roleName,

                model:
                  failure.model,

                errorCode:
                  failure.errorCode,

                error:
                  process.env
                    .NODE_ENV ===
                  "development"
                    ? failure.error
                    : "Model execution failed.",
              }),
            ),
        },
        {
          status: 409,
        },
      );
    }

    console.error("Council API error:", error);

    return NextResponse.json(
      {
        error: "The Council request could not be completed.",
        ...errorCodeFields(error),
        details:
          process.env.NODE_ENV === "development" &&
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