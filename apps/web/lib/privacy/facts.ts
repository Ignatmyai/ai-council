// Facts shown on the page "Как это работает и конфиденциальность" (legal-min), read from the
// same code that does the work, so the page cannot drift from it: the mode, the lifetime of a
// visitor's working data, the spending caps and the model companies come from the engine itself.
// Read at request time (the page calls connection()), so env changes need a restart, not a rebuild.
import { spaceTtlMs } from "@/lib/byok/visitor-space";
import { councilMode, type CouncilMode } from "@/lib/byok/mode";
import { briefMaxBudgetUsd, getMaxBudgetUsd } from "@/lib/council/budget-guard";
import { chairModel } from "@/lib/council/final-synthesizer";
import { fallbackModelFor } from "@/lib/council/model-capabilities";
import { COUNCIL_ROLES } from "@/lib/council/registry";

// Model id prefix on OpenRouter -> company name shown to people. Unknown prefixes are shown as is.
const COMPANY_BY_PREFIX: Record<string, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  google: "Google",
  moonshotai: "Moonshot AI",
  "z-ai": "Z.ai",
};

// One council: 5 brief calls + 5 experts (round 1) + 1 comparison + 5 experts (round 2) + 1 chair.
// Retries and fallback models add calls (see lib/council/model-capabilities.ts).
export const MODEL_CALLS_PER_COUNCIL = COUNCIL_ROLES.length * 3 + 2;

export type PrivacyFacts = {
  mode: CouncilMode;
  ttlHours: number;
  councilBudgetUsd: number;
  briefBudgetUsd: number;
  expertCount: number;
  modelCalls: number;
  companies: string[];
};

// Every model the council may call with the default settings: the five experts (brief, rounds 1
// and 2), the chair, and their fallback models.
export function councilModels(): string[] {
  const models = new Set<string>();
  const queue = [...COUNCIL_ROLES.map((role) => role.model), chairModel()];

  while (queue.length > 0) {
    const model = queue.shift() as string;
    if (models.has(model)) continue;
    models.add(model);
    const fallback = fallbackModelFor(model);
    if (fallback) queue.push(fallback);
  }

  return [...models];
}

export function companyForModel(model: string): string {
  const prefix = model.split("/")[0] ?? model;
  return COMPANY_BY_PREFIX[prefix] ?? prefix;
}

export function privacyFacts(): PrivacyFacts {
  return {
    mode: councilMode(),
    ttlHours: Number((spaceTtlMs() / (60 * 60 * 1000)).toFixed(2)),
    councilBudgetUsd: getMaxBudgetUsd(),
    briefBudgetUsd: briefMaxBudgetUsd(),
    expertCount: COUNCIL_ROLES.length,
    modelCalls: MODEL_CALLS_PER_COUNCIL,
    companies: [...new Set(councilModels().map(companyForModel))],
  };
}
