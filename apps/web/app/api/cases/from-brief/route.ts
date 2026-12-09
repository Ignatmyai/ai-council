import { NextResponse } from "next/server";

import {
  createCase,
  type BriefVersion,
} from "@/lib/cases/case-store";
import { withVisitorKey } from "@/lib/byok/route";

export const runtime = "nodejs";

type RiskLevel =
  BriefVersion["riskLevel"];

type CreateFromBriefRequest = {
  sourceText?: unknown;
  title?: unknown;
  summary?: unknown;
  tags?: unknown;
  preparedBrief?: unknown;
  domains?: unknown;
  riskLevel?: unknown;
};

function readStringList(
  value: unknown,
): string[] | null {
  if (value === undefined) {
    return [];
  }

  if (
    !Array.isArray(value) ||
    !value.every(
      (item) =>
        typeof item === "string",
    )
  ) {
    return null;
  }

  return value;
}

function readRiskLevel(
  value: unknown,
): RiskLevel | null {
  if (
    value === "low" ||
    value === "medium" ||
    value === "high" ||
    value === "critical"
  ) {
    return value;
  }

  return null;
}

export const POST = withVisitorKey(async function POST(
  request: Request,
) {
  try {
    const body =
      (await request.json()) as
        CreateFromBriefRequest;

    if (
      typeof body.sourceText !==
        "string" ||
      body.sourceText.trim().length < 10
    ) {
      return NextResponse.json(
        {
          error:
            "sourceText must contain at least 10 characters.",
        },
        {
          status: 400,
        },
      );
    }

    if (
      typeof body.preparedBrief !==
        "string" ||
      body.preparedBrief.trim().length <
        10
    ) {
      return NextResponse.json(
        {
          error:
            "preparedBrief is required.",
        },
        {
          status: 400,
        },
      );
    }

    const tags =
      readStringList(body.tags);

    const domains =
      readStringList(body.domains);

    if (!tags || !domains) {
      return NextResponse.json(
        {
          error:
            "tags and domains must be arrays of strings.",
        },
        {
          status: 400,
        },
      );
    }

    const riskLevel =
      readRiskLevel(
        body.riskLevel,
      );

    if (!riskLevel) {
      return NextResponse.json(
        {
          error:
            "Unsupported riskLevel.",
        },
        {
          status: 400,
        },
      );
    }

    const sourceText =
      body.sourceText.trim();

    const councilCase =
      await createCase({
        sourceText,

        title:
          typeof body.title === "string"
            ? body.title
                .trim()
                .slice(0, 160)
            : undefined,

        summary:
          typeof body.summary === "string"
            ? body.summary
                .trim()
                .slice(0, 500)
            : sourceText.slice(0, 500),

        tags,

        preparedBrief:
          body.preparedBrief.trim(),

        domains,
        riskLevel,
        status: "running",
      });

    return NextResponse.json(
      {
        case: councilCase,
      },
      {
        status: 201,
      },
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Case could not be created from Brief.",
      },
      {
        status: 400,
      },
    );
  }
});
