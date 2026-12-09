// history-title: History card title = the person's question (first 120 characters), the brief's
// phrasing as a subtitle, "Требует проверки" only when the chair explicitly flagged human review.

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { finalPayload } from "./helpers/fake-openrouter";
import { makeComparison, makeRoundOne, makeRoundTwo } from "./helpers/fixtures";
import { createSandbox, type Sandbox } from "./helpers/sandbox";

import {
  HISTORY_TITLE_MAX,
  REVIEW_REASON_FALLBACK,
  clipTitle,
  displayStatus,
  historySubtitle,
  historyTitle,
  humanReview,
  withHistoryDefaults,
} from "@/lib/cases/history-view";
import { humanReviewFromPayload, type FinalDecisionCard } from "@/lib/council/final-synthesizer";

const QUESTION =
  "Стоит ли нашей команде из 12 человек переводить сервис оплаты на микросервисы в этом квартале, " +
  "если бюджет ограничен, а бэкендеров всего двое и релиз через месяц?";

const BRIEF_TITLE = "Необходимо провести анализ целесообразности перехода сервиса оплаты на микросервисы";

function caseWith(overrides: Record<string, unknown> = {}) {
  return {
    title: BRIEF_TITLE,
    status: "decision_ready",
    briefVersions: [{ version: 1, sourceText: QUESTION }],
    runs: [],
    ...overrides,
  };
}

describe("clipTitle", () => {
  it("keeps a short text as is, on one line", () => {
    expect(clipTitle("  Брать ли\nкредит?  ")).toBe("Брать ли кредит?");
  });

  it("keeps a text of exactly 120 characters", () => {
    const text = "а".repeat(HISTORY_TITLE_MAX);
    expect(clipTitle(text)).toBe(text);
  });

  it("cuts a longer text at a word boundary, ends with «…», at most 120 characters", () => {
    expect(QUESTION.length).toBeGreaterThan(HISTORY_TITLE_MAX);
    const title = clipTitle(QUESTION);
    expect(title.length).toBeLessThanOrEqual(HISTORY_TITLE_MAX);
    expect(title.endsWith("…")).toBe(true);
    const body = title.slice(0, -1);
    expect(QUESTION.startsWith(body)).toBe(true);
    // Whole words only, no trailing comma or space before "…".
    expect(QUESTION[body.length]).toMatch(/[\s,]/);
    expect(body).not.toMatch(/[\s,]$/);
  });

  it("cuts one very long word hard at 119 characters + «…»", () => {
    const word = "б".repeat(300);
    expect(clipTitle(word)).toBe(`${"б".repeat(HISTORY_TITLE_MAX - 1)}…`);
  });

  it("returns an empty string for missing values", () => {
    expect(clipTitle(undefined)).toBe("");
    expect(clipTitle(null)).toBe("");
  });
});

describe("historyTitle / historySubtitle", () => {
  it("title is the question, subtitle is the brief's phrasing", () => {
    const item = caseWith();
    expect(historyTitle(item)).toBe(clipTitle(QUESTION));
    expect(historyTitle(item).startsWith("Стоит ли нашей команде")).toBe(true);
    expect(historySubtitle(item)).toBe(BRIEF_TITLE);
  });

  it("takes the question of the first brief version, whatever the order", () => {
    const item = caseWith({
      briefVersions: [
        { version: 2, sourceText: "Уточнённый текст второй версии" },
        { version: 1, sourceText: "Первый вопрос человека" },
      ],
    });
    expect(historyTitle(item)).toBe("Первый вопрос человека");
  });

  it("no subtitle when the brief title repeats the question", () => {
    expect(historySubtitle(caseWith({ title: QUESTION }))).toBeNull();
  });

  it("old data without the question: falls back to the saved title, no subtitle, no crash", () => {
    for (const briefVersions of [undefined, null, [], [{}], [{ version: 1, sourceText: "   " }], [null], "oops"]) {
      const item = caseWith({ briefVersions });
      expect(historyTitle(item)).toBe(BRIEF_TITLE);
      expect(historySubtitle(item)).toBeNull();
    }
  });

  it("nothing at all: a neutral title", () => {
    expect(historyTitle({})).toBe("Без названия");
    expect(historySubtitle({})).toBeNull();
  });
});

describe("humanReview / displayStatus (History label)", () => {
  it("explicit chair flag with a reason: label + the reason", () => {
    const item = caseWith({
      status: "needs_human_review",
      runs: [{ humanReviewRequired: true, humanReviewReason: "  Бюджет\nутверждает финдиректор. " }],
    });
    expect(humanReview(item)).toEqual({ required: true, reason: "Бюджет утверждает финдиректор." });
    expect(displayStatus(item)).toBe("needs_human_review");
  });

  it("explicit flag without a reason: neutral one-line explanation", () => {
    const item = caseWith({
      status: "needs_human_review",
      runs: [{ humanReviewRequired: true, humanReviewReason: "" }],
    });
    expect(humanReview(item)).toEqual({ required: true, reason: REVIEW_REASON_FALLBACK });
  });

  it("no flag: no label even if the case status says review (old runs were flagged automatically)", () => {
    for (const run of [{}, { humanReviewRequired: false, humanReviewReason: "x" }, { humanReviewRequired: "true" }]) {
      const item = caseWith({ status: "needs_human_review", runs: [run] });
      expect(humanReview(item).required).toBe(false);
      expect(displayStatus(item)).toBe("decision_ready");
    }
    expect(displayStatus(caseWith({ status: "needs_human_review", runs: undefined }))).toBe("decision_ready");
  });

  it("other statuses stay as they are", () => {
    for (const status of ["draft", "running", "incomplete", "decision_ready", "accepted"]) {
      expect(displayStatus(caseWith({ status }))).toBe(status);
    }
  });
});

describe("chair payload -> humanReview (lib/council/final-synthesizer.ts)", () => {
  it("required only on an explicit humanReviewRequired: true", () => {
    expect(humanReviewFromPayload({ humanReviewRequired: true, humanReviewReason: " Причина " })).toEqual({
      required: true,
      reason: "Причина",
    });
    expect(humanReviewFromPayload({ humanReviewRequired: false, humanReviewReason: "Причина" })).toEqual({
      required: false,
      reason: "",
    });
    // A reason alone is not a flag (the schema forced a reason string in every answer before).
    expect(humanReviewFromPayload({ humanReviewReason: "Причина" })).toEqual({ required: false, reason: "" });
  });

  it("the fake chair of the engine tests flags review explicitly", () => {
    expect(finalPayload().humanReviewRequired).toBe(true);
  });
});

describe("saveCouncilRun keeps the chair's flag in the run summary (lib/cases/case-run-store.ts)", () => {
  let sandbox: Sandbox;

  beforeEach(async () => {
    sandbox = await createSandbox();
  });

  afterEach(async () => {
    await sandbox.cleanup();
  });

  async function save(humanReview: { required: boolean; reason: string }) {
    const cases = await import("@/lib/cases/case-store");
    const runs = await import("@/lib/cases/case-run-store");
    const created = await cases.createCase({ sourceText: QUESTION, title: BRIEF_TITLE });
    const roundOne = makeRoundOne({ challenge: QUESTION });
    const card = engineFinalCard(humanReview);
    return runs.saveCouncilRun({
      caseId: created.id,
      briefVersionId: created.briefVersions[0].id,
      roundOne,
      comparison: makeComparison(),
      roundTwo: makeRoundTwo(roundOne.councilId),
      decisionCard: card,
    });
  }

  it("flagged: case needs review, summary carries the flag and the reason; History shows them", async () => {
    const saved = await save({ required: true, reason: "Бюджет утверждает финдиректор." });
    expect(saved.case.status).toBe("needs_human_review");
    expect(saved.summary).toMatchObject({ humanReviewRequired: true, humanReviewReason: "Бюджет утверждает финдиректор." });
    expect(humanReview(saved.case)).toEqual({ required: true, reason: "Бюджет утверждает финдиректор." });
    expect(historyTitle(saved.case)).toBe(clipTitle(QUESTION));
    expect(historySubtitle(saved.case)).toBe(BRIEF_TITLE);
  });

  it("not flagged: the decision is ready, no label", async () => {
    const saved = await save({ required: false, reason: "" });
    expect(saved.case.status).toBe("decision_ready");
    expect(saved.summary).toMatchObject({ humanReviewRequired: false, humanReviewReason: "" });
    expect(displayStatus(saved.case)).toBe("decision_ready");
  });
});

function engineFinalCard(humanReview: { required: boolean; reason: string }): FinalDecisionCard {
  return {
    recommendation: { summary: "Пилот на неделю.", rationale: ["r"] },
    alternatives: [],
    assumptions: [],
    evidence: [],
    remainingDissent: [],
    risks: [],
    nextActions: [],
    confidenceRationale: "c",
    humanReviewRequired: humanReview.required,
    humanReviewReason: humanReview.reason,
    decisionId: "decision-history-title",
    protocolVersion: "1.0-alpha",
    councilType: "business",
    agreement: { value: 0.7, agreedPoints: 1, disagreements: 1 },
    confidence: { value: 0.67, level: "Medium", calibrationStatus: "provisional", rationale: "c" },
    humanReview,
    execution: { roundsUsed: 2, providerCostUsd: 0.12, totalTokens: 2050, durationMs: 3000, status: "completed" },
    telemetry: { requestedModel: "m", usedModel: "m", provider: null, latencyMs: 1, costUsd: 0.002 },
  } as FinalDecisionCard;
}

describe("withHistoryDefaults", () => {
  it("fills missing lists of an old record, keeps the rest", () => {
    const fixed = withHistoryDefaults({ id: "x", title: "Старое", briefVersions: null, tags: "a" } as Record<string, unknown>);
    expect(fixed).toMatchObject({ id: "x", title: "Старое", briefVersions: [], runs: [], tags: [] });
    const runs = [{ id: "r" }];
    expect(withHistoryDefaults({ runs }).runs).toBe(runs);
  });
});
