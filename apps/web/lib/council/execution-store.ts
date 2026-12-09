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

import { atomicRename } from "@/lib/atomic-rename";
import { readAbuseConfig } from "@/lib/abuse/config";

import { COUNCIL_ROLES } from "./registry";

import type {
  CouncilRoleId,
  CouncilType,
  RoleRoundOneResult,
} from "./types";
import { dataRoot } from "@/lib/byok/visitor-context";

export type CouncilExecutionStatus =
  | "created"
  | "running"
  | "incomplete"
  | "completed";

export type CouncilRoleExecutionStatus =
  | "pending"
  | "running"
  | "failed"
  | "completed";

export type CouncilExecutionErrorCategory =
  | "provider_unavailable"
  | "provider_timeout"
  | "incomplete_output"
  | "processing_error"
  | "unknown";

export type CouncilExecutionError = {
  category:
    CouncilExecutionErrorCategory;

  message: string;
  occurredAt: string;
};

export type CouncilRoleAttempt = {
  attempt: number;

  status:
    | "running"
    | "failed"
    | "completed";

  startedAt: string;
  completedAt: string | null;

  error:
    CouncilExecutionError | null;
};

export type CouncilRoleExecution = {
  roleId: CouncilRoleId;
  roleName: string;
  requestedModel: string;

  status:
    CouncilRoleExecutionStatus;

  attempts:
    CouncilRoleAttempt[];

  result:
    RoleRoundOneResult | null;

  lastError:
    CouncilExecutionError | null;
};

export type CouncilExecutionSnapshot = {
  version: 1;

  protocolVersion:
    "round-one-v1";

  councilId: string;
  stageId: string;
  stage: "round_one";

  inputHash: string;
  challenge: string;
  councilType: CouncilType;

  status:
    CouncilExecutionStatus;

  roles:
    CouncilRoleExecution[];

  createdAt: string;
  startedAt: string | null;
  updatedAt: string;
  completedAt: string | null;
};

export type CouncilExecutionProgress = {
  councilId: string;
  stageId: string;
  stage: "round_one";

  inputHash: string;
  councilType: CouncilType;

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

export type CreateCouncilExecutionInput = {
  councilId?: string;
  challenge: string;
  councilType: CouncilType;
};

const protocolVersion =
  "round-one-v1" as const;

const executionDirectory = (): string =>
  path.join(
    dataRoot(),
    "council-executions",
  );

let writeQueue:
  Promise<void> =
    Promise.resolve();

function isMissingFile(
  error: unknown,
): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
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

function normalizeChallenge(
  challenge: string,
): string {
  const normalized =
    challenge.trim();

  if (normalized.length < 10) {
    throw new Error(
      "Council challenge must contain at least 10 characters.",
    );
  }

  if (
    normalized.length >
    // abuse-guard: same limit as /api/council (question + brief + answers), was 30 000.
    readAbuseConfig().maxChallengeChars
  ) {
    throw new Error(
      "Council challenge is too large.",
    );
  }

  return normalized;
}

function executionPath(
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
    executionDirectory(),
    `${councilId}.json`,
  );
}

function createInputHash(
  challenge: string,
  councilType: CouncilType,
): string {
  const immutableInput = {
    protocolVersion,
    stage: "round_one",

    councilType,
    challenge,

    requiredRoles:
      COUNCIL_ROLES.map(
        (role) => ({
          roleId: role.id,
          requestedModel:
            role.model,
        }),
      ),
  };

  return createHash("sha256")
    .update(
      JSON.stringify(
        immutableInput,
      ),
    )
    .digest("hex");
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

async function readSnapshotUnsafe(
  councilId: string,
): Promise<
  CouncilExecutionSnapshot | null
> {
  try {
    const raw =
      await readFile(
        executionPath(
          councilId,
        ),
        "utf8",
      );

    const snapshot =
      JSON.parse(
        raw,
      ) as CouncilExecutionSnapshot;

    if (
      snapshot.version !== 1 ||
      snapshot.councilId !==
        councilId ||
      snapshot.stage !==
        "round_one" ||
      !Array.isArray(
        snapshot.roles,
      )
    ) {
      throw new Error(
        "Unsupported Council execution snapshot.",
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
    CouncilRoleExecution[],
): CouncilExecutionStatus {
  const completed =
    roles.filter(
      (role) =>
        role.status ===
        "completed",
    ).length;

  if (
    completed ===
    roles.length
  ) {
    return "completed";
  }

  const active =
    roles.some(
      (role) =>
        role.status ===
          "pending" ||
        role.status ===
          "running",
    );

  if (active) {
    return "running";
  }

  const failed =
    roles.some(
      (role) =>
        role.status ===
        "failed",
    );

  return failed
    ? "incomplete"
    : "created";
}

function updateLatestAttempt(
  role:
    CouncilRoleExecution,

  status:
    "failed" |
    "completed",

  completedAt: string,

  error:
    CouncilExecutionError | null,
): CouncilRoleAttempt[] {
  const attempts =
    [...role.attempts];

  const latest =
    attempts[
      attempts.length - 1
    ];

  if (
    latest &&
    latest.status === "running"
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

async function updateSnapshot(
  councilId: string,

  update: (
    current:
      CouncilExecutionSnapshot,
  ) => CouncilExecutionSnapshot,
): Promise<CouncilExecutionSnapshot> {
  return withWriteLock(
    async () => {
      const current =
        await readSnapshotUnsafe(
          councilId,
        );

      if (!current) {
        throw new Error(
          "Council execution snapshot not found.",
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
          current.inputHash ||
        updated.challenge !==
          current.challenge ||
        updated.councilType !==
          current.councilType
      ) {
        throw new Error(
          "Immutable Council execution fields cannot be changed.",
        );
      }

      await writeAtomically(
        executionPath(
          councilId,
        ),
        updated,
      );

      return updated;
    },
  );
}

function getRole(
  snapshot:
    CouncilExecutionSnapshot,

  roleId:
    CouncilRoleId,
): CouncilRoleExecution {
  const role =
    snapshot.roles.find(
      (item) =>
        item.roleId ===
        roleId,
    );

  if (!role) {
    throw new Error(
      `Council role ${roleId} is not part of this execution.`,
    );
  }

  return role;
}

export function classifyCouncilExecutionError(
  error: unknown,
): CouncilExecutionErrorCategory {
  const message =
    error instanceof Error
      ? error.message
          .toLowerCase()
      : String(error)
          .toLowerCase();

  const status =
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    typeof (
      error as {
        status?: unknown;
      }
    ).status === "number"
      ? (
          error as {
            status: number;
          }
        ).status
      : undefined;

  if (
    (
      error instanceof Error &&
      error.name ===
        "AbortError"
    ) ||
    message.includes(
      "timeout",
    ) ||
    message.includes(
      "timed out",
    )
  ) {
    return "provider_timeout";
  }

  if (
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    message.includes(
      "unavailable",
    ) ||
    message.includes(
      "rate limit",
    )
  ) {
    return "provider_unavailable";
  }

  if (
    message.includes(
      "no readable",
    ) ||
    message.includes(
      "empty response",
    ) ||
    message.includes(
      "not valid json",
    ) ||
    message.includes(
      "no valid",
    ) ||
    message.includes(
      "incomplete output",
    )
  ) {
    return "incomplete_output";
  }

  if (
    message.includes(
      "schema",
    ) ||
    message.includes(
      "parse",
    ) ||
    message.includes(
      "processing",
    ) ||
    message.includes(
      "must contain",
    )
  ) {
    return "processing_error";
  }

  return "unknown";
}

export async function createCouncilExecutionSnapshot(
  input:
    CreateCouncilExecutionInput,
): Promise<CouncilExecutionSnapshot> {
  const challenge =
    normalizeChallenge(
      input.challenge,
    );

  const councilId =
    input.councilId ||
    randomUUID();

  const now =
    new Date().toISOString();

  const snapshot:
    CouncilExecutionSnapshot = {
      version: 1,
      protocolVersion,

      councilId,
      stageId:
        randomUUID(),

      stage:
        "round_one",

      inputHash:
        createInputHash(
          challenge,
          input.councilType,
        ),

      challenge,
      councilType:
        input.councilType,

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

      createdAt: now,
      startedAt: null,
      updatedAt: now,
      completedAt: null,
    };

  return withWriteLock(
    async () => {
      const existing =
        await readSnapshotUnsafe(
          councilId,
        );

      if (existing) {
        if (
          existing.inputHash !==
          snapshot.inputHash
        ) {
          throw new Error(
            "Council execution identifier already belongs to another immutable input.",
          );
        }

        return existing;
      }

      await writeAtomically(
        executionPath(
          councilId,
        ),
        snapshot,
      );

      return snapshot;
    },
  );
}

export async function getCouncilExecutionSnapshot(
  councilId: string,
): Promise<
  CouncilExecutionSnapshot | null
> {
  return readSnapshotUnsafe(
    councilId,
  );
}

export async function markCouncilRoleRunning(
  councilId: string,
  roleId: CouncilRoleId,
): Promise<CouncilExecutionSnapshot> {
  return updateSnapshot(
    councilId,
    (current) => {
      const role =
        getRole(
          current,
          roleId,
        );

      if (
        role.status ===
        "completed"
      ) {
        throw new Error(
          `Council role ${roleId} is already completed.`,
        );
      }

      const now =
        new Date().toISOString();

      const updatedRoles =
        current.roles.map(
          (item) =>
            item.roleId ===
            roleId
              ? {
                  ...item,

                  status:
                    "running" as const,

                  attempts: [
                    ...item.attempts,
                    {
                      attempt:
                        item.attempts
                          .length +
                        1,

                      status:
                        "running" as const,

                      startedAt:
                        now,

                      completedAt:
                        null,

                      error:
                        null,
                    },
                  ],

                  lastError:
                    null,
                }
              : item,
        );

      return {
        ...current,

        status:
          "running",

        roles:
          updatedRoles,

        startedAt:
          current.startedAt ||
          now,

        updatedAt:
          now,

        completedAt:
          null,
      };
    },
  );
}

export async function saveCouncilRoleSuccess(
  councilId: string,
  result: RoleRoundOneResult,
): Promise<CouncilExecutionSnapshot> {
  return updateSnapshot(
    councilId,
    (current) => {
      const role =
        getRole(
          current,
          result.role.id,
        );

      if (
        role.requestedModel !==
        result.role.requestedModel
      ) {
        throw new Error(
          `Council role ${role.roleId} used a different immutable model request.`,
        );
      }

      const now =
        new Date().toISOString();

      const updatedRoles =
        current.roles.map(
          (item) =>
            item.roleId ===
            role.roleId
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
        deriveStatus(
          updatedRoles,
        );

      return {
        ...current,

        status,

        roles:
          updatedRoles,

        startedAt:
          current.startedAt ||
          now,

        updatedAt:
          now,

        completedAt:
          status ===
          "completed"
            ? now
            : null,
      };
    },
  );
}

export async function saveCouncilRoleFailure(
  councilId: string,
  roleId: CouncilRoleId,
  error: unknown,
): Promise<CouncilExecutionSnapshot> {
  return updateSnapshot(
    councilId,
    (current) => {
      getRole(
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

      const updatedRoles =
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

        status:
          deriveStatus(
            updatedRoles,
          ),

        roles:
          updatedRoles,

        startedAt:
          current.startedAt ||
          now,

        updatedAt:
          now,

        completedAt:
          null,
      };
    },
  );
}

export async function finalizeCouncilExecutionSnapshot(
  councilId: string,
): Promise<CouncilExecutionSnapshot> {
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

export function toCouncilExecutionProgress(
  snapshot:
    CouncilExecutionSnapshot,
): CouncilExecutionProgress {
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

    councilType:
      snapshot.councilType,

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
