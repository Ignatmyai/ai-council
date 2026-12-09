import {
  createHash,
  randomUUID,
} from "node:crypto";

import {
  mkdir,
  readFile,
  writeFile,
} from "node:fs/promises";

import path from "node:path";

import {
  classifyCouncilExecutionError,
  type CouncilExecutionError,
  type CouncilExecutionStatus,
  type CouncilRoleAttempt,
  type CouncilRoleExecutionStatus,
} from "./execution-store";

import { COUNCIL_ROLES } from "./registry";
import { fallbackModelFor } from "./model-capabilities";

import type {
  SemanticComparison,
} from "./semantic-comparator";

import type {
  RoundTwoRoleResult,
} from "./round-two";

import type {
  CouncilRoleId,
  RoundOneResult,
} from "./types";
import { atomicRename } from "@/lib/atomic-rename";
import { dataRoot } from "@/lib/byok/visitor-context";

export type RoundTwoRoleExecution = {
  roleId: CouncilRoleId;
  roleName: string;
  requestedModel: string;

  status:
    CouncilRoleExecutionStatus;

  attempts:
    CouncilRoleAttempt[];

  result:
    RoundTwoRoleResult | null;

  lastError:
    CouncilExecutionError | null;
};

export type RoundTwoExecutionSnapshot = {
  version: 1;
  protocolVersion: "round-two-v1";

  councilId: string;
  stageId: string;
  stage: "round_two";

  inputHash: string;

  roundOne:
    RoundOneResult;

  comparison:
    SemanticComparison;

  status:
    CouncilExecutionStatus;

  roles:
    RoundTwoRoleExecution[];

  createdAt: string;
  startedAt: string | null;
  updatedAt: string;
  completedAt: string | null;
};

export type RoundTwoExecutionProgress = {
  councilId: string;
  stageId: string;
  stage: "round_two";

  inputHash: string;

  status:
    CouncilExecutionStatus;

  rolesRequested: number;
  rolesCompleted: number;
  rolesFailed: number;
  rolesRunning: number;
  rolesPending: number;

  roles: Array<{
    roleId: CouncilRoleId;
    roleName: string;
    requestedModel: string;

    status:
      CouncilRoleExecutionStatus;

    attempts: number;

    lastError:
      CouncilExecutionError | null;
  }>;

  createdAt: string;
  startedAt: string | null;
  updatedAt: string;
  completedAt: string | null;
};

export type RoundTwoExecutionClaim = {
  snapshot:
    RoundTwoExecutionSnapshot;

  created:
    boolean;
};

type CreateRoundTwoSnapshotInput = {
  roundOne:
    RoundOneResult;

  comparison:
    SemanticComparison;
};

const dataDirectory = (): string =>
  path.join(
    dataRoot(),
    "council-executions",
  );

let writeQueue:
  Promise<void> =
    Promise.resolve();

function snapshotPath(
  councilId: string,
): string {
  if (
    !/^[a-zA-Z0-9-]{10,100}$/.test(
      councilId,
    )
  ) {
    throw new Error(
      "Invalid Council execution identifier.",
    );
  }

  return path.join(
    dataDirectory(),
    `${councilId}.round-two.json`,
  );
}

function isMissingFile(
  error: unknown,
): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (
      error as {
        code?: unknown;
      }
    ).code === "ENOENT"
  );
}

async function withWriteLock<T>(
  operation: () => Promise<T>,
): Promise<T> {
  const previousWrite =
    writeQueue;

  let release:
    | (() => void)
    | undefined;

  writeQueue =
    new Promise<void>(
      (resolve) => {
        release = resolve;
      },
    );

  await previousWrite;

  try {
    return await operation();
  } finally {
    release?.();
  }
}

async function writeAtomically(
  filePath: string,
  value: unknown,
): Promise<void> {
  await mkdir(
    path.dirname(filePath),
    {
      recursive: true,
    },
  );

  const temporaryPath =
    `${filePath}.${process.pid}.${randomUUID()}.tmp`;

  await writeFile(
    temporaryPath,
    `${JSON.stringify(
      value,
      null,
      2,
    )}\n`,
    "utf8",
  );

  await atomicRename(
    temporaryPath,
    filePath,
  );
}

function createInputHash(
  roundOne: RoundOneResult,
  comparison: SemanticComparison,
): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        protocolVersion:
          "round-two-v1",

        stage:
          "round_two",

        roundOne,
        comparison,

        roles:
          COUNCIL_ROLES.map(
            (role) => ({
              roleId:
                role.id,

              model:
                role.model,
            }),
          ),
      }),
    )
    .digest("hex");
}

async function readSnapshotUnsafe(
  councilId: string,
): Promise<
  RoundTwoExecutionSnapshot | null
> {
  try {
    const raw =
      await readFile(
        snapshotPath(
          councilId,
        ),
        "utf8",
      );

    const snapshot =
      JSON.parse(
        raw,
      ) as RoundTwoExecutionSnapshot;

    if (
      snapshot.version !== 1 ||
      snapshot.stage !==
        "round_two" ||
      snapshot.councilId !==
        councilId ||
      !Array.isArray(
        snapshot.roles,
      )
    ) {
      throw new Error(
        "Unsupported Round 2 execution snapshot.",
      );
    }

    return snapshot;
  } catch (error) {
    if (isMissingFile(error)) {
      return null;
    }

    throw error;
  }
}

function deriveStatus(
  roles:
    RoundTwoRoleExecution[],
): CouncilExecutionStatus {
  if (
    roles.every(
      (role) =>
        role.status ===
        "completed",
    )
  ) {
    return "completed";
  }

  if (
    roles.some(
      (role) =>
        role.status ===
          "pending" ||
        role.status ===
          "running",
    )
  ) {
    return "running";
  }

  return roles.some(
    (role) =>
      role.status ===
      "failed",
  )
    ? "incomplete"
    : "created";
}

function updateLatestAttempt(
  role:
    RoundTwoRoleExecution,

  status:
    "completed" |
    "failed",

  completedAt: string,

  error:
    CouncilExecutionError | null,
): CouncilRoleAttempt[] {
  const attempts =
    [...role.attempts];

  const latest =
    attempts.at(-1);

  if (
    latest?.status ===
    "running"
  ) {
    attempts[
      attempts.length - 1
    ] = {
      ...latest,
      status,
      completedAt,
      error,
    };

    return attempts;
  }

  attempts.push({
    attempt:
      attempts.length + 1,

    status,
    startedAt:
      completedAt,

    completedAt,
    error,
  });

  return attempts;
}

function findRole(
  snapshot:
    RoundTwoExecutionSnapshot,

  roleId:
    CouncilRoleId,
): RoundTwoRoleExecution {
  const role =
    snapshot.roles.find(
      (item) =>
        item.roleId ===
        roleId,
    );

  if (!role) {
    throw new Error(
      `Round 2 role ${roleId} is not registered in this execution.`,
    );
  }

  return role;
}

async function updateSnapshot(
  councilId: string,

  update: (
    snapshot:
      RoundTwoExecutionSnapshot,
  ) => RoundTwoExecutionSnapshot,
): Promise<RoundTwoExecutionSnapshot> {
  return withWriteLock(
    async () => {
      const current =
        await readSnapshotUnsafe(
          councilId,
        );

      if (!current) {
        throw new Error(
          "Round 2 execution snapshot not found.",
        );
      }

      const updated =
        update(current);

      if (
        updated.councilId !==
          current.councilId ||
        updated.stageId !==
          current.stageId ||
        updated.inputHash !==
          current.inputHash
      ) {
        throw new Error(
          "Immutable Round 2 execution fields cannot be changed.",
        );
      }

      await writeAtomically(
        snapshotPath(
          councilId,
        ),
        updated,
      );

      return updated;
    },
  );
}

export async function createRoundTwoExecutionSnapshot(
  input:
    CreateRoundTwoSnapshotInput,
): Promise<RoundTwoExecutionClaim> {
  if (
    input.roundOne.roles.length !==
    COUNCIL_ROLES.length
  ) {
    throw new Error(
      "Round 2 requires five completed Round 1 roles.",
    );
  }

  const councilId =
    input.roundOne.councilId;

  const inputHash =
    createInputHash(
      input.roundOne,
      input.comparison,
    );

  return withWriteLock(
    async () => {
      const existing =
        await readSnapshotUnsafe(
          councilId,
        );

      if (existing) {
        if (
          existing.inputHash !==
          inputHash
        ) {
          throw new Error(
            "Round 2 execution already belongs to another immutable input.",
          );
        }

        return {
          snapshot:
            existing,

          created:
            false,
        };
      }

      const now =
        new Date().toISOString();

      const snapshot:
        RoundTwoExecutionSnapshot = {
          version: 1,

          protocolVersion:
            "round-two-v1",

          councilId,

          stageId:
            randomUUID(),

          stage:
            "round_two",

          inputHash,

          roundOne:
            input.roundOne,

          comparison:
            input.comparison,

          status:
            "created",

          roles:
            COUNCIL_ROLES.map(
              (role) => ({
                roleId:
                  role.id,

                roleName:
                  role.name,

                requestedModel:
                  role.model,

                status:
                  "pending",

                attempts: [],
                result: null,
                lastError: null,
              }),
            ),

          createdAt:
            now,

          startedAt:
            null,

          updatedAt:
            now,

          completedAt:
            null,
        };

      await writeAtomically(
        snapshotPath(
          councilId,
        ),
        snapshot,
      );

      return {
        snapshot,
        created:
          true,
      };
    },
  );
}

export async function getRoundTwoExecutionSnapshot(
  councilId: string,
): Promise<
  RoundTwoExecutionSnapshot | null
> {
  return readSnapshotUnsafe(
    councilId,
  );
}

export async function markRoundTwoRoleRunning(
  councilId: string,
  roleId: CouncilRoleId,
): Promise<RoundTwoExecutionSnapshot> {
  return updateSnapshot(
    councilId,
    (current) => {
      const role =
        findRole(
          current,
          roleId,
        );

      if (
        role.status ===
        "completed"
      ) {
        throw new Error(
          `Round 2 role ${roleId} is already completed.`,
        );
      }

      const now =
        new Date().toISOString();

      return {
        ...current,

        status:
          "running",

        startedAt:
          current.startedAt ||
          now,

        updatedAt:
          now,

        completedAt:
          null,

        roles:
          current.roles.map(
            (item) =>
              item.roleId ===
              roleId
                ? {
                    ...item,

                    status:
                      "running",

                    lastError:
                      null,

                    attempts: [
                      ...item.attempts,
                      {
                        attempt:
                          item.attempts
                            .length +
                          1,

                        status:
                          "running",

                        startedAt:
                          now,

                        completedAt:
                          null,

                        error:
                          null,
                      },
                    ],
                  }
                : item,
          ),
      };
    },
  );
}

export async function saveRoundTwoRoleSuccess(
  councilId: string,
  result: RoundTwoRoleResult,
): Promise<RoundTwoExecutionSnapshot> {
  const roleSpec =
    COUNCIL_ROLES.find(
      (role) =>
        role.id ===
        result.role.id,
    );

  if (!roleSpec) {
    throw new Error(
      `Unknown Round 2 role ${result.role.id}.`,
    );
  }

  return updateSnapshot(
    councilId,
    (current) => {
      const role =
        findRole(
          current,
          roleSpec.id,
        );

      // A retry may run on the fallback model that model-capabilities
      // configures for this role's model (and only that one); before, the
      // paid fallback answer was rejected here (fix-engine, defect 2).
      if (
        role.requestedModel !==
          result.role.requestedModel &&
        fallbackModelFor(
          role.requestedModel,
        ) !==
          result.role.requestedModel
      ) {
        throw new Error(
          "Round 2 requested model does not match the immutable snapshot.",
        );
      }

      const now =
        new Date().toISOString();

      const roles =
        current.roles.map(
          (item) =>
            item.roleId ===
            roleSpec.id
              ? {
                  ...item,

                  status:
                    "completed" as const,

                  attempts:
                    updateLatestAttempt(
                      item,
                      "completed",
                      now,
                      null,
                    ),

                  result,
                  lastError:
                    null,
                }
              : item,
        );

      const status =
        deriveStatus(roles);

      return {
        ...current,
        roles,
        status,
        updatedAt: now,

        completedAt:
          status ===
          "completed"
            ? now
            : null,
      };
    },
  );
}

export async function saveRoundTwoRoleFailure(
  councilId: string,
  roleId: CouncilRoleId,
  error: unknown,
): Promise<RoundTwoExecutionSnapshot> {
  return updateSnapshot(
    councilId,
    (current) => {
      findRole(
        current,
        roleId,
      );

      const now =
        new Date().toISOString();

      const executionError:
        CouncilExecutionError = {
          category:
            classifyCouncilExecutionError(
              error,
            ),

          message:
            error instanceof Error
              ? error.message
              : String(error),

          occurredAt:
            now,
        };

      const roles =
        current.roles.map(
          (item) =>
            item.roleId ===
            roleId
              ? {
                  ...item,

                  status:
                    "failed" as const,

                  attempts:
                    updateLatestAttempt(
                      item,
                      "failed",
                      now,
                      executionError,
                    ),

                  lastError:
                    executionError,
                }
              : item,
        );

      return {
        ...current,
        roles,

        status:
          deriveStatus(roles),

        updatedAt:
          now,

        completedAt:
          null,
      };
    },
  );
}

export async function finalizeRoundTwoExecutionSnapshot(
  councilId: string,
): Promise<RoundTwoExecutionSnapshot> {
  return updateSnapshot(
    councilId,
    (current) => {
      const now =
        new Date().toISOString();

      const completed =
        current.roles.every(
          (role) =>
            role.status ===
            "completed",
        );

      return {
        ...current,

        status:
          completed
            ? "completed"
            : "incomplete",

        updatedAt:
          now,

        completedAt:
          now,
      };
    },
  );
}

export function toRoundTwoExecutionProgress(
  snapshot:
    RoundTwoExecutionSnapshot,
): RoundTwoExecutionProgress {
  const count = (
    status:
      CouncilRoleExecutionStatus,
  ) =>
    snapshot.roles.filter(
      (role) =>
        role.status ===
        status,
    ).length;

  return {
    councilId:
      snapshot.councilId,

    stageId:
      snapshot.stageId,

    stage:
      snapshot.stage,

    inputHash:
      snapshot.inputHash,

    status:
      snapshot.status,

    rolesRequested:
      snapshot.roles.length,

    rolesCompleted:
      count("completed"),

    rolesFailed:
      count("failed"),

    rolesRunning:
      count("running"),

    rolesPending:
      count("pending"),

    roles:
      snapshot.roles.map(
        (role) => ({
          roleId:
            role.roleId,

          roleName:
            role.roleName,

          requestedModel:
            role.requestedModel,

          status:
            role.status,

          attempts:
            role.attempts.length,

          lastError:
            role.lastError,
        }),
      ),

    createdAt:
      snapshot.createdAt,

    startedAt:
      snapshot.startedAt,

    updatedAt:
      snapshot.updatedAt,

    completedAt:
      snapshot.completedAt,
  };
}
