import { randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";

import type {
  CouncilCase,
  CouncilRunSummary,
} from "./case-store";

import type {
  RoundOneResult,
} from "@/lib/council/types";

import type {
  SemanticComparison,
} from "@/lib/council/semantic-comparator";

import type {
  RoundTwoResult,
} from "@/lib/council/round-two";

import type {
  FinalDecisionCard,
} from "@/lib/council/final-synthesizer";

import {
  readCachedBrief,
} from "@/lib/briefs/brief-builder";

import {
  buildRunMetrics,
  type RunMetrics,
} from "./run-metrics";
import { withCasesDatabaseLock } from "./cases-db-lock";
import { atomicRename } from "@/lib/atomic-rename";
import { dataRoot } from "@/lib/byok/visitor-context";

// The same in-process lock as case-store.ts: both rewrite .data/cases.json
// (fix-engine; before, each file had its own queue).
const withWriteLock = withCasesDatabaseLock;

type CaseDatabase = {
  version: 1;
  cases: CouncilCase[];
};

export type StoredCouncilRun = {
  id: string;
  caseId: string;
  briefVersionId: string;
  status: "decision_ready";
  createdAt: string;
  updatedAt: string;

  roundOne: RoundOneResult;
  comparison: SemanticComparison;
  roundTwo: RoundTwoResult;
  decisionCard: FinalDecisionCard;
};

export type SaveCouncilRunInput = {
  caseId: string;
  briefVersionId: string;
  roundOne: RoundOneResult;
  comparison: SemanticComparison;
  roundTwo: RoundTwoResult;
  decisionCard: FinalDecisionCard;
};

const dataDirectory = (): string => path.join(
  dataRoot(),
);

const casesDatabasePath = (): string => path.join(
  dataDirectory(),
  "cases.json",
);

const runsDirectory = (): string => path.join(
  dataDirectory(),
  "runs",
);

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

async function readCasesDatabase():
Promise<CaseDatabase> {
  try {
    const raw = await readFile(
      casesDatabasePath(),
      "utf8",
    );

    const database =
      JSON.parse(raw) as CaseDatabase;

    if (
      database.version !== 1 ||
      !Array.isArray(database.cases)
    ) {
      throw new Error(
        "Unsupported Case History database format.",
      );
    }

    return database;
  } catch (error) {
    if (isMissingFile(error)) {
      return {
        version: 1,
        cases: [],
      };
    }

    throw error;
  }
}

async function writeJsonAtomically(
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
    `${JSON.stringify(value, null, 2)}\n`,
    "utf8",
  );

  await atomicRename(
    temporaryPath,
    filePath,
  );
}

// Time per step and cost (cost-speed). Never blocks saving the run: on any problem the
// run is saved without `metrics` and History shows "—".
async function collectRunMetrics(
  sourceText: string,
  input: SaveCouncilRunInput,
): Promise<RunMetrics | undefined> {
  try {
    const brief =
      await readCachedBrief(
        sourceText,
      ).catch(() => null);

    return buildRunMetrics({
      brief,
      roundOne: input.roundOne,
      comparison: input.comparison,
      roundTwo: input.roundTwo,
      decisionCard: input.decisionCard,
    });
  } catch (error) {
    console.warn(
      "Run metrics could not be collected:",
      error,
    );

    return undefined;
  }
}

export async function saveCouncilRun(
  input: SaveCouncilRunInput,
): Promise<{
  run: StoredCouncilRun;
  summary: CouncilRunSummary;
  case: CouncilCase;
}> {
  return withWriteLock(async () => {
    const database =
      await readCasesDatabase();

    const caseIndex =
      database.cases.findIndex(
        (item) =>
          item.id === input.caseId,
      );

    if (caseIndex === -1) {
      throw new Error(
        "Case not found.",
      );
    }

    const currentCase =
      database.cases[caseIndex];

    const selectedBrief =
      currentCase.briefVersions.find(
        (brief) =>
          brief.id ===
          input.briefVersionId,
      );

    if (!selectedBrief) {
      throw new Error(
        "Brief version not found.",
      );
    }

    const expectedInput = (
      selectedBrief.preparedBrief ||
      selectedBrief.sourceText
    )
      .replace(/\s+/g, " ")
      .trim();

    const actualInput =
      input.roundOne.challenge
        .replace(/\s+/g, " ")
        .trim();

    if (expectedInput !== actualInput) {
      throw new Error(
        "Council input does not match the selected Brief version.",
      );
    }

    if (
      input.roundOne.roles.length !== 5 ||
      input.roundTwo.roles.length !== 5
    ) {
      throw new Error(
        "Only completed 5/5 Council runs can be saved as decision ready.",
      );
    }

    const now =
      new Date().toISOString();

    const runId =
      randomUUID();

    const metrics =
      await collectRunMetrics(
        selectedBrief.sourceText,
        input,
      );

    const summary: CouncilRunSummary = {
      id: runId,

      briefVersionId:
        input.briefVersionId,

      status:
        "decision_ready",

      coreModelsCompleted:
        input.roundOne.roles.length,

      coreModelsRequired: 5,

      additionalModels: [],

      providerCostUsd:
        input.decisionCard.execution
          .providerCostUsd,

      totalTokens:
        input.decisionCard.execution
          .totalTokens,

      decisionSummary:
        input.decisionCard
          .recommendation.summary,

      confidence:
        input.decisionCard
          .confidence.value,

      humanReviewRequired:
        input.decisionCard
          .humanReview.required ===
        true,

      humanReviewReason:
        input.decisionCard
          .humanReview.reason || "",

      createdAt: now,
      updatedAt: now,

      ...(metrics ? { metrics } : {}),
    };

    const storedRun: StoredCouncilRun = {
      id: runId,
      caseId: input.caseId,

      briefVersionId:
        input.briefVersionId,

      status:
        "decision_ready",

      createdAt: now,
      updatedAt: now,

      roundOne:
        input.roundOne,

      comparison:
        input.comparison,

      roundTwo:
        input.roundTwo,

      decisionCard:
        input.decisionCard,
    };

    const updatedCase: CouncilCase = {
      ...currentCase,

      status:
        input.decisionCard
          .humanReview.required
          ? "needs_human_review"
          : "decision_ready",

      updatedAt: now,

      runs: [
        summary,
        ...currentCase.runs.filter(
          (run) =>
            run.id !== runId,
        ),
      ],
    };

    database.cases[caseIndex] =
      updatedCase;

    const runPath = path.join(
      runsDirectory(),
      `${runId}.json`,
    );

    try {
      await writeJsonAtomically(
        runPath,
        storedRun,
      );

      await writeJsonAtomically(
        casesDatabasePath(),
        database,
      );
    } catch (error) {
      await unlink(runPath).catch(
        () => undefined,
      );

      throw error;
    }

    return {
      run: storedRun,
      summary,
      case: updatedCase,
    };
  });
}

export async function getCouncilRun(
  runId: string,
): Promise<StoredCouncilRun | null> {
  try {
    const raw = await readFile(
      path.join(
        runsDirectory(),
        `${runId}.json`,
      ),
      "utf8",
    );

    return JSON.parse(
      raw,
    ) as StoredCouncilRun;
  } catch (error) {
    if (isMissingFile(error)) {
      return null;
    }

    throw error;
  }
}