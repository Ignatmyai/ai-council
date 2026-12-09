export interface CouncilModel {
  roleId: string;
  roleName: string;
  model: string;
}

export const COUNCIL_MODELS: CouncilModel[] = [
  {
    roleId: "chief-architect",
    roleName: "Chief Architect",
    model: "openai/gpt-5.6-sol-pro",
  },
  {
    roleId: "chief-critic",
    roleName: "Chief Critic",
    model: "anthropic/claude-opus-5",
  },
  {
    roleId: "independent-researcher",
    roleName: "Independent Researcher",
    model: "moonshotai/kimi-k3",
  },
  {
    roleId: "chief-product",
    roleName: "Chief Product & Business",
    model: "google/gemini-3.1-pro-preview",
  },
  {
    roleId: "chief-security",
    roleName: "Chief Security & Risk",
    model: "z-ai/glm-5.2",
  },
];
