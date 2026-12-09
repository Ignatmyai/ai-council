import { NextResponse } from "next/server";

import {
  archiveCase,
  getCaseById,
  isCaseStatus,
  updateCase,
  type CaseStatus,
} from "@/lib/cases/case-store";
import { withVisitorKey } from "@/lib/byok/route";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{
    caseId: string;
  }>;
};

type UpdateCaseRequest = {
  title?: unknown;
  summary?: unknown;
  starred?: unknown;
  status?: unknown;
  tags?: unknown;
};

export const GET = withVisitorKey(async function GET(
  _request: Request,
  context: RouteContext,
) {
  try {
    const { caseId } =
      await context.params;

    const councilCase =
      await getCaseById(caseId);

    if (!councilCase) {
      return NextResponse.json(
        {
          error: "Case not found.",
        },
        {
          status: 404,
        },
      );
    }

    return NextResponse.json({
      case: councilCase,
    });
  } catch (error) {
    console.error(
      "Case read error:",
      error,
    );

    return NextResponse.json(
      {
        error:
          "Case could not be loaded.",
      },
      {
        status: 500,
      },
    );
  }
});

export const PATCH = withVisitorKey(async function PATCH(
  request: Request,
  context: RouteContext,
) {
  try {
    const { caseId } =
      await context.params;

    const body =
      (await request.json()) as UpdateCaseRequest;

    if (
      body.title !== undefined &&
      typeof body.title !== "string"
    ) {
      return NextResponse.json(
        {
          error:
            "title must be a string.",
        },
        {
          status: 400,
        },
      );
    }

    if (
      body.summary !== undefined &&
      typeof body.summary !== "string"
    ) {
      return NextResponse.json(
        {
          error:
            "summary must be a string.",
        },
        {
          status: 400,
        },
      );
    }

    if (
      body.starred !== undefined &&
      typeof body.starred !== "boolean"
    ) {
      return NextResponse.json(
        {
          error:
            "starred must be true or false.",
        },
        {
          status: 400,
        },
      );
    }

    let status: CaseStatus | undefined;

    if (body.status !== undefined) {
      if (
        typeof body.status !== "string" ||
        !isCaseStatus(body.status)
      ) {
        return NextResponse.json(
          {
            error:
              "Unsupported case status.",
          },
          {
            status: 400,
          },
        );
      }

      status = body.status;
    }

    let tags: string[] | undefined;

    if (body.tags !== undefined) {
      if (
        !Array.isArray(body.tags) ||
        !body.tags.every(
          (value) =>
            typeof value === "string",
        )
      ) {
        return NextResponse.json(
          {
            error:
              "tags must be an array of strings.",
          },
          {
            status: 400,
          },
        );
      }

      tags = body.tags;
    }

    const councilCase =
      await updateCase(caseId, {
        title:
          typeof body.title === "string"
            ? body.title
            : undefined,

        summary:
          typeof body.summary === "string"
            ? body.summary
            : undefined,

        starred:
          typeof body.starred === "boolean"
            ? body.starred
            : undefined,

        status,
        tags,
      });

    if (!councilCase) {
      return NextResponse.json(
        {
          error: "Case not found.",
        },
        {
          status: 404,
        },
      );
    }

    return NextResponse.json({
      case: councilCase,
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Case could not be updated.";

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

export const DELETE = withVisitorKey(async function DELETE(
  _request: Request,
  context: RouteContext,
) {
  try {
    const { caseId } =
      await context.params;

    const councilCase =
      await archiveCase(caseId);

    if (!councilCase) {
      return NextResponse.json(
        {
          error: "Case not found.",
        },
        {
          status: 404,
        },
      );
    }

    return NextResponse.json({
      case: councilCase,
    });
  } catch (error) {
    console.error(
      "Case archive error:",
      error,
    );

    return NextResponse.json(
      {
        error:
          "Case could not be archived.",
      },
      {
        status: 500,
      },
    );
  }
});