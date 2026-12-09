import { randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  writeFile,
} from "node:fs/promises";
import path from "node:path";

import type { RunMetrics } from "./run-metrics";
import { withCasesDatabaseLock } from "./cases-db-lock";
import { atomicRename } from "@/lib/atomic-rename";
import { dataRoot } from "@/lib/byok/visitor-context";

export const CASE_STATUSES = [
  "draft",
  "needs_information",
  "ready_for_council",
  "running",
  "incomplete",
  "needs_human_review",
  "decision_ready",
  "accepted",
  "superseded",
  "archived",
] as const;

export type CaseStatus =
  (typeof CASE_STATUSES)[number];

export type BriefVersion = {
  id: string;
  version: number;
  sourceText: string;
  preparedBrief: string | null;
  domains: string[];
  riskLevel:
    | "unknown"
    | "low"
    | "medium"
    | "high"
    | "critical";
  createdAt: string;
};

export type CouncilRunSummary = {
  id: string;
  briefVersionId: string;
  status:
    | "queued"
    | "running"
    | "incomplete"
    | "decision_ready"
    | "failed";
  coreModelsCompleted: number;
  coreModelsRequired: number;
  additionalModels: string[];
  providerCostUsd: number;
  totalTokens: number;
  decisionSummary: string | null;
  confidence: number | null;
  createdAt: string;
  updatedAt: string;
  // Added by cost-speed: time per step and total cost. Missing in runs saved earlier.
  metrics?: RunMetrics;
  // Added by history-title: the chair's explicit human review flag and its reason.
  // Missing in runs saved earlier (their review status was set automatically).
  humanReviewRequired?: boolean;
  humanReviewReason?: string;
};

export type CouncilCase = {
  id: string;
  title: string;
  summary: string;
  starred: boolean;
  status: CaseStatus;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  briefVersions: BriefVersion[];
  runs: CouncilRunSummary[];
};

type CaseDatabase = {
  version: 1;
  cases: CouncilCase[];
};

export type CreateCaseInput = {
  sourceText: string;
  title?: string;
  summary?: string;
  tags?: string[];

  preparedBrief?: string;
  domains?: string[];

  riskLevel?:
    BriefVersion["riskLevel"];

  status?: CaseStatus;
};

export type ListCasesInput = {
  query?: string;
  starred?: boolean;
  status?: CaseStatus;
};

const dataDirectory = (): string => path.join(
  dataRoot(),
);

const databasePath = (): string => path.join(
  dataDirectory(),
  "cases.json",
);

function emptyDatabase(): CaseDatabase {
  return {
    version: 1,
    cases: [],
  };
}

async function readDatabase(): Promise<CaseDatabase> {
  try {
    const raw = await readFile(
      databasePath(),
      "utf8",
    );

    const parsed =
      JSON.parse(raw) as CaseDatabase;

    if (
      parsed.version !== 1 ||
      !Array.isArray(parsed.cases)
    ) {
      throw new Error(
        "Unsupported Case History database format.",
      );
    }

    return parsed;
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      return emptyDatabase();
    }

    throw error;
  }
}

async function writeDatabase(
  database: CaseDatabase,
): Promise<void> {
  await mkdir(dataDirectory(), {
    recursive: true,
  });

  const temporaryPath =
    `${databasePath()}.${process.pid}.${randomUUID()}.tmp`;

  await writeFile(
    temporaryPath,
    `${JSON.stringify(database, null, 2)}\n`,
    "utf8",
  );

  await atomicRename(
    temporaryPath,
    databasePath(),
  );
}

function cleanText(value: string): string {
  return value
    .replace(/\s+/g, " ")
    .trim();
}

function createTitle(
  sourceText: string,
): string {
  const normalized = cleanText(sourceText);

  if (normalized.length <= 72) {
    return normalized;
  }

  return `${normalized.slice(0, 69)}…`;
}

function createSummary(
  sourceText: string,
): string {
  const normalized = cleanText(sourceText);

  if (normalized.length <= 180) {
    return normalized;
  }

  return `${normalized.slice(0, 177)}…`;
}

function cleanTags(
  tags: string[] | undefined,
): string[] {
  if (!tags) {
    return [];
  }

  return Array.from(
    new Set(
      tags
        .map(cleanText)
        .filter(Boolean)
        .slice(0, 12),
    ),
  );
}

export function isCaseStatus(
  value: string,
): value is CaseStatus {
  return CASE_STATUSES.includes(
    value as CaseStatus,
  );
}

export async function createCase(
  input: CreateCaseInput,
): Promise<CouncilCase> {
  const sourceText =
    input.sourceText.trim();

  if (sourceText.length < 10) {
    throw new Error(
      "Case description must contain at least 10 characters.",
    );
  }

  if (sourceText.length > 30_000) {
    throw new Error(
      "Case description is too large.",
    );
  }

  const preparedBrief =
    input.preparedBrief?.trim() ||
    null;

  if (
    preparedBrief &&
    preparedBrief.length > 120_000
  ) {
    throw new Error(
      "Prepared Brief is too large.",
    );
  }

  const now = new Date().toISOString();
  const caseId = randomUUID();

  const councilCase: CouncilCase = {
    id: caseId,

    title:
      cleanText(input.title || "") ||
      createTitle(sourceText),

    summary:
      cleanText(input.summary || "") ||
      createSummary(sourceText),

    starred: false,
    status:
      input.status || "draft",
    tags: cleanTags(input.tags),
    createdAt: now,
    updatedAt: now,
    archivedAt: null,

    briefVersions: [
      {
        id: randomUUID(),
        version: 1,
        sourceText,
        preparedBrief,
        domains:
          cleanTags(input.domains),

        riskLevel:
          input.riskLevel ||
          "unknown",
        createdAt: now,
      },
    ],

    runs: [],
  };

  // Read-modify-write under the shared cases.json lock (fix-engine).
  await withCasesDatabaseLock(async () => {
    const database =
      await readDatabase();

    database.cases.unshift(
      councilCase,
    );

    await writeDatabase(database);
  });

  return councilCase;
}

export async function listCases(
  input: ListCasesInput = {},
): Promise<CouncilCase[]> {
  const database =
    await readDatabase();

  const query = input.query
    ?.trim()
    .toLowerCase();

  return database.cases
    .filter(
      (item) =>
        item.status !== "archived",
    )
    .filter(
      (item) =>
        input.starred === undefined ||
        item.starred === input.starred,
    )
    .filter(
      (item) =>
        input.status === undefined ||
        item.status === input.status,
    )
    .filter((item) => {
      if (!query) {
        return true;
      }

      const searchableText = [
        item.title,
        item.summary,
        ...item.tags,
        ...item.briefVersions.map(
          (brief) => brief.sourceText,
        ),
      ]
        .join(" ")
        .toLowerCase();

      return searchableText.includes(query);
    })
    .sort(
      (left, right) =>
        Date.parse(right.updatedAt) -
        Date.parse(left.updatedAt),
    );
}

export type UpdateCaseInput = {
  title?: string;
  summary?: string;
  starred?: boolean;
  status?: CaseStatus;
  tags?: string[];
};

export async function getCaseById(
  caseId: string,
): Promise<CouncilCase | null> {
  const database = await readDatabase();

  return (
    database.cases.find(
      (item) => item.id === caseId,
    ) || null
  );
}

export async function updateCase(
  caseId: string,
  input: UpdateCaseInput,
): Promise<CouncilCase | null> {
  // Read-modify-write under the shared cases.json lock (fix-engine).
  return withCasesDatabaseLock(() =>
    updateCaseUnlocked(caseId, input),
  );
}

async function updateCaseUnlocked(
  caseId: string,
  input: UpdateCaseInput,
): Promise<CouncilCase | null> {
  const database = await readDatabase();

  const caseIndex =
    database.cases.findIndex(
      (item) => item.id === caseId,
    );

  if (caseIndex === -1) {
    return null;
  }

  const currentCase =
    database.cases[caseIndex];

  const now = new Date().toISOString();

  let title = currentCase.title;

  if (input.title !== undefined) {
    const normalizedTitle =
      cleanText(input.title);

    if (!normalizedTitle) {
      throw new Error(
        "Case title cannot be empty.",
      );
    }

    title =
      normalizedTitle.length <= 160
        ? normalizedTitle
        : `${normalizedTitle.slice(0, 157)}…`;
  }

  let summary = currentCase.summary;

  if (input.summary !== undefined) {
    const normalizedSummary =
      cleanText(input.summary);

    if (!normalizedSummary) {
      throw new Error(
        "Case summary cannot be empty.",
      );
    }

    summary =
      normalizedSummary.length <= 500
        ? normalizedSummary
        : `${normalizedSummary.slice(0, 497)}…`;
  }

  const status =
    input.status ?? currentCase.status;

  const updatedCase: CouncilCase = {
    ...currentCase,

    title,
    summary,
    status,

    starred:
      input.starred ??
      currentCase.starred,

    tags:
      input.tags !== undefined
        ? cleanTags(input.tags)
        : currentCase.tags,

    updatedAt: now,

    archivedAt:
      status === "archived"
        ? currentCase.archivedAt || now
        : null,
  };

  database.cases[caseIndex] =
    updatedCase;

  await writeDatabase(database);

  return updatedCase;
}

export async function archiveCase(
  caseId: string,
): Promise<CouncilCase | null> {
  return updateCase(caseId, {
    status: "archived",
  });
}
