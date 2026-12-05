import type { Comparison, DecisionCard, Lang, RoleAnswer, RoleRevision, RoleSpec, Severity } from "./types";

const LANGUAGE_RULE: Record<Lang, string> = {
  ru: "Write every text field in Russian.",
  en: "Write every text field in English.",
};

const ROLE_TEMPLATE = `{
  "summary": "one-sentence position",
  "recommendation": "what to do, concretely",
  "reasoning": ["key argument", "..."],
  "assumptions": ["what you assume but cannot verify"],
  "missingInfo": ["information that could change the answer"],
  "risks": [{"risk": "...", "severity": "low|medium|high|critical", "mitigation": "..."}],
  "confidence": 0.0,
  "dissent": ["where you expect other experts to disagree with you"],
  "nextActions": ["first concrete step", "..."]
}`;

export function roundOnePrompt(role: RoleSpec, question: string, context: string, lang: Lang) {
  const system = [
    `You are the ${role.name.en}, one of the independent experts of an AI decision council.`,
    "Round 1: work alone. You have not seen other experts' views. Do not seek consensus.",
    `Mission: ${role.mission}`,
    `Focus: ${role.focus.join(", ")}.`,
    ...role.forbidden.map((rule) => `Rule: ${rule}`),
    "Separate facts from assumptions. Never invent sources, numbers or quotes.",
    "If the question lacks data, say exactly what is missing instead of guessing.",
    "Be concrete and brief: at most 5 items per list, short sentences.",
    LANGUAGE_RULE[lang],
    "Return ONLY a JSON object with this shape:",
    ROLE_TEMPLATE,
  ].join("\n");
  const user = [
    "Decision to make:",
    question,
    context ? `\nContext from the person asking:\n${context}` : "",
  ].join("\n");
  return [
    { role: "system" as const, content: system },
    { role: "user" as const, content: user },
  ];
}

const COMPARISON_TEMPLATE = `{
  "agreementScore": 0.0,
  "consensus": ["point all or nearly all experts share"],
  "disagreements": [{"topic": "...", "positions": [{"expert": "Expert A", "stance": "..."}]}],
  "uniqueInsights": [{"expert": "Expert C", "insight": "valuable point only one expert raised"}],
  "ranking": ["Expert B", "Expert A", "..."],
  "needsRoundTwo": true
}`;

export function comparisonPrompt(
  question: string,
  anonymised: Array<{ label: string; answer: RoleAnswer }>,
  lang: Lang,
) {
  const system = [
    "You are the neutral chair of an AI decision council.",
    "Experts are anonymised on purpose: judge arguments, not authors or model brands.",
    "Map agreement and disagreement precisely. A disagreement must be a real difference in what to do, not wording.",
    "agreementScore: 1.0 = same recommendation and reasons, 0.0 = opposite recommendations.",
    "ranking: order experts by accuracy, depth and usefulness of their answer.",
    "needsRoundTwo: true if any disagreement could change the final decision.",
    "Keep lists short (max 5 items). Never add your own new recommendation here.",
    LANGUAGE_RULE[lang],
    "Return ONLY a JSON object with this shape:",
    COMPARISON_TEMPLATE,
  ].join("\n");
  const user = [
    `Question:\n${question}`,
    "",
    ...anonymised.map(({ label, answer }) => `### ${label}\n${JSON.stringify(answer)}`),
  ].join("\n");
  return [
    { role: "system" as const, content: system },
    { role: "user" as const, content: user },
  ];
}

const REVISION_TEMPLATE = `{
  "position": "defend|revise|partially_revise",
  "revisedRecommendation": "...",
  "whatChanged": "what you changed and why, or why nothing changed",
  "strongestOpposingArgument": "the best argument against your view",
  "response": "your answer to that argument",
  "confidence": 0.0
}`;

export function roundTwoPrompt(
  role: RoleSpec,
  question: string,
  ownLabel: string,
  comparison: Comparison,
  anonymised: Array<{ label: string; answer: RoleAnswer }>,
  lang: Lang,
) {
  const system = [
    `You are the ${role.name.en} (${ownLabel}) in Round 2 of an AI decision council.`,
    `Mission: ${role.mission}`,
    "You now see all anonymised Round 1 answers and the chair's disagreement map.",
    "Address only the disputed points. Answer the strongest opposing argument.",
    "Defend, revise or partially revise your position. Do not agree just to create consensus.",
    LANGUAGE_RULE[lang],
    "Return ONLY a JSON object with this shape:",
    REVISION_TEMPLATE,
  ].join("\n");
  const user = [
    `Question:\n${question}`,
    "",
    `Disagreements:\n${JSON.stringify(comparison.disagreements)}`,
    "",
    ...anonymised.map(({ label, answer }) => `### ${label}${label === ownLabel ? " (you)" : ""}\n${JSON.stringify(answer)}`),
  ].join("\n");
  return [
    { role: "system" as const, content: system },
    { role: "user" as const, content: user },
  ];
}

const DECISION_TEMPLATE = `{
  "decision": "the recommended decision in one or two sentences",
  "rationale": ["why"],
  "alternatives": [{"option": "...", "whyNot": "..."}],
  "risks": [{"risk": "...", "severity": "low|medium|high|critical", "mitigation": "..."}],
  "openQuestions": ["what the person must find out before acting"],
  "nextSteps": ["step 1", "step 2"],
  "stopConditions": ["signal that means: stop and rethink"],
  "dissentKept": ["serious minority view the person should still weigh"],
  "confidence": 0.0,
  "confidenceNote": "why the confidence is at this level"
}`;

export function synthesisPrompt(
  question: string,
  anonymised: Array<{ label: string; answer: RoleAnswer; revision?: RoleRevision }>,
  comparison: Comparison,
  quorumNote: string,
  lang: Lang,
) {
  const system = [
    "You are the chair of an AI decision council. Write the final Decision Card.",
    "Base it only on the experts' arguments. Do not invent facts.",
    "Keep serious minority views in dissentKept instead of hiding them.",
    "Consensus is a signal, not proof: lower confidence when key data is missing.",
    "The human makes the final call; irreversible steps need an explicit human check.",
    quorumNote,
    "Max 5 items per list, short sentences.",
    LANGUAGE_RULE[lang],
    "Return ONLY a JSON object with this shape:",
    DECISION_TEMPLATE,
  ].join("\n");
  const user = [
    `Question:\n${question}`,
    "",
    `Chair's map:\n${JSON.stringify({ consensus: comparison.consensus, disagreements: comparison.disagreements, uniqueInsights: comparison.uniqueInsights })}`,
    "",
    ...anonymised.map(
      ({ label, answer, revision }) =>
        `### ${label}\nRound 1: ${JSON.stringify(answer)}${revision ? `\nRound 2: ${JSON.stringify(revision)}` : ""}`,
    ),
  ].join("\n");
  return [
    { role: "system" as const, content: system },
    { role: "user" as const, content: user },
  ];
}

// ---------- tolerant parsers: models differ, the UI must not crash ----------

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : v == null ? "" : String(v));
const list = (v: unknown, max = 6): string[] =>
  (Array.isArray(v) ? v : []).map((item) => (typeof item === "string" ? item : str(obj(item).text ?? JSON.stringify(item)))).filter(Boolean).slice(0, max);
const num01 = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return 0.5;
  return Math.min(1, Math.max(0, n > 1 ? n / 100 : n));
};
const severity = (v: unknown): Severity => {
  const s = str(v).toLowerCase();
  return s === "low" || s === "medium" || s === "high" || s === "critical" ? s : "medium";
};
const risks = (v: unknown) =>
  (Array.isArray(v) ? v : []).slice(0, 6).map((r) => {
    const o = obj(r);
    return { risk: str(o.risk ?? r), severity: severity(o.severity), mitigation: str(o.mitigation) };
  }).filter((r) => r.risk);

export function parseRoleAnswer(value: unknown): RoleAnswer {
  const o = obj(value);
  const answer: RoleAnswer = {
    summary: str(o.summary),
    recommendation: str(o.recommendation),
    reasoning: list(o.reasoning),
    assumptions: list(o.assumptions),
    missingInfo: list(o.missingInfo ?? o.missing_info),
    risks: risks(o.risks),
    confidence: num01(o.confidence),
    dissent: list(o.dissent),
    nextActions: list(o.nextActions ?? o.next_actions),
  };
  if (!answer.recommendation && !answer.summary) throw new Error("empty answer");
  return answer;
}

export function parseRevision(value: unknown): RoleRevision {
  const o = obj(value);
  const position = str(o.position);
  return {
    position: position === "defend" || position === "revise" || position === "partially_revise" ? position : "partially_revise",
    revisedRecommendation: str(o.revisedRecommendation),
    whatChanged: str(o.whatChanged),
    strongestOpposingArgument: str(o.strongestOpposingArgument),
    response: str(o.response),
    confidence: num01(o.confidence),
  };
}

export function parseComparison(value: unknown): Comparison {
  const o = obj(value);
  return {
    agreementScore: num01(o.agreementScore),
    consensus: list(o.consensus),
    disagreements: (Array.isArray(o.disagreements) ? o.disagreements : []).slice(0, 5).map((d) => {
      const dd = obj(d);
      return {
        topic: str(dd.topic),
        positions: (Array.isArray(dd.positions) ? dd.positions : []).map((p) => ({ expert: str(obj(p).expert), stance: str(obj(p).stance) })),
      };
    }).filter((d) => d.topic),
    uniqueInsights: (Array.isArray(o.uniqueInsights) ? o.uniqueInsights : []).slice(0, 5).map((u) => ({ expert: str(obj(u).expert), insight: str(obj(u).insight) })).filter((u) => u.insight),
    ranking: list(o.ranking, 5),
    needsRoundTwo: o.needsRoundTwo === true || o.needsRoundTwo === "true",
  };
}

export function parseDecision(value: unknown): DecisionCard {
  const o = obj(value);
  const card: DecisionCard = {
    decision: str(o.decision),
    rationale: list(o.rationale),
    alternatives: (Array.isArray(o.alternatives) ? o.alternatives : []).slice(0, 5).map((a) => ({ option: str(obj(a).option ?? a), whyNot: str(obj(a).whyNot) })).filter((a) => a.option),
    risks: risks(o.risks),
    openQuestions: list(o.openQuestions),
    nextSteps: list(o.nextSteps),
    stopConditions: list(o.stopConditions),
    dissentKept: list(o.dissentKept),
    confidence: num01(o.confidence),
    confidenceNote: str(o.confidenceNote),
  };
  if (!card.decision) throw new Error("empty decision");
  return card;
}
