export type Lang = "ru" | "en";

export type Mode = "consultation" | "consilium";

export type RoleId = "architect" | "critic" | "researcher" | "product" | "security";

export type Severity = "low" | "medium" | "high" | "critical";

export type RoleSpec = {
  id: RoleId;
  name: Record<Lang, string>;
  short: Record<Lang, string>;
  model: string;
  fallback: string | null;
  mission: string;
  focus: readonly string[];
  forbidden: readonly string[];
};

export type RoleAnswer = {
  summary: string;
  recommendation: string;
  reasoning: string[];
  assumptions: string[];
  missingInfo: string[];
  risks: Array<{ risk: string; severity: Severity; mitigation: string }>;
  confidence: number;
  dissent: string[];
  nextActions: string[];
};

export type RoleRevision = {
  position: "defend" | "revise" | "partially_revise";
  revisedRecommendation: string;
  whatChanged: string;
  strongestOpposingArgument: string;
  response: string;
  confidence: number;
};

export type Comparison = {
  agreementScore: number;
  consensus: string[];
  disagreements: Array<{
    topic: string;
    positions: Array<{ expert: string; stance: string }>;
  }>;
  uniqueInsights: Array<{ expert: string; insight: string }>;
  ranking: string[];
  needsRoundTwo: boolean;
};

export type DecisionCard = {
  decision: string;
  rationale: string[];
  alternatives: Array<{ option: string; whyNot: string }>;
  risks: Array<{ risk: string; severity: Severity; mitigation: string }>;
  openQuestions: string[];
  nextSteps: string[];
  stopConditions: string[];
  dissentKept: string[];
  confidence: number;
  confidenceNote: string;
};

export type Usage = {
  model: string;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  latencyMs: number;
  usedFallback: boolean;
};

export type Stage =
  | "round_one"
  | "comparison"
  | "round_two"
  | "synthesis"
  | "done";

export type Quorum = "full" | "degraded" | "failed";

export type CouncilEvent =
  | { type: "start"; sessionId: string; mode: Mode; roles: Array<{ id: RoleId; model: string }>; budgetUsd: number; demo: boolean }
  | { type: "stage"; stage: Stage }
  | { type: "role_start"; round: 1 | 2; roleId: RoleId; model: string }
  | { type: "role_done"; round: 1; roleId: RoleId; label: string; answer: RoleAnswer; usage: Usage }
  | { type: "role_revised"; round: 2; roleId: RoleId; revision: RoleRevision; usage: Usage }
  | { type: "role_failed"; round: 1 | 2; roleId: RoleId; reason: string }
  | { type: "quorum"; quorum: Quorum; completed: number; requested: number }
  | { type: "comparison"; comparison: Comparison; labels: Record<string, RoleId>; usage: Usage | null; skippedRoundTwo: "mode" | "agreement" | "budget" | null }
  | { type: "decision"; card: DecisionCard; usage: Usage | null }
  | { type: "budget"; spentUsd: number; limitUsd: number }
  | { type: "error"; message: string }
  | { type: "done"; totals: { costUsd: number; durationMs: number; tokens: number; calls: number } };

export type CouncilRequest = {
  question: string;
  context?: string;
  mode: Mode;
  budgetUsd: number;
  lang: Lang;
};
