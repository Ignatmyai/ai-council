// speed-visible: time of each step for a person — duration formatting, a skipped Round 2
// shown as "пропущен", old records without metrics shown as "—", live elapsed "0:42".
import { describe, expect, it } from "vitest";

import {
  buildRunMetrics,
  describeLiveRunMetrics,
  describeRunMetrics,
  formatDurationMs,
  formatElapsed,
  isStepSkipped,
  STEP_SKIPPED,
  type BuildRunMetricsInput,
  type RunMetrics,
} from "@/lib/cases/run-metrics";

const roles = (cost: number) =>
  Array.from({ length: 5 }, (_, i) => ({
    role: { id: `r${i}`, name: `r${i}` },
    telemetry: { costUsd: cost },
  }));

function parts(roundTwoSkipped: boolean) {
  return {
    brief: { telemetry: { durationMs: 12_300, providerCostUsd: 0.01 }, preparedBy: [1, 2, 3, 4, 5] },
    roundOne: {
      durationMs: 41_000,
      startedAt: "2026-12-08T10:00:00.000Z",
      completedAt: "2026-12-08T10:00:41.000Z",
      roles: roles(0.01),
    },
    comparison: { telemetry: { latencyMs: 7_400, costUsd: 0.003 } },
    roundTwo: roundTwoSkipped
      ? {
          durationMs: 0,
          startedAt: "2026-12-08T10:00:49.000Z",
          completedAt: "2026-12-08T10:00:49.000Z",
          roles: roles(0),
          skipped: true,
        }
      : {
          durationMs: 33_000,
          startedAt: "2026-12-08T10:00:49.000Z",
          completedAt: "2026-12-08T10:01:22.000Z",
          roles: roles(0.02),
        },
    decisionCard: { telemetry: { latencyMs: 95_000, costUsd: 0.004 } },
  };
}

describe("formatting", () => {
  it("formats step durations in seconds and minutes", () => {
    expect(formatDurationMs(12_300)).toBe("12,3 с");
    expect(formatDurationMs(95_000)).toBe("1 мин 35 с");
    expect(formatDurationMs(450)).toBe("450 мс");
    expect(formatDurationMs(null)).toBe("—");
    expect(formatDurationMs(undefined)).toBe("—");
    expect(formatDurationMs(Number.NaN)).toBe("—");
  });

  it("formats the live elapsed time as m:ss / h:mm:ss", () => {
    expect(formatElapsed(0)).toBe("0:00");
    expect(formatElapsed(999)).toBe("0:00");
    expect(formatElapsed(42_000)).toBe("0:42");
    expect(formatElapsed(102_500)).toBe("1:42");
    expect(formatElapsed(3_725_000)).toBe("1:02:05");
    expect(formatElapsed(-5)).toBe("0:00");
    expect(formatElapsed(null)).toBe("0:00");
  });
});

describe("step times of a run", () => {
  it("shows the seconds of all five steps", () => {
    const view = describeLiveRunMetrics(parts(false));
    expect(view.steps.map((s) => `${s.label} ${s.duration}`)).toEqual([
      "бриф 12,3 с",
      "раунд 1 41,0 с",
      "сравнение 7,4 с",
      "раунд 2 33,0 с",
      "итог 1 мин 35 с",
    ]);
    expect(view.steps.every((s) => !s.skipped)).toBe(true);
  });

  it("records a skipped Round 2 and shows it as «пропущен», not 0 s", () => {
    const metrics = buildRunMetrics(parts(true) as unknown as BuildRunMetricsInput);
    expect(metrics.steps.roundTwo.skipped).toBe(true);
    expect(metrics.steps.roundOne.skipped).toBeUndefined();

    const view = describeRunMetrics(metrics);
    const roundTwo = view.steps.find((s) => s.id === "roundTwo")!;
    expect(roundTwo.duration).toBe(STEP_SKIPPED);
    expect(roundTwo.duration).toBe("пропущен");
    expect(roundTwo.skipped).toBe(true);
    // The total still counts (a skipped step takes 0 ms).
    expect(view.totalDuration).not.toBe("—");
  });

  it("treats a 0 ms Round 2 of an older record (no flag) as skipped", () => {
    const metrics = buildRunMetrics(parts(true) as unknown as BuildRunMetricsInput);
    delete metrics.steps.roundTwo.skipped;
    expect(isStepSkipped("roundTwo", metrics.steps.roundTwo)).toBe(true);
    expect(describeRunMetrics(metrics).steps[3].duration).toBe("пропущен");
    // Only Round 2 can be skipped: an unknown 0 ms elsewhere stays a number.
    expect(isStepSkipped("comparison", { ...metrics.steps.comparison, durationMs: 0 })).toBe(false);
  });

  it("old records without metrics show «—» for every step without crashing", () => {
    for (const value of [undefined, null, {} as RunMetrics, { version: 2 } as unknown as RunMetrics]) {
      const view = describeRunMetrics(value);
      expect(view.steps).toHaveLength(5);
      expect(view.steps.every((s) => s.duration === "—" && !s.skipped)).toBe(true);
    }
  });

  it("missing parts on the decision screen give «—» for that step only", () => {
    const view = describeLiveRunMetrics({ ...parts(false), brief: null, comparison: undefined });
    expect(view.steps.map((s) => s.duration)).toEqual(["—", "41,0 с", "—", "33,0 с", "1 мин 35 с"]);
    expect(view.totalDuration).toBe("—");
    expect(describeLiveRunMetrics({}).steps.every((s) => s.duration === "—")).toBe(true);
  });
});
