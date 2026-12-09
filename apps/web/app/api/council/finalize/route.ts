import { withAbuseGuard } from "@/lib/abuse/guard";
import {
  createHash,
  randomUUID,
} from "node:crypto";

import {
  mkdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";

import path from "node:path";

import {
  NextResponse,
} from "next/server";

import {
  synthesizeFinalDecision,
} from "@/lib/council/final-synthesizer";

import { errorCodeFields } from "@/lib/council/error-codes";

import type {
  RoundOneResult,
} from "@/lib/council/types";

import type {
  SemanticComparison,
} from "@/lib/council/semantic-comparator";

import type {
  RoundTwoResult,
} from "@/lib/council/round-two";
import { dataRoot } from "@/lib/byok/visitor-context";
import { withVisitorKey } from "@/lib/byok/route";

export const runtime =
  "nodejs";

export const maxDuration =
  240;

type FinalizeRequest = {
  roundOne?:
    RoundOneResult;

  comparison?:
    SemanticComparison;

  roundTwo?:
    RoundTwoResult;
};

type FinalDecisionCard =
  Awaited<
    ReturnType<
      typeof synthesizeFinalDecision
    >
  >;

type FinalDecisionIdentity = {
  inputHash:
    string;

  councilId:
    string;
};

type FinalDecisionCacheRecord = {
  version:
    1;

  protocolVersion:
    "final-decision-v1";

  inputHash:
    string;

  councilId:
    string;

  decisionCard:
    FinalDecisionCard;

  createdAt:
    string;
};

const finalCacheDirectory = (): string =>
  path.join(
    dataRoot(),
    "final-decisions",
  );

const finalClaimDirectory = (): string =>
  path.join(
    dataRoot(),
    "final-decision-claims",
  );

function isFileSystemError(
  error: unknown,
  code: string,
): boolean {
  return (
    typeof error ===
      "object" &&
    error !== null &&
    "code" in error &&
    (
      error as {
        code?: unknown;
      }
    ).code === code
  );
}

function createFinalDecisionIdentity(
  roundOne:
    RoundOneResult,

  comparison:
    SemanticComparison,

  roundTwo:
    RoundTwoResult,
): FinalDecisionIdentity {
  const inputHash =
    createHash("sha256")
      .update(
        JSON.stringify({
          protocolVersion:
            "final-decision-v1",

          councilId:
            roundOne.councilId,

          roundOne,
          comparison,
          roundTwo,
        }),
      )
      .digest("hex");

  return {
    inputHash,

    councilId:
      roundOne.councilId,
  };
}

function finalCachePath(
  identity:
    FinalDecisionIdentity,
): string {
  return path.join(
    finalCacheDirectory(),
    `${identity.inputHash}.json`,
  );
}

function finalClaimPath(
  identity:
    FinalDecisionIdentity,
): string {
  return path.join(
    finalClaimDirectory(),
    identity.inputHash,
  );
}

async function readCachedDecision(
  identity:
    FinalDecisionIdentity,
): Promise<
  FinalDecisionCacheRecord | null
> {
  try {
    const raw =
      await readFile(
        finalCachePath(
          identity,
        ),
        "utf8",
      );

    const cached =
      JSON.parse(
        raw,
      ) as FinalDecisionCacheRecord;

    if (
      cached.version !== 1 ||
      cached.protocolVersion !==
        "final-decision-v1" ||
      cached.inputHash !==
        identity.inputHash ||
      cached.councilId !==
        identity.councilId ||
      !cached.decisionCard
    ) {
      return null;
    }

    return cached;
  } catch (error) {
    if (
      isFileSystemError(
        error,
        "ENOENT",
      )
    ) {
      return null;
    }

    throw error;
  }
}

async function writeCachedDecision(
  identity:
    FinalDecisionIdentity,

  decisionCard:
    FinalDecisionCard,
): Promise<void> {
  await mkdir(
    finalCacheDirectory(),
    {
      recursive:
        true,
    },
  );

  const targetPath =
    finalCachePath(
      identity,
    );

  const temporaryPath =
    `${targetPath}.${process.pid}.${randomUUID()}.tmp`;

  const record:
    FinalDecisionCacheRecord = {
      version:
        1,

      protocolVersion:
        "final-decision-v1",

      inputHash:
        identity.inputHash,

      councilId:
        identity.councilId,

      decisionCard,

      createdAt:
        new Date().toISOString(),
  };

  await writeFile(
    temporaryPath,
    `${JSON.stringify(
      record,
      null,
      2,
    )}\n`,
    "utf8",
  );

  await rename(
    temporaryPath,
    targetPath,
  );
}

async function claimFinalDecision(
  identity:
    FinalDecisionIdentity,
): Promise<boolean> {
  await mkdir(
    finalClaimDirectory(),
    {
      recursive:
        true,
    },
  );

  const claimPath =
    finalClaimPath(
      identity,
    );

  try {
    await mkdir(
      claimPath,
    );

    return true;
  } catch (error) {
    if (
      !isFileSystemError(
        error,
        "EEXIST",
      )
    ) {
      throw error;
    }

    try {
      const details =
        await stat(
          claimPath,
        );

      const stale =
        Date.now() -
          details.mtimeMs >
        15 * 60 * 1000;

      if (stale) {
        await rm(
          claimPath,
          {
            recursive:
              true,

            force:
              true,
          },
        );

        await mkdir(
          claimPath,
        );

        return true;
      }
    } catch (
      staleCheckError
    ) {
      if (
        !isFileSystemError(
          staleCheckError,
          "ENOENT",
        )
      ) {
        throw staleCheckError;
      }

      try {
        await mkdir(
          claimPath,
        );

        return true;
      } catch (
        retryError
      ) {
        if (
          isFileSystemError(
            retryError,
            "EEXIST",
          )
        ) {
          return false;
        }

        throw retryError;
      }
    }

    return false;
  }
}

async function releaseFinalDecisionClaim(
  identity:
    FinalDecisionIdentity,
): Promise<void> {
  await rm(
    finalClaimPath(
      identity,
    ),
    {
      recursive:
        true,

      force:
        true,
    },
  );
}

async function waitForCachedDecision(
  identity:
    FinalDecisionIdentity,
): Promise<
  FinalDecisionCacheRecord | null
> {
  for (
    let attempt = 0;
    attempt < 220;
    attempt += 1
  ) {
    const cached =
      await readCachedDecision(
        identity,
      );

    if (cached) {
      return cached;
    }

    await new Promise<void>(
      (resolve) => {
        setTimeout(
          resolve,
          1000,
        );
      },
    );
  }

  return null;
}

function providerCostFromDecision(
  decisionCard:
    FinalDecisionCard,
): number {
  const value =
    (
      decisionCard as unknown as {
        execution?: {
          providerCostUsd?:
            unknown;
        };
      }
    ).execution
      ?.providerCostUsd;

  return (
    typeof value ===
      "number" &&
    Number.isFinite(
      value,
    )
  )
    ? value
    : 0;
}

// abuse-guard outside (rate/concurrency refusal needs no key, ceiling covers the whole call),
// visitor key context inside (byok).
export const POST = withAbuseGuard(withVisitorKey(async function POST(
  request: Request,
) {
  try {
    const body =
      (await request.json()) as
        FinalizeRequest;

    if (
      !body.roundOne ||
      body.roundOne.roles.length !==
        5
    ) {
      return NextResponse.json(
        {
          error:
            "Completed Round 1 is required.",

          errorCode:
            "internal_error",
        },
        {
          status:
            400,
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
          status:
            400,
        },
      );
    }

    if (
      !body.roundTwo ||
      body.roundTwo.roles.length !==
        5
    ) {
      return NextResponse.json(
        {
          error:
            "Completed Round 2 is required.",

          errorCode:
            "internal_error",
        },
        {
          status:
            400,
        },
      );
    }

    const identity =
      createFinalDecisionIdentity(
        body.roundOne,
        body.comparison,
        body.roundTwo,
      );

    const cached =
      await readCachedDecision(
        identity,
      );

    if (cached) {
      return NextResponse.json({
        status:
          "decision_completed",

        councilId:
          identity.councilId,

        duplicateHit:
          true,

        incrementalCostUsd:
          0,

        decisionCard:
          cached.decisionCard,
      });
    }

    const ownsClaim =
      await claimFinalDecision(
        identity,
      );

    if (!ownsClaim) {
      const completed =
        await waitForCachedDecision(
          identity,
        );

      if (completed) {
        return NextResponse.json({
          status:
            "decision_completed",

          councilId:
            identity.councilId,

          duplicateHit:
            true,

          incrementalCostUsd:
            0,

          decisionCard:
            completed.decisionCard,
        });
      }

      return NextResponse.json(
        {
          status:
            "decision_running",

          councilId:
            identity.councilId,

          duplicateHit:
            true,

          incrementalCostUsd:
            0,

          error:
            "An identical final synthesis is already running.",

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

    try {
      const cachedAfterClaim =
        await readCachedDecision(
          identity,
        );

      if (cachedAfterClaim) {
        return NextResponse.json({
          status:
            "decision_completed",

          councilId:
            identity.councilId,

          duplicateHit:
            true,

          incrementalCostUsd:
            0,

          decisionCard:
            cachedAfterClaim
              .decisionCard,
        });
      }

      const decisionCard =
        await synthesizeFinalDecision(
          body.roundOne,
          body.comparison,
          body.roundTwo,
        );

      await writeCachedDecision(
        identity,
        decisionCard,
      );

      return NextResponse.json({
        status:
          "decision_completed",

        councilId:
          identity.councilId,

        duplicateHit:
          false,

        incrementalCostUsd:
          providerCostFromDecision(
            decisionCard,
          ),

        decisionCard,
      });
    } finally {
      await releaseFinalDecisionClaim(
        identity,
      );
    }
  } catch (error) {
    console.error(
      "Final synthesis error:",
      error,
    );

    return NextResponse.json(
      {
        error:
          "Final Decision Card could not be completed.",

        ...errorCodeFields(error),

        details:
          process.env.NODE_ENV ===
            "development" &&
          error instanceof Error
            ? error.message
            : undefined,
      },
      {
        status:
          500,
      },
    );
  }
}));
