// lib/cases/case-store.ts + lib/cases/case-run-store.ts — case history in
// .data/cases.json and runs in .data/runs/<id>.json. Everything happens in a
// temporary folder (os.tmpdir + mkdtemp), never in apps/web/.data.

import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { makeComparison, makeRoundOne, makeRoundTwo } from "./helpers/fixtures";
import { createSandbox, REAL_DATA_DIR, type Sandbox } from "./helpers/sandbox";

import type { FinalDecisionCard } from "@/lib/council/final-synthesizer";

type CaseStore = typeof import("@/lib/cases/case-store");
type RunStore = typeof import("@/lib/cases/case-run-store");

let sandbox: Sandbox;
let cases: CaseStore;
let runs: RunStore;
const realDataExistedBefore = existsSync(REAL_DATA_DIR);

beforeEach(async () => {
  sandbox = await createSandbox();
  cases = await import("@/lib/cases/case-store");
  runs = await import("@/lib/cases/case-run-store");
});

afterEach(async () => {
  await sandbox.cleanup();
  // The guard inside cleanup() throws if apps/web/.data appeared; double check here.
  expect(existsSync(REAL_DATA_DIR)).toBe(realDataExistedBefore);
});

const TEXT = "Should we hire a second backend developer or outsource the API work?";

async function readDb() {
  return JSON.parse(await readFile(path.join(sandbox.dataDir, "cases.json"), "utf8"));
}

function decisionCard(): FinalDecisionCard {
  return {
    recommendation: { summary: "Hire one developer on a 3-month trial.", rationale: ["r"] },
    alternatives: [],
    assumptions: [],
    evidence: [],
    remainingDissent: [],
    risks: [],
    nextActions: [],
    confidenceRationale: "c",
    humanReviewReason: "h",
    decisionId: "decision-1",
    protocolVersion: "1.0-alpha",
    councilType: "business",
    agreement: { value: 0.7, agreedPoints: 1, disagreements: 1 },
    confidence: { value: 0.67, level: "Medium", calibrationStatus: "provisional", rationale: "c" },
    humanReview: { required: true, reason: "h" },
    execution: { roundsUsed: 2, providerCostUsd: 0.12, totalTokens: 2050, durationMs: 3000, status: "completed" },
    telemetry: { requestedModel: "m", usedModel: "m", provider: null, latencyMs: 1, costUsd: 0.002 },
  };
}

describe("case-store", () => {
  it("createCase writes .data/cases.json in the sandbox with defaults (draft, v1 brief, title/summary from text)", async () => {
    const created = await cases.createCase({ sourceText: `  ${TEXT}  `, tags: [" a ", "a", "b", ""] });

    expect(created).toMatchObject({
      title: TEXT,
      summary: TEXT,
      status: "draft",
      starred: false,
      tags: ["a", "b"],
      archivedAt: null,
      runs: [],
    });
    expect(created.briefVersions).toEqual([
      expect.objectContaining({ version: 1, sourceText: TEXT, preparedBrief: null, riskLevel: "unknown" }),
    ]);

    const db = await readDb();
    expect(db.version).toBe(1);
    expect(db.cases.map((c: { id: string }) => c.id)).toEqual([created.id]);
    expect(await cases.getCaseById(created.id)).toEqual(created);
    expect(await cases.getCaseById("missing")).toBeNull();
  });

  it("long text -> title cut to 72 chars and summary to 180 chars with an ellipsis", async () => {
    const long = "word ".repeat(100);
    const created = await cases.createCase({ sourceText: long });
    expect(created.title).toHaveLength(70);
    expect(created.title.endsWith("…")).toBe(true);
    expect(created.summary).toHaveLength(178);
  });

  it("validation: < 10 chars, > 30 000 chars, prepared brief > 120 000 chars", async () => {
    await expect(cases.createCase({ sourceText: "short" })).rejects.toThrow("at least 10 characters");
    await expect(cases.createCase({ sourceText: "x".repeat(30_001) })).rejects.toThrow("too large");
    await expect(cases.createCase({ sourceText: TEXT, preparedBrief: "x".repeat(120_001) })).rejects.toThrow("Prepared Brief is too large.");
    expect(existsSync(path.join(sandbox.dataDir, "cases.json"))).toBe(false);
  });

  it("listCases: newest first, hides archived, filters by query/starred/status", async () => {
    const a = await cases.createCase({ sourceText: `${TEXT} alpha`, tags: ["finance"] });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const b = await cases.createCase({ sourceText: `${TEXT} beta`, status: "ready_for_council" });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const c = await cases.createCase({ sourceText: `${TEXT} gamma` });

    await cases.updateCase(a.id, { starred: true });
    await cases.archiveCase(c.id);

    const all = await cases.listCases();
    expect(all.map((x) => x.id)).toEqual([a.id, b.id]); // a was updated last
    expect((await cases.listCases({ query: "FINANCE" })).map((x) => x.id)).toEqual([a.id]);
    expect((await cases.listCases({ query: "beta" })).map((x) => x.id)).toEqual([b.id]);
    expect((await cases.listCases({ starred: true })).map((x) => x.id)).toEqual([a.id]);
    expect((await cases.listCases({ status: "ready_for_council" })).map((x) => x.id)).toEqual([b.id]);
  });

  it("updateCase: trims/limits title, rejects empty title, archive sets archivedAt and un-archive clears it", async () => {
    const created = await cases.createCase({ sourceText: TEXT });

    const renamed = await cases.updateCase(created.id, { title: `  ${"t".repeat(200)}  ` });
    expect(renamed!.title).toHaveLength(158);
    await expect(cases.updateCase(created.id, { title: "   " })).rejects.toThrow("Case title cannot be empty.");

    const archived = await cases.archiveCase(created.id);
    expect(archived!.status).toBe("archived");
    expect(archived!.archivedAt).not.toBeNull();

    const restored = await cases.updateCase(created.id, { status: "draft" });
    expect(restored!.archivedAt).toBeNull();

    expect(await cases.updateCase("missing", { title: "x" })).toBeNull();
  });

  it("isCaseStatus accepts only known statuses", () => {
    expect(cases.isCaseStatus("decision_ready")).toBe(true);
    expect(cases.isCaseStatus("deleted")).toBe(false);
  });

  it("a cases.json of an unknown format is rejected instead of being overwritten", async () => {
    await mkdir(sandbox.dataDir, { recursive: true });
    await writeFile(path.join(sandbox.dataDir, "cases.json"), JSON.stringify({ version: 2, cases: [] }), "utf8");
    await expect(cases.listCases()).rejects.toThrow("Unsupported Case History database format.");
    await expect(cases.createCase({ sourceText: TEXT })).rejects.toThrow("Unsupported Case History database format.");
  });

  // БЫЛ ДЕФЕКТ (исправлен в fix-engine): case-store.ts:300-308 (createCase) and 382-470
  // (updateCase) do read-modify-write of cases.json without any lock, and
  // writeDatabase (148-166) uses a fixed temp name `cases.json.<pid>.tmp`.
  // Parallel requests lose cases (last writer wins) or fail on rename.
  it("ИСПРАВЛЕНО (fix-engine): 10 parallel createCase calls all succeed and all 10 cases are stored", async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, (_, i) => cases.createCase({ sourceText: `${TEXT} parallel ${i}` })),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(10);
    expect(await cases.listCases()).toHaveLength(10);
  });
});

describe("case-run-store", () => {
  async function caseWithBrief(preparedBrief?: string) {
    const created = await cases.createCase({ sourceText: TEXT, preparedBrief });
    return { created, briefVersionId: created.briefVersions[0].id };
  }

  function runInput(caseId: string, briefVersionId: string, challenge: string) {
    const roundOne = makeRoundOne({ challenge });
    return {
      caseId,
      briefVersionId,
      roundOne,
      comparison: makeComparison(),
      roundTwo: makeRoundTwo(roundOne.councilId),
      decisionCard: decisionCard(),
    };
  }

  it("saveCouncilRun stores the run file, adds a summary to the case and sets needs_human_review", async () => {
    const { created, briefVersionId } = await caseWithBrief();
    const saved = await runs.saveCouncilRun(runInput(created.id, briefVersionId, TEXT));

    expect(saved.summary).toMatchObject({
      status: "decision_ready",
      coreModelsCompleted: 5,
      coreModelsRequired: 5,
      providerCostUsd: 0.12,
      totalTokens: 2050,
      decisionSummary: "Hire one developer on a 3-month trial.",
      confidence: 0.67,
    });
    expect(saved.case.status).toBe("needs_human_review");

    const stored = await runs.getCouncilRun(saved.run.id);
    expect(stored?.decisionCard.decisionId).toBe("decision-1");
    expect((await cases.getCaseById(created.id))!.runs.map((r) => r.id)).toEqual([saved.run.id]);

    const runFiles = await readdir(path.join(sandbox.dataDir, "runs"));
    expect(runFiles).toEqual([`${saved.run.id}.json`]);
    expect(await runs.getCouncilRun("missing-run")).toBeNull();
  });

  it("the challenge must match the prepared brief when there is one", async () => {
    const { created, briefVersionId } = await caseWithBrief("Prepared brief text that the council received.");
    await expect(runs.saveCouncilRun(runInput(created.id, briefVersionId, TEXT))).rejects.toThrow(
      "Council input does not match the selected Brief version.",
    );
    const ok = await runs.saveCouncilRun(
      runInput(created.id, briefVersionId, "Prepared brief text that the council received."),
    );
    expect(ok.summary.status).toBe("decision_ready");
  });

  it("refuses unknown case / unknown brief version / incomplete rounds; nothing is written", async () => {
    const { created, briefVersionId } = await caseWithBrief();
    await expect(runs.saveCouncilRun(runInput("missing", briefVersionId, TEXT))).rejects.toThrow("Case not found.");
    await expect(runs.saveCouncilRun(runInput(created.id, "missing", TEXT))).rejects.toThrow("Brief version not found.");

    const partial = runInput(created.id, briefVersionId, TEXT);
    partial.roundOne = makeRoundOne({ challenge: TEXT }, 4);
    await expect(runs.saveCouncilRun(partial)).rejects.toThrow("Only completed 5/5 Council runs");

    expect(existsSync(path.join(sandbox.dataDir, "runs"))).toBe(false);
    expect((await cases.getCaseById(created.id))!.runs).toEqual([]);
  });

  it("5 parallel saves for one case are serialized: all 5 runs end up in the case", async () => {
    const { created, briefVersionId } = await caseWithBrief();
    const saved = await Promise.all(
      Array.from({ length: 5 }, () => runs.saveCouncilRun(runInput(created.id, briefVersionId, TEXT))),
    );
    const stored = await cases.getCaseById(created.id);
    expect(stored!.runs.map((r) => r.id).sort()).toEqual(saved.map((s) => s.run.id).sort());
  });

  // БЫЛ ДЕФЕКТ (исправлен в fix-engine): case-run-store.ts:215 and 220 use the regex
  // /\\s+/g, which matches a literal backslash + "s", not whitespace. The
  // intended whitespace normalization never happens, so a challenge that
  // differs from the stored brief only in spaces/newlines is refused and the
  // finished (paid) run is not saved to the history.
  it("ИСПРАВЛЕНО (fix-engine): challenge that differs from the brief only by whitespace is accepted", async () => {
    const { created, briefVersionId } = await caseWithBrief("Line one of the brief.\nLine two   of the brief.");
    const saved = await runs.saveCouncilRun(
      runInput(created.id, briefVersionId, "Line one of the brief. Line two of the brief."),
    );
    expect(saved.summary.status).toBe("decision_ready");
  });

  // БЫЛ ДЕФЕКТ (исправлен в fix-engine): case-store.ts and case-run-store.ts both rewrite the
  // same cases.json, but only case-run-store has a (module-local) write lock.
  // An updateCase running at the same time as saveCouncilRun can overwrite
  // the freshly added run summary (lost update).
  it("ИСПРАВЛЕНО (fix-engine): updateCase in parallel with saveCouncilRun keeps both changes", async () => {
    let lost = 0;
    for (let i = 0; i < 5; i += 1) {
      const { created, briefVersionId } = await caseWithBrief();
      const [saved] = await Promise.all([
        runs.saveCouncilRun(runInput(created.id, briefVersionId, TEXT)),
        cases.updateCase(created.id, { starred: true }),
      ]);
      const stored = await cases.getCaseById(created.id);
      if (!stored!.starred || !stored!.runs.some((r) => r.id === saved.run.id)) {
        lost += 1;
      }
    }
    expect(lost).toBe(0);
  });
});
