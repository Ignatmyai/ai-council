import {
  createHash,
} from "node:crypto";

import {
  mkdir,
  rm,
} from "node:fs/promises";

import path from "node:path";

import { readAbuseConfig } from "@/lib/abuse/config";

import {
  COUNCIL_ROLES,
} from "./registry";

import type {
  CouncilType,
} from "./types";
import { dataRoot } from "@/lib/byok/visitor-context";

export type CouncilDuplicateIdentity = {
  inputHash: string;
  councilId: string;
};

const protocolVersion =
  "round-one-v1";

const claimDirectory = (): string =>
  path.join(
    dataRoot(),
    "council-claims",
  );

function normalizeChallenge(
  challenge: string,
): string {
  const normalized =
    challenge.trim();

  if (
    normalized.length < 10 ||
    // abuse-guard: same limit as /api/council (question + brief + answers), was 30 000.
    normalized.length > readAbuseConfig().maxChallengeChars
  ) {
    throw new Error(
      "Invalid Council challenge.",
    );
  }

  return normalized;
}

function isAlreadyExists(
  error: unknown,
): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "EEXIST"
  );
}

export function createCouncilDuplicateIdentity(
  challenge: string,
  councilType: CouncilType,
): CouncilDuplicateIdentity {
  const normalizedChallenge =
    normalizeChallenge(
      challenge,
    );

  const immutableInput = {
    protocolVersion,
    stage: "round_one",
    councilType,

    challenge:
      normalizedChallenge,

    requiredRoles:
      COUNCIL_ROLES.map(
        (role) => ({
          roleId:
            role.id,

          requestedModel:
            role.model,
        }),
      ),
  };

  const inputHash =
    createHash("sha256")
      .update(
        JSON.stringify(
          immutableInput,
        ),
      )
      .digest("hex");

  return {
    inputHash,

    councilId:
      `council-${inputHash.slice(0, 32)}`,
  };
}

export async function claimCouncilDuplicate(
  identity:
    CouncilDuplicateIdentity,
): Promise<boolean> {
  await mkdir(
    claimDirectory(),
    {
      recursive: true,
    },
  );

  const claimPath =
    path.join(
      claimDirectory(),
      identity.inputHash,
    );

  try {
    await mkdir(
      claimPath,
    );

    return true;
  } catch (error) {
    if (isAlreadyExists(error)) {
      return false;
    }

    throw error;
  }
}

export async function releaseCouncilDuplicateClaim(
  identity:
    CouncilDuplicateIdentity,
): Promise<void> {
  await rm(
    path.join(
      claimDirectory(),
      identity.inputHash,
    ),
    {
      recursive: true,
      force: true,
    },
  );
}

