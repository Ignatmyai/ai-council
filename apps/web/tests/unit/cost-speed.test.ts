// cost-speed: time per step + cost of a run are saved with the run, and old records
// (saved before these fields existed) are still read and shown as "—".
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { briefCacheKey } from "@/lib/briefs/cache-key";
import {
  buildRunMetrics,
  describeRunMetrics,
  formatCostUsd,
  formatDurationMs,
  type BuildRunMetricsInput,
} from "@/lib/cases/run-metrics";

const ROLE_IDS = [
  "chief_architect",
  "chief_critic",
  "independent_researcher",
  "chief_product",
  "chief_security",
];

function role(id: string, costUsd: number | null) {
  return {
    role: { id, name: id, requestedModel: "m", usedModel: "m" },
    decision: {},
    telemetry: { costUsd, latencyMs: 10, totalTokens: 100 },
  };
}

function fixtures(
  challenge: string,
  costs: {
    round1?: Array<number | null>;
    compare?: number | null;
    round2?: Array<number | null>;
    final?: number;
  } = {},
) {
  const round1 = costs.round1 ?? [0.01, 0.01, 0.01, 0.01, 0.01];
  const round2 = costs.round2 ?? [0.02, 0.02, 0.02, 0.02, 0.02];

  const roundOne = {
    councilId: "council-test-0001",
    status: "round_one_completed",
    round: 1,
    councilType: "business",
    challenge,
    startedAt: "2026-12-08T10:00:00.000Z",
    completedAt: "2026-12-08T10:00:40.000Z",
    durationMs: 40_000,
    roles: ROLE_IDS.map((id, i) => role(id, round1[i])),
    totals: { costUsd: 0.05, totalTokens: 500 },
  };

  const comparison = {
    telemetry: {
      latencyMs: 8_000,
      costUsd: costs.compare === undefined ? 0.003 : costs.compare,
      totalTokens: 100,
    },
  };

  const roundTwo = {
    councilId: "council-test-0001",
    status: "round_two_completed",
    round: 2,
    councilType: "business",
    startedAt: "2026-12-08T10:01:00.000Z",
    completedAt: "2026-12-08T10:01:30.000Z",
    durationMs: 30_000,
    roles: ROLE_IDS.map((id, i) => role(id, round2[i])),
    totals: { costUsd: 0.1, totalTokens: 500 },
  };

  const decisionCard = {
    recommendation: { summary: "Do the pilot." },
    confidence: { value: 0.7 },
    humanReview: { required: true, reason: "r" },
    execution: { providerCostUsd: 0.2, totalTokens: 1200, durationMs: 90_000 },
    telemetry: { latencyMs: 12_000, costUsd: costs.final ?? 0.04 },
  };

  return { roundOne, comparison, roundTwo, decisionCard } as unknown as Omit<
    BuildRunMetricsInput,
    "brief"
  >;
}

const briefTelemetry = {
  telemetry: { durationMs: 5_000, providerCostUsd: 0.002 },
  preparedBy: ROLE_IDS.map((roleId) => ({ roleId })),
};

describe("buildRunMetrics", () => {
  it("keeps every step's time and the OpenRouter cost", () => {
    const metrics = buildRunMetrics({
      brief: briefTelemetry,
      ...fixtures("challenge text long enough"),
    });

    expect(metrics.version).toBe(1);
    expect(metrics.steps.brief.durationMs).toBe(5_000);
    expect(metrics.steps.roundOne.durationMs).toBe(40_000);
    expect(metrics.steps.roundOne.startedAt).toBe("2026-12-08T10:00:00.000Z");
    expect(metrics.steps.comparison.durationMs).toBe(8_000);
    expect(metrics.steps.roundTwo.durationMs).toBe(30_000);
    expect(metrics.steps.final.durationMs).toBe(12_000);
    expect(metrics.totalDurationMs).toBe(95_000);

    expect(metrics.steps.roundOne.costUsd).toBeCloseTo(0.05, 10);
    expect(metrics.steps.roundTwo.costUsd).toBeCloseTo(0.1, 10);
    expect(metrics.totalCostUsd).toBeCloseTo(0.002 + 0.05 + 0.003 + 0.1 + 0.04, 10);
    expect(metrics.costSource).toBe("openrouter");
    expect(metrics.calls).toBe(17);
    expect(metrics.callsWithCost).toBe(17);
  });

  it("marks a partial cost when some calls did not report usage.cost", () => {
    const metrics = buildRunMetrics({
      brief: briefTelemetry,
      ...fixtures("challenge text long enough", { round1: [0.01, null, 0.01, 0.01, 0.01] }),
    });

    expect(metrics.steps.roundOne.costSource).toBe("openrouter_partial");
    expect(metrics.steps.roundOne.callsWithCost).toBe(4);
    expect(metrics.costSource).toBe("openrouter_partial");
    expect(describeRunMetrics(metrics).costSource).toBe("OpenRouter, не по всем вызовам");
  });

  it("says 'нет данных' when no call reported a cost (no price table in the code)", () => {
    const metrics = buildRunMetrics({
      brief: { telemetry: { durationMs: 1_000, providerCostUsd: 0 }, preparedBy: [] },
      ...fixtures("challenge text long enough", {
        round1: [null, null, null, null, null],
        compare: null,
        round2: [null, null, null, null, null],
        final: 0,
      }),
    });

    expect(metrics.totalCostUsd).toBeNull();
    expect(metrics.costSource).toBe("none");
    const view = describeRunMetrics(metrics);
    expect(view.totalCost).toBe("—");
    expect(view.costSource).toBe("нет данных");
  });

  it("without the brief cache entry the brief step and the total time are unknown", () => {
    const metrics = buildRunMetrics({ brief: null, ...fixtures("challenge text long enough") });
    expect(metrics.steps.brief.durationMs).toBeNull();
    expect(metrics.totalDurationMs).toBeNull();
    expect(metrics.totalCostUsd).not.toBeNull();
  });
});

describe("display", () => {
  it("formats time and cost", () => {
    expect(formatDurationMs(450)).toBe("450 мс");
    expect(formatDurationMs(12_340)).toBe("12,3 с");
    expect(formatDurationMs(125_000)).toBe("2 мин 05 с");
    expect(formatCostUsd(0.12345)).toBe("$0.1235");
    expect(formatCostUsd(2.5)).toBe("$2.50");
  });

  it("an old record without metrics shows '—' everywhere", () => {
    for (const value of [undefined, null, {} as never, { version: 2 } as never]) {
      const view = describeRunMetrics(value);
      expect(view.totalDuration).toBe("—");
      expect(view.totalCost).toBe("—");
      expect(view.costSource).toBe("—");
      expect(view.steps.map((step) => step.duration)).toEqual(["—", "—", "—", "—", "—"]);
    }
  });
});

describe("case stores with .data on disk", () => {
  const originalCwd = process.cwd();
  let tempDir = "";

  beforeAll(() => {
    tempDir = mkdtempSync(path.join(os.tmpdir(), "cost-speed-"));
    process.chdir(tempDir);
    vi.resetModules();
  });

  afterAll(() => {
    process.chdir(originalCwd);
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("reads an old cases.json (run without metrics) without failing", async () => {
    mkdirSync(path.join(tempDir, ".data"), { recursive: true });
    // Shape of a record saved by the live service before cost-speed.
    const oldDatabase = {
      version: 1,
      cases: [
        {
          id: "old-case-0001",
          title: "Old case",
          summary: "Old summary",
          starred: false,
          status: "needs_human_review",
          tags: [],
          createdAt: "2026-11-01T10:00:00.000Z",
          updatedAt: "2026-11-01T10:05:00.000Z",
          archivedAt: null,
          briefVersions: [
            {
              id: "old-brief-0001",
              version: 1,
              sourceText: "Old source text of the case",
              preparedBrief: "Old prepared brief",
              domains: [],
              riskLevel: "medium",
              createdAt: "2026-11-01T10:00:00.000Z",
            },
          ],
          runs: [
            {
              id: "old-run-0001",
              briefVersionId: "old-brief-0001",
              status: "decision_ready",
              coreModelsCompleted: 5,
              coreModelsRequired: 5,
              additionalModels: [],
              providerCostUsd: 0.42,
              totalTokens: 12345,
              decisionSummary: "Old decision",
              confidence: 0.6,
              createdAt: "2026-11-01T10:05:00.000Z",
              updatedAt: "2026-11-01T10:05:00.000Z",
            },
          ],
        },
      ],
    };
    writeFileSync(path.join(tempDir, ".data", "cases.json"), JSON.stringify(oldDatabase));

    const { listCases } = await import("@/lib/cases/case-store");
    const cases = await listCases();

    expect(cases).toHaveLength(1);
    expect(cases[0].runs[0].metrics).toBeUndefined();
    expect(cases[0].runs[0].providerCostUsd).toBe(0.42);
    expect(describeRunMetrics(cases[0].runs[0].metrics).totalDuration).toBe("—");
  });

  it("saveCouncilRun stores step times and cost next to the existing fields", async () => {
    const { createCase, listCases } = await import("@/lib/cases/case-store");
    const { saveCouncilRun } = await import("@/lib/cases/case-run-store");

    const sourceText = "Should we move to microservices this quarter? unit";
    const prepared = "PREPARED BRIEF for the unit test, long enough";

    // Brief cache entry as written by brief-builder.ts.
    const cacheDir = path.join(tempDir, ".data", "brief-cache");
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(
      path.join(cacheDir, `${briefCacheKey(sourceText)}.json`),
      JSON.stringify({
        briefId: "b1",
        status: "brief_ready",
        sourceText,
        brief: { decision: "d", clarifyingQuestions: [] },
        preparedBy: ROLE_IDS.map((roleId) => ({ roleId, roleName: roleId, model: "m" })),
        telemetry: { durationMs: 5_000, providerCostUsd: 0.002, totalTokens: 10, cacheHit: false },
      }),
    );

    const councilCase = await createCase({ sourceText, preparedBrief: prepared });
    const input = fixtures(prepared);

    const saved = await saveCouncilRun({
      caseId: councilCase.id,
      briefVersionId: councilCase.briefVersions[0].id,
      roundOne: input.roundOne,
      comparison: input.comparison,
      roundTwo: input.roundTwo,
      decisionCard: input.decisionCard,
    });

    // Existing fields unchanged.
    expect(saved.summary.providerCostUsd).toBe(0.2);
    expect(saved.summary.totalTokens).toBe(1200);
    // New field.
    expect(saved.summary.metrics?.steps.brief.durationMs).toBe(5_000);
    expect(saved.summary.metrics?.totalDurationMs).toBe(95_000);
    expect(saved.summary.metrics?.costSource).toBe("openrouter");

    const raw = JSON.parse(readFileSync(path.join(tempDir, ".data", "cases.json"), "utf8"));
    const storedCase = raw.cases.find((item: { id: string }) => item.id === councilCase.id);
    expect(storedCase.runs[0].metrics.totalCostUsd).toBeCloseTo(0.195, 10);

    const listed = await listCases();
    const view = describeRunMetrics(
      listed.find((item) => item.id === councilCase.id)?.runs[0].metrics,
    );
    expect(view.totalDuration).toBe("1 мин 35 с");
    expect(view.totalCost).toBe("$0.1950");
    expect(view.costSource).toBe("OpenRouter");
    // The old record next to it is still readable.
    expect(listed.find((item) => item.id === "old-case-0001")?.runs[0].metrics).toBeUndefined();
  });
});
