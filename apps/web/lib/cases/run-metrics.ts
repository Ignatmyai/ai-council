// Time and cost of one Council run, step by step (cost-speed).
//
// Pure module: no node:* imports, so the History page (client component) can use the
// formatters too. Only `import type` from the engine (erased at build time).
//
// Where the numbers come from (nothing new is measured here, everything is already saved):
// - brief:      the brief cache entry (.data/brief-cache/<key>.json) -> telemetry.durationMs /
//               telemetry.providerCostUsd (sum of usage.cost of the 5 brief calls);
// - roundOne:   RoundOneResult.durationMs, startedAt, completedAt, roles[].telemetry.costUsd;
// - comparison: SemanticComparison.telemetry.latencyMs / costUsd;
// - roundTwo:   RoundTwoResult.durationMs, startedAt, completedAt, roles[].telemetry.costUsd;
// - final:      FinalDecisionCard.telemetry.latencyMs / costUsd.
//
// Cost source: every cost in the engine is OpenRouter's `usage.cost`. The brief and the chair
// store `usage.cost || 0`, the other steps store null when it is missing, so a call counts as
// "reported by OpenRouter" only when its cost is a number > 0. There is NO model price table in
// the code (budget-guard.ts uses a flat $0.03 reservation per call on purpose), so the
// "estimate from a price table" source cannot occur; missing costs are shown as "нет данных".

import type { RoundOneResult } from "@/lib/council/types";
import type { SemanticComparison } from "@/lib/council/semantic-comparator";
import type { RoundTwoResult } from "@/lib/council/round-two";
import type { FinalDecisionCard } from "@/lib/council/final-synthesizer";

export type RunStepId =
  | "brief"
  | "roundOne"
  | "comparison"
  | "roundTwo"
  | "final";

export const RUN_STEP_ORDER: readonly RunStepId[] = [
  "brief",
  "roundOne",
  "comparison",
  "roundTwo",
  "final",
];

export const RUN_STEP_LABELS: Record<RunStepId, string> = {
  brief: "бриф",
  roundOne: "раунд 1",
  comparison: "сравнение",
  roundTwo: "раунд 2",
  final: "итог",
};

// "openrouter": every call of the step reported usage.cost;
// "openrouter_partial": only some calls did (the sum is a lower bound);
// "none": no call reported a cost.
export type RunCostSource =
  | "openrouter"
  | "openrouter_partial"
  | "none";

export type RunStepMetrics = {
  durationMs: number | null;
  startedAt: string | null;
  completedAt: string | null;
  costUsd: number | null;
  costSource: RunCostSource;
  calls: number;
  callsWithCost: number;
  // speed-visible: the step ran no model at all (Round 2 skipped for free when the experts
  // already agree, see skippedRoundTwo in lib/council/round-two.ts). Absent in older records.
  skipped?: boolean;
};

export type RunMetrics = {
  version: 1;
  steps: Record<RunStepId, RunStepMetrics>;
  // Sum of the step durations (model work only; the time a person spends reading the brief
  // between steps is not included).
  totalDurationMs: number | null;
  totalCostUsd: number | null;
  costSource: RunCostSource;
  calls: number;
  callsWithCost: number;
  recordedAt: string;
};

// What the brief cache keeps (subset of BriefBuilderResult).
export type BriefTelemetryInput = {
  telemetry?: {
    durationMs?: unknown;
    providerCostUsd?: unknown;
  };
  preparedBy?: unknown;
} | null;

export type BuildRunMetricsInput = {
  brief: BriefTelemetryInput;
  roundOne: RoundOneResult;
  comparison: SemanticComparison;
  roundTwo: RoundTwoResult;
  decisionCard: FinalDecisionCard;
  now?: Date;
};

function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0
    ? value
    : null;
}

function isoOrNull(value: unknown): string | null {
  return typeof value === "string" &&
    !Number.isNaN(Date.parse(value))
    ? value
    : null;
}

function sourceFor(
  calls: number,
  callsWithCost: number,
): RunCostSource {
  if (calls === 0 || callsWithCost === 0) {
    return "none";
  }

  return callsWithCost >= calls
    ? "openrouter"
    : "openrouter_partial";
}

function stepFromCosts(
  durationMs: unknown,
  startedAt: unknown,
  completedAt: unknown,
  costs: unknown[],
): RunStepMetrics {
  const reported = costs
    .map(finiteOrNull)
    .filter(
      (value): value is number =>
        value !== null && value > 0,
    );

  return {
    durationMs: finiteOrNull(durationMs),
    startedAt: isoOrNull(startedAt),
    completedAt: isoOrNull(completedAt),
    costUsd:
      reported.length > 0
        ? reported.reduce((sum, value) => sum + value, 0)
        : null,
    costSource: sourceFor(costs.length, reported.length),
    calls: costs.length,
    callsWithCost: reported.length,
  };
}

function roleCosts(
  roles: unknown,
): unknown[] {
  if (!Array.isArray(roles)) {
    return [];
  }

  return roles.map(
    (role) =>
      (role as { telemetry?: { costUsd?: unknown } } | null)
        ?.telemetry?.costUsd,
  );
}

function emptyStep(): RunStepMetrics {
  return {
    durationMs: null,
    startedAt: null,
    completedAt: null,
    costUsd: null,
    costSource: "none",
    calls: 0,
    callsWithCost: 0,
  };
}

export function buildRunMetrics(
  input: BuildRunMetricsInput,
): RunMetrics {
  const briefCalls = Array.isArray(input.brief?.preparedBy)
    ? input.brief.preparedBy.length
    : 0;

  const briefCost = finiteOrNull(
    input.brief?.telemetry?.providerCostUsd,
  );

  // The brief keeps only the sum of its calls, so it is all-or-nothing.
  const brief: RunStepMetrics = input.brief
    ? {
        ...emptyStep(),
        durationMs: finiteOrNull(input.brief.telemetry?.durationMs),
        costUsd: briefCost !== null && briefCost > 0 ? briefCost : null,
        costSource:
          briefCost !== null && briefCost > 0 ? "openrouter" : "none",
        calls: briefCalls,
        callsWithCost:
          briefCost !== null && briefCost > 0 ? briefCalls : 0,
      }
    : emptyStep();

  const steps: Record<RunStepId, RunStepMetrics> = {
    brief,

    roundOne: stepFromCosts(
      input.roundOne?.durationMs,
      input.roundOne?.startedAt,
      input.roundOne?.completedAt,
      roleCosts(input.roundOne?.roles),
    ),

    comparison: stepFromCosts(
      input.comparison?.telemetry?.latencyMs,
      null,
      null,
      input.comparison?.telemetry
        ? [input.comparison.telemetry.costUsd]
        : [],
    ),

    roundTwo: {
      ...stepFromCosts(
        input.roundTwo?.durationMs,
        input.roundTwo?.startedAt,
        input.roundTwo?.completedAt,
        roleCosts(input.roundTwo?.roles),
      ),
      ...(input.roundTwo?.skipped === true
        ? { skipped: true }
        : {}),
    },

    final: stepFromCosts(
      input.decisionCard?.telemetry?.latencyMs,
      null,
      null,
      input.decisionCard?.telemetry
        ? [input.decisionCard.telemetry.costUsd]
        : [],
    ),
  };

  const all = RUN_STEP_ORDER.map((id) => steps[id]);

  const durations = all
    .map((step) => step.durationMs)
    .filter((value): value is number => value !== null);

  const costs = all
    .map((step) => step.costUsd)
    .filter((value): value is number => value !== null);

  const calls = all.reduce((sum, step) => sum + step.calls, 0);

  const callsWithCost = all.reduce(
    (sum, step) => sum + step.callsWithCost,
    0,
  );

  return {
    version: 1,
    steps,
    totalDurationMs:
      durations.length === all.length
        ? durations.reduce((sum, value) => sum + value, 0)
        : null,
    totalCostUsd:
      costs.length > 0
        ? costs.reduce((sum, value) => sum + value, 0)
        : null,
    costSource: sourceFor(calls, callsWithCost),
    calls,
    callsWithCost,
    recordedAt: (input.now ?? new Date()).toISOString(),
  };
}

// ---------- display (History page, bench) ----------

export const NO_DATA = "—";

export function formatDurationMs(
  value: number | null | undefined,
): string {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0
  ) {
    return NO_DATA;
  }

  if (value < 1000) {
    return `${Math.round(value)} мс`;
  }

  const seconds = value / 1000;

  if (seconds < 60) {
    return `${seconds.toFixed(1).replace(".", ",")} с`;
  }

  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds - minutes * 60);

  return `${minutes} мин ${String(rest).padStart(2, "0")} с`;
}

export function formatCostUsd(
  value: number | null | undefined,
): string {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0
  ) {
    return NO_DATA;
  }

  return `$${value.toFixed(value < 1 ? 4 : 2)}`;
}

export function costSourceLabel(
  source: RunCostSource | null | undefined,
): string {
  if (source === "openrouter") {
    return "OpenRouter";
  }

  if (source === "openrouter_partial") {
    return "OpenRouter, не по всем вызовам";
  }

  return "нет данных";
}

export type RunMetricsView = {
  totalDuration: string;
  totalCost: string;
  costSource: string;
  steps: Array<{
    id: RunStepId;
    label: string;
    duration: string;
    skipped: boolean;
  }>;
};

// speed-visible: shown instead of a duration for a step that ran no model.
export const STEP_SKIPPED = "пропущен";

// A skipped step: explicit flag (records since speed-visible), or a Round 2 that took 0 ms
// (records saved by cost-speed before the flag: only the free skipped Round 2 has exactly
// 0 ms, a real Round 2 makes five model calls).
export function isStepSkipped(
  id: RunStepId,
  step: RunStepMetrics | null | undefined,
): boolean {
  if (!step || typeof step !== "object") {
    return false;
  }

  if (step.skipped === true) {
    return true;
  }

  return id === "roundTwo" && step.durationMs === 0;
}

// Live elapsed time on the waiting screen: "0:07", "1:42", "1:02:05".
export function formatElapsed(
  milliseconds: number | null | undefined,
): string {
  if (
    typeof milliseconds !== "number" ||
    !Number.isFinite(milliseconds) ||
    milliseconds < 0
  ) {
    return "0:00";
  }

  const total = Math.floor(milliseconds / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");

  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`
    : `${minutes}:${seconds}`;
}

// Old records (saved before cost-speed) have no `metrics`: everything is "—".
export function describeRunMetrics(
  metrics: RunMetrics | null | undefined,
): RunMetricsView {
  const valid =
    metrics &&
    typeof metrics === "object" &&
    metrics.version === 1 &&
    metrics.steps &&
    typeof metrics.steps === "object"
      ? metrics
      : null;

  return {
    totalDuration: formatDurationMs(valid?.totalDurationMs),
    totalCost: formatCostUsd(valid?.totalCostUsd),
    costSource: valid
      ? costSourceLabel(valid.costSource)
      : NO_DATA,
    steps: RUN_STEP_ORDER.map((id) => {
      const skipped = isStepSkipped(id, valid?.steps[id]);

      return {
        id,
        label: RUN_STEP_LABELS[id],
        duration: skipped
          ? STEP_SKIPPED
          : formatDurationMs(valid?.steps[id]?.durationMs),
        skipped,
      };
    }),
  };
}

// speed-visible: the same view for the decision screen, built in the browser from the
// results the page already holds (brief, Round 1, comparison, Round 2, Decision Card), so the
// numbers match what History saves. Any missing part gives "—" for its step, never a crash.
export function describeLiveRunMetrics(parts: {
  brief?: unknown;
  roundOne?: unknown;
  comparison?: unknown;
  roundTwo?: unknown;
  decisionCard?: unknown;
}): RunMetricsView {
  try {
    return describeRunMetrics(
      buildRunMetrics({
        brief: (parts.brief ?? null) as BriefTelemetryInput,
        roundOne: parts.roundOne as RoundOneResult,
        comparison: parts.comparison as SemanticComparison,
        roundTwo: parts.roundTwo as RoundTwoResult,
        decisionCard: parts.decisionCard as FinalDecisionCard,
      }),
    );
  } catch {
    return describeRunMetrics(null);
  }
}
