import { questionTooLong, withAbuseGuard } from "@/lib/abuse/guard";
import { NextResponse } from "next/server";

import {
  BriefBudgetError,
  BriefBuilderError,
  prepareCouncilBrief,
} from "@/lib/briefs/brief-builder";
import { withVisitorKey } from "@/lib/byok/route";

export const runtime = "nodejs";
export const maxDuration = 180;

type PrepareBriefRequest = {
  sourceText?: unknown;
};

// abuse-guard outside (rate/concurrency refusal needs no key, ceiling covers the whole call),
// visitor key context inside (byok).
export const POST = withAbuseGuard(withVisitorKey(async function POST(
  request: Request,
) {
  try {
    const body =
      (await request.json()) as PrepareBriefRequest;

    if (
      typeof body.sourceText !==
      "string"
    ) {
      return NextResponse.json(
        {
          error:
            "sourceText is required.",
        },
        {
          status: 400,
        },
      );
    }

    // abuse-guard: question length limit (ABUSE_MAX_QUESTION_CHARS), 413 errorCode too_large.
    const tooLong = questionTooLong(body.sourceText);
    if (tooLong) return tooLong;

    const result =
      await prepareCouncilBrief(
        body.sourceText,
      );

    return NextResponse.json(
      result,
    );
  } catch (error) {
    // cost-fast: the brief did not fit its budget limit; no model was
    // called. Same errorCode contract as app/api/council/**.
    if (error instanceof BriefBudgetError) {
      return NextResponse.json(
        {
          error: error.message,
          errorCode: "budget_exhausted",
          budgetScope: "brief",
          budgetLimitUsd: error.maxBudgetUsd,
          budgetSpentUsd: error.spentUsd,
        },
        {
          status: 409,
        },
      );
    }

    if (
      error instanceof
      BriefBuilderError
    ) {
      return NextResponse.json(
        {
          error:
            "Brief Builder could not complete all five Core Council models.",

          failures:
            error.failures,
        },
        {
          status: 502,
        },
      );
    }

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Brief could not be prepared.",
      },
      {
        status: 400,
      },
    );
  }
}));