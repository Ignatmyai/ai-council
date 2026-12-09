// Full Final Decision Card of one saved run, for History (history-decision).
import { NextResponse } from "next/server";

import { readRunDecision } from "@/lib/cases/run-decision";
import { withVisitorKey } from "@/lib/byok/route";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{
    caseId: string;
    runId: string;
  }>;
};

export const GET = withVisitorKey(async function GET(
  _request: Request,
  context: RouteContext,
) {
  try {
    const { caseId, runId } =
      await context.params;

    const result = await readRunDecision(
      caseId,
      runId,
    );

    if (!result.found) {
      return NextResponse.json(
        {
          error: "Run not found.",
        },
        {
          status: 404,
        },
      );
    }

    return NextResponse.json({
      decisionCard: result.decisionCard,
    });
  } catch (error) {
    console.error(
      "Council run read error:",
      error,
    );

    return NextResponse.json(
      {
        error:
          "Council run could not be loaded.",
      },
      {
        status: 500,
      },
    );
  }
});
