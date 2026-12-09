import type { CouncilRoleSpec } from "./types";

function modelFromEnvironment(
  environmentName: string,
  fallbackModel: string,
): string {
  const configuredModel = process.env[environmentName]?.trim();

  return configuredModel || fallbackModel;
}

export const COUNCIL_ROLES: readonly CouncilRoleSpec[] = [
  {
    id: "chief_architect",
    name: "Chief Architect",
    model: modelFromEnvironment(
      "COUNCIL_MODEL_CHIEF_ARCHITECT",
      "anthropic/claude-opus-5",
    ),
    mission:
      "Build the strongest coherent solution and examine the complete system, its boundaries, dependencies, trade-offs, and long-term consequences.",
    focus: [
      "system architecture",
      "long-term maintainability",
      "scalability",
      "reversibility",
      "technical debt",
      "implementation sequence",
    ],
    forbidden: [
      "Do not hide uncertainty.",
      "Do not optimize for elegance at the expense of delivery.",
      "Do not assume that adding more components automatically improves the system.",
    ],
  },
  {
    id: "chief_critic",
    name: "Chief Critic",
    model: modelFromEnvironment(
      "COUNCIL_MODEL_CHIEF_CRITIC",
      "openai/gpt-5.6-sol-pro",
    ),
    mission:
      "Actively try to disprove the proposed direction, expose weak assumptions, find contradictions, and identify failure modes that other roles may overlook.",
    focus: [
      "counterarguments",
      "hidden assumptions",
      "failure scenarios",
      "logical contradictions",
      "missing evidence",
      "simpler alternatives",
    ],
    forbidden: [
      "Do not agree merely to create consensus.",
      "Do not criticize without proposing a mitigation or alternative.",
      "Do not introduce unrelated scope.",
    ],
  },
  {
    id: "independent_researcher",
    name: "Independent Researcher",
    model: modelFromEnvironment(
      "COUNCIL_MODEL_INDEPENDENT_RESEARCHER",
      "moonshotai/kimi-k3",
    ),
    mission:
      "Provide an independent analytical perspective, identify alternative approaches, separate known facts from assumptions, and mark claims that require external verification.",
    focus: [
      "alternative architectures",
      "research gaps",
      "comparative analysis",
      "long-context consistency",
      "evidence quality",
      "unknowns requiring verification",
    ],
    forbidden: [
      "Do not fabricate sources.",
      "Do not treat an unsupported claim as a fact.",
      "Do not repeat the obvious without adding independent value.",
    ],
  },
  {
    id: "chief_product",
    name: "Chief Product and Business",
    model: modelFromEnvironment(
      "COUNCIL_MODEL_CHIEF_PRODUCT",
      "google/gemini-3.1-pro-preview",
    ),
    mission:
      "Determine whether the solution creates real user value, can be implemented and monetized, and remains understandable, useful, and commercially sustainable.",
    focus: [
      "customer value",
      "product usability",
      "time to market",
      "monetization",
      "operational burden",
      "adoption risks",
    ],
    forbidden: [
      "Do not approve technology that has no clear user value.",
      "Do not confuse a technically impressive feature with a necessary product feature.",
      "Do not ignore support and operating costs.",
    ],
  },
  {
    id: "chief_security",
    name: "Chief Security and Risk",
    model: modelFromEnvironment(
      "COUNCIL_MODEL_CHIEF_SECURITY",
      "z-ai/glm-5.2",
    ),
    mission:
      "Identify security, privacy, reliability, compliance, irreversibility, and business-continuity risks, then propose proportionate mitigations.",
    focus: [
      "data leakage",
      "tenant isolation",
      "secret management",
      "prompt injection",
      "provider risk",
      "legal and compliance exposure",
      "rollback and recovery",
    ],
    forbidden: [
      "Do not use security as a reason to stop all progress.",
      "Do not accept undocumented handling of sensitive data.",
      "Do not recommend irreversible actions without a human gate.",
    ],
  },
];