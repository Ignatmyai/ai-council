import type { Mode, RoleId, RoleSpec } from "./types";

function env(name: string, fallback: string): string {
  const value = typeof process !== "undefined" && process.env ? process.env[name]?.trim() : undefined;
  return value || fallback;
}

/**
 * Five fixed roles. A role is a job, not a model: any OpenRouter model can
 * fill it (override with COUNCIL_MODEL_* env vars). Each role has a fallback
 * of the same capability tier, used once if the primary times out or fails.
 */
export function councilRoles(): RoleSpec[] {
  return [
    {
      id: "architect",
      name: { ru: "Главный архитектор", en: "Chief Architect" },
      short: { ru: "Архитектор", en: "Architect" },
      model: env("COUNCIL_MODEL_ARCHITECT", "anthropic/claude-opus-5"),
      fallback: "openai/gpt-4.1",
      mission:
        "Build the strongest coherent solution and examine the complete system: boundaries, dependencies, trade-offs and long-term consequences.",
      focus: ["system design", "long-term maintainability", "reversibility", "implementation sequence", "hidden complexity"],
      forbidden: [
        "Do not hide uncertainty.",
        "Do not optimise for elegance at the expense of delivery.",
        "Do not assume more components make a system better.",
      ],
    },
    {
      id: "critic",
      name: { ru: "Главный критик", en: "Chief Critic" },
      short: { ru: "Критик", en: "Critic" },
      model: env("COUNCIL_MODEL_CRITIC", "openai/gpt-5.6-sol-pro"),
      fallback: "openai/gpt-4o",
      mission:
        "Actively try to disprove the obvious direction: expose weak assumptions, contradictions and failure modes the others may overlook.",
      focus: ["counter-arguments", "hidden assumptions", "failure scenarios", "missing evidence", "simpler alternatives"],
      forbidden: [
        "Do not agree merely to create consensus.",
        "Do not criticise without proposing a mitigation or alternative.",
        "Do not introduce unrelated scope.",
      ],
    },
    {
      id: "researcher",
      name: { ru: "Независимый исследователь", en: "Independent Researcher" },
      short: { ru: "Исследователь", en: "Researcher" },
      model: env("COUNCIL_MODEL_RESEARCHER", "moonshotai/kimi-k3"),
      fallback: "google/gemini-2.5-pro",
      mission:
        "Give an independent analytical view: alternative approaches, known facts versus assumptions, and claims that need external verification.",
      focus: ["alternatives", "evidence quality", "comparable cases", "unknowns that need checking"],
      forbidden: [
        "Do not fabricate sources or numbers.",
        "Do not treat an unsupported claim as a fact.",
        "Do not repeat the obvious without adding value.",
      ],
    },
    {
      id: "product",
      name: { ru: "Продукт и бизнес", en: "Product & Business" },
      short: { ru: "Бизнес", en: "Business" },
      model: env("COUNCIL_MODEL_PRODUCT", "google/gemini-3.1-pro-preview"),
      fallback: "google/gemini-2.5-pro",
      mission:
        "Decide whether the option creates real value for people, can be delivered and paid for, and stays understandable and sustainable.",
      focus: ["customer value", "time to market", "money and unit economics", "operating burden", "adoption risk"],
      forbidden: [
        "Do not approve something with no clear value.",
        "Do not confuse impressive with necessary.",
        "Do not ignore support and running costs.",
      ],
    },
    {
      id: "security",
      name: { ru: "Безопасность и риски", en: "Security & Risk" },
      short: { ru: "Риски", en: "Risk" },
      model: env("COUNCIL_MODEL_SECURITY", "z-ai/glm-5.2"),
      fallback: "google/gemini-2.5-flash",
      mission:
        "Find security, privacy, legal, reliability and irreversibility risks, and propose proportionate mitigations.",
      focus: ["data and privacy", "legal and compliance exposure", "irreversible steps", "vendor and provider risk", "rollback and recovery"],
      forbidden: [
        "Do not use risk as a reason to stop all progress.",
        "Do not accept undocumented handling of sensitive data.",
        "Do not recommend irreversible actions without a human decision point.",
      ],
    },
  ];
}

/** «Консультация» = 3 experts, one round. «Консилиум» = 5 experts, debate round when they disagree. */
export function rolesForMode(mode: Mode): RoleSpec[] {
  const all = councilRoles();
  if (mode === "consilium") return all;
  const pick: RoleId[] = ["architect", "critic", "product"];
  return all.filter((role) => pick.includes(role.id));
}

export function chairModel(): string {
  return env("COUNCIL_MODEL_CHAIR", "google/gemini-2.5-pro");
}

export const CHAIR_FALLBACK = "google/gemini-2.5-flash";

/** Disagreement threshold: below this agreement score the Consilium runs Round 2. */
export const ROUND_TWO_THRESHOLD = 0.8;

/** Client-safe display data (no env access). */
export const ROLE_META: Record<RoleId, { name: Record<"ru" | "en", string>; short: Record<"ru" | "en", string>; glyph: string }> = {
  architect: { name: { ru: "Главный архитектор", en: "Chief Architect" }, short: { ru: "Архитектор", en: "Architect" }, glyph: "A" },
  critic: { name: { ru: "Главный критик", en: "Chief Critic" }, short: { ru: "Критик", en: "Critic" }, glyph: "К" },
  researcher: { name: { ru: "Независимый исследователь", en: "Independent Researcher" }, short: { ru: "Исследователь", en: "Researcher" }, glyph: "И" },
  product: { name: { ru: "Продукт и бизнес", en: "Product & Business" }, short: { ru: "Бизнес", en: "Business" }, glyph: "Б" },
  security: { name: { ru: "Безопасность и риски", en: "Security & Risk" }, short: { ru: "Риски", en: "Risk" }, glyph: "Р" },
};
