// Type guards for API responses (moved 1:1 from app/page.tsx).
import type {
  ComparisonApiResponse,
  ComparisonRunningResponse,
  ComparisonSuccessResponse,
  CouncilApiResponse,
  CouncilIncompleteResponse,
  CouncilRunningResponse,
  CouncilSuccessResponse,
  FinalDecisionApiResponse,
  FinalDecisionRunningResponse,
  FinalDecisionSuccessResponse,
  RoundTwoApiResponse,
  RoundTwoIncompleteResponse,
  RoundTwoRunningResponse,
  RoundTwoSuccessResponse,
} from "@/components/council/types";

export function isCouncilSuccessResponse(
  value: CouncilApiResponse,
): value is CouncilSuccessResponse {
  return (
    "status" in value &&
    value.status ===
      "round_one_completed" &&
    "roundOne" in value
  );
}

export function isCouncilIncompleteResponse(
  value: CouncilApiResponse,
): value is CouncilIncompleteResponse {
  return (
    "status" in value &&
    value.status ===
      "round_one_incomplete"
  );
}

export function isComparisonSuccessResponse(
  value:
    ComparisonApiResponse,
): value is ComparisonSuccessResponse {
  return (
    "status" in value &&
    value.status ===
      "comparison_completed" &&
    "comparison" in value
  );
}

export function isComparisonRunningResponse(
  value:
    ComparisonApiResponse,
): value is ComparisonRunningResponse {
  return (
    "status" in value &&
    value.status ===
      "comparison_running"
  );
}

export function isRoundTwoSuccessResponse(
  value: RoundTwoApiResponse,
): value is RoundTwoSuccessResponse {
  return (
    "status" in value &&
    value.status ===
      "round_two_completed" &&
    "roundTwo" in value
  );
}

export function isRoundTwoIncompleteResponse(
  value: RoundTwoApiResponse,
): value is RoundTwoIncompleteResponse {
  return (
    "status" in value &&
    value.status ===
      "round_two_incomplete"
  );
}

export function isRoundTwoRunningResponse(
  value: RoundTwoApiResponse,
): value is RoundTwoRunningResponse {
  return (
    "status" in value &&
    value.status ===
      "round_two_running"
  );
}

export function isFinalDecisionSuccessResponse(
  value: FinalDecisionApiResponse,
): value is FinalDecisionSuccessResponse {
  return (
    "status" in value &&
    value.status ===
      "decision_completed" &&
    "decisionCard" in value
  );
}

export function isFinalDecisionRunningResponse(
  value: FinalDecisionApiResponse,
): value is FinalDecisionRunningResponse {
  return (
    "status" in value &&
    value.status ===
      "decision_running"
  );
}

export function isCouncilRunningResponse(
  value: CouncilApiResponse,
): value is CouncilRunningResponse {
  return (
    "status" in value &&
    value.status ===
      "round_one_running"
  );
}
