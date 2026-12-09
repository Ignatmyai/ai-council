// history-decision: History reads the full Final Decision Card of a run
// (lib/cases/run-decision.ts). Old records (no run file, no card, incomplete card) must not fail.
// Everything happens in a temporary folder (tests/unit/helpers/sandbox.ts), never in apps/web/.data.

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createSandbox, type Sandbox } from "./helpers/sandbox";

import { buildDecisionMarkdown } from "@/components/council/lib/decision-markdown";

type RunDecision = typeof import("@/lib/cases/run-decision");

let sandbox: Sandbox;
let runDecision: RunDecision;

beforeEach(async () => {
  sandbox = await createSandbox();
  runDecision = await import("@/lib/cases/run-decision");
});

afterEach(async () => {
  await sandbox.cleanup();
});

const CASE_ID = "case-history-decision";

function oldCase(runIds: string[]) {
  return {
    id: CASE_ID,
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
        id: "brief-1",
        version: 1,
        sourceText: "Old question",
        preparedBrief: "Old brief",
        domains: [],
        riskLevel: "medium",
        createdAt: "2026-11-01T10:00:00.000Z",
      },
    ],
    // Run summaries in the old format: no `metrics`.
    runs: runIds.map((id) => ({
      id,
      briefVersionId: "brief-1",
      status: "decision_ready",
      coreModelsCompleted: 5,
      coreModelsRequired: 5,
      additionalModels: [],
      providerCostUsd: 0.42,
      totalTokens: 100,
      decisionSummary: "Old decision",
      confidence: 0.6,
      createdAt: "2026-11-01T10:05:00.000Z",
      updatedAt: "2026-11-01T10:05:00.000Z",
    })),
  };
}

async function writeCases(runIds: string[]) {
  await mkdir(sandbox.dataDir, { recursive: true });
  await writeFile(
    path.join(sandbox.dataDir, "cases.json"),
    JSON.stringify({ version: 1, cases: [oldCase(runIds)] }),
  );
}

async function writeRun(runId: string, body: Record<string, unknown>) {
  await mkdir(path.join(sandbox.dataDir, "runs"), { recursive: true });
  await writeFile(
    path.join(sandbox.dataDir, "runs", `${runId}.json`),
    JSON.stringify({ id: runId, caseId: CASE_ID, ...body }),
  );
}

const fullCard = {
  decisionId: "d-1",
  protocolVersion: "1.0-alpha",
  councilType: "business",
  recommendation: { summary: "Run a pilot.", rationale: ["Reversible.", "Gives data."] },
  agreement: { value: 0.8, agreedPoints: 3, disagreements: 1 },
  confidence: { value: 0.67, level: "Medium", calibrationStatus: "provisional", rationale: "c" },
  remainingDissent: [{ topic: "Budget", positions: ["Min", "Max"], impact: "Speed" }],
  risks: [{ risk: "Ambiguous results", severity: "high", mitigation: "Metrics first" }],
  nextActions: ["Write metrics", "Start"],
  humanReview: { required: true, reason: "Budget owner" },
  execution: { roundsUsed: 2, providerCostUsd: 0.12, totalTokens: 2050, durationMs: 3000, status: "completed" },
};

describe("readRunDecision (History: full decision of a run)", () => {
  it("old record without a run file: found, no card (History shows the short summary)", async () => {
    await writeCases(["old-run"]);

    await expect(runDecision.readRunDecision(CASE_ID, "old-run")).resolves.toEqual({
      found: true,
      decisionCard: null,
    });
  });

  it("run file without decisionCard: found, no card", async () => {
    await writeCases(["run-no-card"]);
    await writeRun("run-no-card", { status: "decision_ready" });

    await expect(runDecision.readRunDecision(CASE_ID, "run-no-card")).resolves.toEqual({
      found: true,
      decisionCard: null,
    });
  });

  it("incomplete old card: missing parts become empty, Markdown still builds", async () => {
    await writeCases(["run-partial"]);
    await writeRun("run-partial", {
      decisionCard: { recommendation: { summary: "Old recommendation" } },
    });

    const result = await runDecision.readRunDecision(CASE_ID, "run-partial");
    expect(result.found).toBe(true);
    const card = result.found ? result.decisionCard : null;

    expect(card).not.toBeNull();
    expect(card!.recommendation).toEqual({ summary: "Old recommendation", rationale: [] });
    expect(card!.risks).toEqual([]);
    expect(card!.remainingDissent).toEqual([]);
    expect(card!.nextActions).toEqual([]);
    expect(card!.execution.totalTokens).toBe(0);

    const markdown = buildDecisionMarkdown(card!, { roundsUsed: 0, costUsd: 0, confidencePercent: 0 });
    expect(markdown).toContain("Old recommendation");
  });

  it("full card: all fields the decision screen shows are returned", async () => {
    await writeCases(["run-full"]);
    await writeRun("run-full", { decisionCard: fullCard });

    const result = await runDecision.readRunDecision(CASE_ID, "run-full");
    const card = result.found ? result.decisionCard : null;

    expect(card).toMatchObject({
      recommendation: fullCard.recommendation,
      risks: fullCard.risks,
      remainingDissent: fullCard.remainingDissent,
      nextActions: fullCard.nextActions,
      humanReview: fullCard.humanReview,
      execution: fullCard.execution,
      confidence: { value: 0.67, level: "Medium", rationale: "c" },
    });
  });

  it("run id not listed in the case or unknown case: not found", async () => {
    await writeCases(["run-a"]);
    await writeRun("run-b", { decisionCard: fullCard });

    await expect(runDecision.readRunDecision(CASE_ID, "run-b")).resolves.toEqual({ found: false });
    await expect(runDecision.readRunDecision("other-case", "run-a")).resolves.toEqual({ found: false });
    await expect(runDecision.readRunDecision(CASE_ID, "../cases")).resolves.toEqual({ found: false });
  });

  it("run file of another case: no card", async () => {
    await writeCases(["run-foreign"]);
    await writeRun("run-foreign", { caseId: "someone-else", decisionCard: fullCard });

    await expect(runDecision.readRunDecision(CASE_ID, "run-foreign")).resolves.toEqual({
      found: true,
      decisionCard: null,
    });
  });

  it("no History file at all: not found, no crash", async () => {
    await expect(runDecision.readRunDecision(CASE_ID, "x")).resolves.toEqual({ found: false });
  });
});

describe("normalizeStoredDecisionCard", () => {
  it("returns null for missing or empty recommendation", () => {
    expect(runDecision.normalizeStoredDecisionCard(undefined)).toBeNull();
    expect(runDecision.normalizeStoredDecisionCard({})).toBeNull();
    expect(runDecision.normalizeStoredDecisionCard({ recommendation: { summary: "  " } })).toBeNull();
  });

  it("drops malformed list items instead of failing", () => {
    const card = runDecision.normalizeStoredDecisionCard({
      recommendation: { summary: "S", rationale: ["ok", 5, null] },
      risks: [null, "x", { risk: "R", severity: "weird" }],
      nextActions: "not a list",
    });

    expect(card!.recommendation.rationale).toEqual(["ok"]);
    expect(card!.risks).toEqual([{ risk: "R", severity: "medium", mitigation: "" }]);
    expect(card!.nextActions).toEqual([]);
  });
});
