// Shared types of the main screen (moved 1:1 from app/page.tsx).
import type { SemanticComparison } from "@/components/ui/council/SemanticComparisonPanel";
import type {
  FinalDecisionCard,
  RoundTwoResult,
} from "@/components/ui/council/DecisionLifecyclePanel";

export type CouncilType =
  | "architecture"
  | "business"
  | "security";

export type BriefRiskLevel =
  | "low"
  | "medium"
  | "high"
  | "critical";

export type CouncilBrief = {
  decision: string;
  context: string[];
  objectives: string[];
  constraints: string[];
  successCriteria: string[];
  knownFacts: string[];
  assumptions: string[];
  unknowns: string[];
  domains: string[];
  riskLevel: BriefRiskLevel;
  clarifyingQuestions: string[];
};

export type BriefBuilderResult = {
  briefId: string;

  status:
    | "brief_ready"
    | "needs_clarification";

  sourceText: string;
  brief: CouncilBrief;

  preparedBy: Array<{
    roleId: string;
    roleName: string;
    model: string;
  }>;

  telemetry: {
    durationMs: number;
    providerCostUsd: number;
    totalTokens: number;
  };
};

export type BriefBuilderErrorResponse = {
  error: string;

  failures?: Array<{
    roleId: string;
    roleName: string;
    model: string;
    error: string;
  }>;
};

export type ActiveCaseReference = {
  caseId: string;
  briefVersionId: string;
};

export type EvidenceStatus =
  | "supported"
  | "assumption"
  | "needs_verification";

export type RiskSeverity =
  | "low"
  | "medium"
  | "high"
  | "critical";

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
  privacyMode:
    | "zdr"
    | "no_collection_alpha";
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

export type RoleResult = {
  role: {
    id: string;
    name: string;
    requestedModel: string;
    usedModel: string;
  };
  decision: RoleDecision;
  telemetry: RoleTelemetry;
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
  roles: RoleResult[];
  totals: {
    rolesRequested: number;
    rolesCompleted: number;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    reasoningTokens: number;
    cachedTokens: number;
    costUsd: number;
  };
};

export type CouncilSuccessResponse = {
  sessionId: string;
  status: "round_one_completed";
  councilType: CouncilType;
  providerCostUsd: number;

  duplicateHit?: boolean;
  incrementalCostUsd?: number;

  roundOne: RoundOneResult;
};

export type CouncilFailure = {
  roleId: string;
  roleName: string;
  model: string;
  error: string;
};

export type CouncilErrorResponse = {
  error: string;
  failures?: CouncilFailure[];
  details?: string;
};

export type CouncilExecutionProgress = {
  councilId: string;

  status:
    | "created"
    | "running"
    | "incomplete"
    | "completed";

  rolesRequested: number;
  rolesCompleted: number;
  rolesFailed: number;
  rolesRunning: number;
  rolesPending: number;

  roles: Array<{
    roleId: string;
    roleName: string;
    requestedModel: string;

    status:
      | "pending"
      | "running"
      | "failed"
      | "completed";

    attempts: number;

    lastError: {
      category: string;
      message: string;
      occurredAt: string;
    } | null;
  }>;
};

export type CouncilIncompleteResponse = {
  sessionId: string;
  status: "round_one_incomplete";
  error: string;

  duplicateHit?: boolean;
  incrementalCostUsd?: number;

  execution:
    CouncilExecutionProgress | null;

  failures: CouncilFailure[];
};

export type CouncilRunningResponse = {
  sessionId: string;
  status: "round_one_running";
  error: string;

  duplicateHit: true;
  incrementalCostUsd: 0;

  execution:
    CouncilExecutionProgress | null;
};

export type CouncilApiResponse =
  | CouncilSuccessResponse
  | CouncilIncompleteResponse
  | CouncilRunningResponse
  | CouncilErrorResponse;

export type ExecutionReuseMeta = {
  duplicateHit: boolean;
  incrementalCostUsd: number;
};

export type ComparisonSuccessResponse = {
  status:
    "comparison_completed";

  councilId:
    string;

  duplicateHit?:
    boolean;

  incrementalCostUsd?:
    number;

  comparison:
    SemanticComparison;
};

export type ComparisonRunningResponse = {
  status:
    "comparison_running";

  councilId:
    string;

  duplicateHit:
    true;

  incrementalCostUsd:
    0;

  error:
    string;
};

export type ComparisonErrorResponse = {
  error:
    string;

  details?:
    string;
};

export type ComparisonApiResponse =
  | ComparisonSuccessResponse
  | ComparisonRunningResponse
  | ComparisonErrorResponse;

export type RoundTwoSuccessResponse = {
  status: "round_two_completed";
  councilId: string;

  duplicateHit?: boolean;
  incrementalCostUsd?: number;

  roundTwo: RoundTwoResult;
};

export type RoundTwoIncompleteResponse = {
  status: "round_two_incomplete";
  councilId: string;
  error: string;

  duplicateHit?: boolean;
  incrementalCostUsd?: number;

  execution:
    CouncilExecutionProgress | null;

  failures: CouncilFailure[];
};

export type RoundTwoRunningResponse = {
  status: "round_two_running";
  councilId: string;
  error: string;

  duplicateHit: true;
  incrementalCostUsd: 0;

  execution:
    CouncilExecutionProgress | null;
};

export type RoundTwoErrorResponse = {
  error: string;
  details?: string;
  failures?: CouncilFailure[];
};

export type RoundTwoApiResponse =
  | RoundTwoSuccessResponse
  | RoundTwoIncompleteResponse
  | RoundTwoRunningResponse
  | RoundTwoErrorResponse;

export type FinalDecisionSuccessResponse = {
  status: "decision_completed";
  councilId: string;

  duplicateHit?: boolean;
  incrementalCostUsd?: number;

  decisionCard: FinalDecisionCard;
};

export type FinalDecisionRunningResponse = {
  status: "decision_running";
  councilId: string;
  error: string;

  duplicateHit: true;
  incrementalCostUsd: 0;
};

export type FinalDecisionErrorResponse = {
  error: string;
  details?: string;
};

export type FinalDecisionApiResponse =
  | FinalDecisionSuccessResponse
  | FinalDecisionRunningResponse
  | FinalDecisionErrorResponse;
