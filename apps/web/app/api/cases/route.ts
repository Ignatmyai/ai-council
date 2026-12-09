import { NextResponse } from "next/server";

import {
  createCase,
  isCaseStatus,
  listCases,
} from "@/lib/cases/case-store";
import { withVisitorKey } from "@/lib/byok/route";

export const runtime = "nodejs";

type CreateCaseRequest = {
  sourceText?: unknown;
  title?: unknown;
  summary?: unknown;
  tags?: unknown;
};

export const GET = withVisitorKey(async function GET(request: Request) {
  try {
    const url = new URL(request.url);

    const query =
      url.searchParams.get("q")?.trim() ||
      undefined;

    const starredValue =
      url.searchParams.get("starred");

    if (
      starredValue !== null &&
      starredValue !== "true" &&
      starredValue !== "false"
    ) {
      return NextResponse.json(
        {
          error:
            'The "starred" parameter must be true or false.',
        },
        {
          status: 400,
        },
      );
    }

    const starred =
      starredValue === null
        ? undefined
        : starredValue === "true";

    const statusValue =
      url.searchParams.get("status");

    if (
      statusValue !== null &&
      !isCaseStatus(statusValue)
    ) {
      return NextResponse.json(
        {
          error: "Unsupported case status.",
        },
        {
          status: 400,
        },
      );
    }

    const status =
      statusValue !== null &&
      isCaseStatus(statusValue)
        ? statusValue
        : undefined;

    const cases = await listCases({
      query,
      starred,
      status,
    });

    return NextResponse.json({
      cases,
      total: cases.length,
    });
  } catch (error) {
    console.error(
      "Case History list error:",
      error,
    );

    return NextResponse.json(
      {
        error:
          "Case History could not be loaded.",
      },
      {
        status: 500,
      },
    );
  }
}, { byokNotFound: true });

export const POST = withVisitorKey(async function POST(request: Request) {
  try {
    const body =
      (await request.json()) as CreateCaseRequest;

    if (
      typeof body.sourceText !== "string"
    ) {
      return NextResponse.json(
        {
          error: "sourceText is required.",
        },
        {
          status: 400,
        },
      );
    }

    const tags = Array.isArray(body.tags)
      ? body.tags.filter(
          (value): value is string =>
            typeof value === "string",
        )
      : undefined;

    const councilCase = await createCase({
      sourceText: body.sourceText,

      title:
        typeof body.title === "string"
          ? body.title
          : undefined,

      summary:
        typeof body.summary === "string"
          ? body.summary
          : undefined,

      tags,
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
    const message =
      error instanceof Error
        ? error.message
        : "Case could not be created.";

    return NextResponse.json(
      {
        error: message,
      },
      {
        status: 400,
      },
    );
  }
});