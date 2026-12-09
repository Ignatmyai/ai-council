// Estimate of time and cost of one council BEFORE it is started (cost-fast).
//
// Shown above the "Получить решение →" button on the brief step. At that point the brief is
// already prepared and paid, so the estimate covers only what the button starts:
// Round 1 + comparison + Round 2 + chair.
//
// Source:
// - "history": average of the most recent completed runs that have `metrics`
//   (lib/cases/run-metrics.ts, saved since cost-speed);
// - "default": no such runs yet -> DEFAULT_COUNCIL_ESTIMATE (see the comment there).
//
// Pure module: no node:* imports, the client component formats with it as well.

import type { CouncilCase } from "./case-store";
import type { RunMetrics, RunStepId } from "./run-metrics";

export type CouncilEstimateSource = "history" | "default";

export type CouncilEstimate = {
  source: CouncilEstimateSource;
  // Number of past runs the average is based on (0 for "default").
  runs: number;
  durationMs: number;
  costUsd: number;
};

// Steps started by the button (the brief is done before it).
export const ESTIMATE_STEPS: readonly RunStepId[] = [
  "roundOne",
  "comparison",
  "roundTwo",
  "final",
];

// Fixed estimate when there is no history (real OpenRouter numbers were never measured:
// no key, no paid calls).
// - Cost: 12 model calls (Round 1 5 + comparison 1 + Round 2 5 + chair 1) x $0.03 =
//   $0.36. $0.03 is the per-call reservation of lib/council/budget-guard.ts
//   (BUDGET_CALL_ESTIMATE_USD), "chosen from observed worst-case per-call costs in this project".
// - Time: 4 sequential steps (docs/COST-SPEED.md: the steps run strictly one after another, inside a
//   step the calls are parallel) x about 1 minute for a flagship reasoning model to answer = 4 min.
//   This is an assumption, not a measurement; the owner can replace it after `bench.mjs --real`.
export const DEFAULT_COUNCIL_ESTIMATE: Omit<CouncilEstimate, "source" | "runs"> = {
  durationMs: 4 * 60_000,
  costUsd: 12 * 0.03,
};

// How many recent runs the average uses.
export const ESTIMATE_RECENT_RUNS = 20;

type Sample = { at: number; durationMs: number; costUsd: number };

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

// One completed run -> time and cost of the steps after the brief, or null when unknown.
export function councilPartOfRun(metrics: RunMetrics | null | undefined): Omit<Sample, "at"> | null {
  if (!metrics || metrics.version !== 1 || !metrics.steps) {
    return null;
  }

  let durationMs = 0;

  for (const id of ESTIMATE_STEPS) {
    const value = metrics.steps[id]?.durationMs;

    if (!finite(value)) {
      return null;
    }

    durationMs += value;
  }

  // Total cost minus the brief. A step without a reported cost counts as 0 (e.g. a skipped
  // Round 2 is free); a run without any reported cost is not used.
  if (!finite(metrics.totalCostUsd)) {
    return null;
  }

  const briefCost = metrics.steps.brief?.costUsd;
  const costUsd = Math.max(0, metrics.totalCostUsd - (finite(briefCost) ? briefCost : 0));

  return { durationMs, costUsd };
}

export function estimateFromCases(
  cases: readonly CouncilCase[],
  recentRuns: number = ESTIMATE_RECENT_RUNS,
): CouncilEstimate {
  const samples: Sample[] = [];

  for (const item of cases) {
    for (const run of item.runs ?? []) {
      if (run.status !== "decision_ready") {
        continue;
      }

      const part = councilPartOfRun(run.metrics);

      if (part) {
        samples.push({ at: Date.parse(run.createdAt) || 0, ...part });
      }
    }
  }

  if (samples.length === 0) {
    return { source: "default", runs: 0, ...DEFAULT_COUNCIL_ESTIMATE };
  }

  const recent = samples.sort((left, right) => right.at - left.at).slice(0, Math.max(1, recentRuns));

  return {
    source: "history",
    runs: recent.length,
    durationMs: recent.reduce((sum, sample) => sum + sample.durationMs, 0) / recent.length,
    costUsd: recent.reduce((sum, sample) => sum + sample.costUsd, 0) / recent.length,
  };
}

// ---------- display ----------

function minutesWord(value: number): string {
  const lastTwo = value % 100;
  const last = value % 10;

  if (lastTwo >= 11 && lastTwo <= 14) return "минут";
  if (last === 1) return "минута";
  if (last >= 2 && last <= 4) return "минуты";
  return "минут";
}

// "≈ 4 минуты, ≈ $0.36"; at least 1 minute; a cost below one cent is "< $0.01".
export function formatEstimate(estimate: Pick<CouncilEstimate, "durationMs" | "costUsd">): string {
  const minutes = Math.max(1, Math.round(estimate.durationMs / 60_000));
  const cost =
    estimate.costUsd < 0.01 ? "< $0.01" : `≈ $${estimate.costUsd.toFixed(2)}`;

  return `≈ ${minutes} ${minutesWord(minutes)}, ${cost}`;
}

export function estimateSourceLabel(source: CouncilEstimateSource): string {
  return source === "history" ? "по прошлым запускам" : "примерная оценка";
}
