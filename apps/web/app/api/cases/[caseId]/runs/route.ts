import {
  NextResponse,
} from "next/server";

import {
  saveCouncilRun,
} from "@/lib/cases/case-run-store";

import type {
  RoundOneResult,
} from "@/lib/council/types";

import type {
  SemanticComparison,
} from "@/lib/council/semantic-comparator";

import type {
  RoundTwoResult,
} from "@/lib/council/round-two";

import type {
  FinalDecisionCard,
} from "@/lib/council/final-synthesizer";
import { withVisitorKey } from "@/lib/byok/route";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{
    caseId: string;
  }>;
};

type SaveRunRequest = {
  briefVersionId?: unknown;
  roundOne?: unknown;
  comparison?: unknown;
  roundTwo?: unknown;
  decisionCard?: unknown;
};

export const POST = withVisitorKey(async function POST(
  request: Request,
  context: RouteContext,
) {
  try {
    const { caseId } =
      await context.params;

    const body =
      (await request.json()) as SaveRunRequest;

    if (
      typeof body.briefVersionId !==
      "string"
    ) {
      return NextResponse.json(
        {
          error:
            "briefVersionId is required.",
        },
        {
          status: 400,
        },
      );
    }

    const roundOne =
      body.roundOne as
        | RoundOneResult
        | undefined;

    const comparison =
      body.comparison as
        | SemanticComparison
        | undefined;

    const roundTwo =
      body.roundTwo as
        | RoundTwoResult
        | undefined;

    const decisionCard =
      body.decisionCard as
        | FinalDecisionCard
        | undefined;

    if (
      !roundOne ||
      !Array.isArray(
        roundOne.roles,
      ) ||
      roundOne.roles.length !== 5
    ) {
      return NextResponse.json(
        {
          error:
            "Completed Round 1 is required.",
        },
        {
          status: 400,
        },
      );
    }

    if (!comparison) {
      return NextResponse.json(
        {
          error:
            "Semantic comparison is required.",
        },
        {
          status: 400,
        },
      );
    }

    if (
      !roundTwo ||
      !Array.isArray(
        roundTwo.roles,
      ) ||
      roundTwo.roles.length !== 5
    ) {
      return NextResponse.json(
        {
          error:
            "Completed Round 2 is required.",
        },
        {
          status: 400,
        },
      );
    }

    if (!decisionCard) {
      return NextResponse.json(
        {
          error:
            "Final Decision Card is required.",
        },
        {
          status: 400,
        },
      );
    }

    const saved =
      await saveCouncilRun({
        caseId,
        briefVersionId:
          body.briefVersionId,

        roundOne,
        comparison,
        roundTwo,
        decisionCard,
      });

    return NextResponse.json(
      {
        run: saved.summary,
        case: saved.case,
      },
      {
        status: 201,
      },
    );
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Council run could not be saved.";

    return NextResponse.json(
      {
        error: message,
      },
      {
        status:
          message === "Case not found." ||
          message ===
            "Brief version not found."
            ? 404
            : 400,
      },
    );
  }
});