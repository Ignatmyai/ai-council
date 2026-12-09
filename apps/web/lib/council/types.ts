export type CouncilType = "architecture" | "business" | "security";

export type CouncilRoleId =
  | "chief_architect"
  | "chief_critic"
  | "independent_researcher"
  | "chief_product"
  | "chief_security";

export type RiskSeverity = "low" | "medium" | "high" | "critical";

export type EvidenceStatus =
  | "supported"
  | "assumption"
  | "needs_verification";

export type CouncilRoleSpec = {
  id: CouncilRoleId;
  name: string;
  model: string;
  mission: string;
  focus: readonly string[];
  forbidden: readonly string[];
};

export type RoleDecision = {
  summary: string;
  recommendation: string;
  reasoning: string[];
  assumptions: string[];
  alternatives: Array<{
    option: string;
    rejectedBecause: string;
  }>;
  evidence: Array<{
    claim: string;
    support: string;
    status: EvidenceStatus;
  }>;
  risks: Array<{
    risk: string;
    severity: RiskSeverity;
    mitigation: string;
  }>;
  confidence: {
    value: number;
    rationale: string;
  };
  dissent: string[];
  nextActions: string[];
};

export type RoleTelemetry = {
  requestId: string | null;
  provider: string | null;
  privacyMode: "zdr" | "no_collection_alpha";
  requestedModel: string;
  usedModel: string;
  latencyMs: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  reasoningTokens: number;
  cachedTokens: number;
  costUsd: number | null;
  finishReason: string | null;
};

export type RoleRoundOneResult = {
  role: {
    id: CouncilRoleId;
    name: string;
    requestedModel: string;
    usedModel: string;
  };
  decision: RoleDecision;
  telemetry: RoleTelemetry;
};

export type CouncilRoleFailure = {
  roleId: CouncilRoleId;
  roleName: string;
  model: string;
  error: string;
};

export type RoundOneTotals = {
  rolesRequested: number;
  rolesCompleted: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  reasoningTokens: number;
  cachedTokens: number;
  costUsd: number;
};

export type RoundOneResult = {
  councilId: string;
  status: "round_one_completed";
  round: 1;
  councilType: CouncilType;
  challenge: string;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  roles: RoleRoundOneResult[];
  totals: RoundOneTotals;
};