// Full Final Decision Card of a saved run, for History (history-decision).
// The card is stored in .data/runs/<runId>.json by case-run-store.ts. Old records may have no
// run file or an incomplete card: then the card is null (History shows the short summary and a
// line that the full decision was not saved) or missing optional parts are filled with empty values.
import type { FinalDecisionCard } from "@/components/ui/council/DecisionLifecyclePanel";

import { getCouncilRun } from "./case-run-store";
import { getCaseById } from "./case-store";

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function texts(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function records(value: unknown): UnknownRecord[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

const SEVERITIES = ["low", "medium", "high", "critical"] as const;
const LEVELS = ["Low", "Medium", "High"] as const;

// Returns null when there is no usable decision (no card or no recommendation text).
export function normalizeStoredDecisionCard(raw: unknown): FinalDecisionCard | null {
  if (!isRecord(raw) || !isRecord(raw.recommendation)) {
    return null;
  }

  const summary = text(raw.recommendation.summary).trim();

  if (!summary) {
    return null;
  }

  const agreement = isRecord(raw.agreement) ? raw.agreement : {};
  const confidence = isRecord(raw.confidence) ? raw.confidence : {};
  const humanReview = isRecord(raw.humanReview) ? raw.humanReview : {};
  const execution = isRecord(raw.execution) ? raw.execution : {};
  const level = LEVELS.find((item) => item === confidence.level) ?? "Low";

  return {
    decisionId: text(raw.decisionId),
    protocolVersion: text(raw.protocolVersion),
    recommendation: {
      summary: text(raw.recommendation.summary),
      rationale: texts(raw.recommendation.rationale),
    },
    agreement: {
      value: num(agreement.value),
      agreedPoints: num(agreement.agreedPoints),
      disagreements: num(agreement.disagreements),
    },
    confidence: {
      value: num(confidence.value),
      level,
      rationale: text(confidence.rationale),
    },
    remainingDissent: records(raw.remainingDissent).map((item) => ({
      topic: text(item.topic),
      positions: texts(item.positions),
      impact: text(item.impact),
    })),
    risks: records(raw.risks).map((item) => ({
      risk: text(item.risk),
      severity: SEVERITIES.find((value) => value === item.severity) ?? "medium",
      mitigation: text(item.mitigation),
    })),
    nextActions: texts(raw.nextActions),
    humanReview: {
      required: humanReview.required === true,
      reason: text(humanReview.reason),
    },
    roundTwoSkipped: raw.roundTwoSkipped === true,
    execution: {
      roundsUsed: num(execution.roundsUsed),
      providerCostUsd: num(execution.providerCostUsd),
      totalTokens: num(execution.totalTokens),
      durationMs: num(execution.durationMs),
      status: text(execution.status),
    },
  };
}

export type RunDecisionResult =
  | { found: false }
  | { found: true; decisionCard: FinalDecisionCard | null };

// found=false: no such case or the run does not belong to it (404).
// decisionCard=null: the run is in History, but its full card was not saved (old record).
export async function readRunDecision(caseId: string, runId: string): Promise<RunDecisionResult> {
  const councilCase = await getCaseById(caseId);

  // Only ids listed in the case are read from disk (no arbitrary file names).
  if (!councilCase || !councilCase.runs.some((run) => run.id === runId)) {
    return { found: false };
  }

  let stored: unknown = null;

  try {
    stored = await getCouncilRun(runId);
  } catch (error) {
    console.warn("Council run could not be read:", error);
    stored = null;
  }

  if (!isRecord(stored) || (typeof stored.caseId === "string" && stored.caseId !== caseId)) {
    return { found: true, decisionCard: null };
  }

  return { found: true, decisionCard: normalizeStoredDecisionCard(stored.decisionCard) };
}
