import {
  NextResponse,
} from "next/server";

import {
  createCouncilExecutionSnapshot,
  getCouncilExecutionSnapshot,
  toCouncilExecutionProgress,
} from "@/lib/council/execution-store";

import type {
  CouncilType,
} from "@/lib/council/types";
import { withVisitorKey } from "@/lib/byok/route";

export const runtime =
  "nodejs";

type CreateExecutionRequest = {
  challenge?: unknown;
  councilType?: unknown;
};

function readCouncilType(
  value: unknown,
): CouncilType | null {
  if (
    value === "architecture" ||
    value === "business" ||
    value === "security"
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
        CreateExecutionRequest;

    if (
      typeof body.challenge !==
        "string" ||
      body.challenge.trim().length <
        10
    ) {
      return NextResponse.json(
        {
          error:
            "challenge must contain at least 10 characters.",
          errorCode: "internal_error",
        },
        {
          status: 400,
        },
      );
    }

    const councilType =
      readCouncilType(
        body.councilType,
      );

    if (!councilType) {
      return NextResponse.json(
        {
          error:
            "Unsupported councilType.",
          errorCode: "internal_error",
        },
        {
          status: 400,
        },
      );
    }

    const snapshot =
      await createCouncilExecutionSnapshot({
        challenge:
          body.challenge,

        councilType,
      });

    return NextResponse.json(
      {
        execution:
          toCouncilExecutionProgress(
            snapshot,
          ),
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
            : "Execution snapshot could not be created.",
        errorCode: "internal_error",
      },
      {
        status: 400,
      },
    );
  }
});

export const GET = withVisitorKey(async function GET(
  request: Request,
) {
  try {
    const councilId =
      new URL(request.url)
        .searchParams
        .get("councilId");

    if (!councilId) {
      return NextResponse.json(
        {
          error:
            "councilId is required.",
          errorCode: "internal_error",
        },
        {
          status: 400,
        },
      );
    }

    const snapshot =
      await getCouncilExecutionSnapshot(
        councilId,
      );

    if (!snapshot) {
      return NextResponse.json(
        {
          error:
            "Council execution not found.",
          errorCode: "internal_error",
        },
        {
          status: 404,
        },
      );
    }

    return NextResponse.json({
      execution:
        toCouncilExecutionProgress(
          snapshot,
        ),
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Execution snapshot could not be loaded.",
        errorCode: "internal_error",
      },
      {
        status: 400,
      },
    );
  }
});
