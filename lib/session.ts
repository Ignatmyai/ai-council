import type { Comparison, CouncilEvent, DecisionCard, Lang, Mode, Quorum, RoleAnswer, RoleId, RoleRevision, Stage, Usage } from "./types";

export type RoleState = {
  id: RoleId;
  model: string;
  status: "waiting" | "thinking" | "done" | "failed";
  label?: string;
  answer?: RoleAnswer;
  usage?: Usage;
  failure?: string;
  round2?: "thinking" | "done" | "failed";
  revision?: RoleRevision;
};

export type SessionState = {
  id: string;
  createdAt: number;
  question: string;
  context: string;
  mode: Mode;
  lang: Lang;
  demo: boolean;
  stage: Stage | "idle";
  roles: RoleState[];
  quorum?: { quorum: Quorum; completed: number; requested: number };
  comparison?: Comparison;
  labels?: Record<string, RoleId>;
  roundTwoSkipped?: "mode" | "agreement" | "budget" | null;
  card?: DecisionCard;
  spentUsd: number;
  limitUsd: number;
  error?: string;
  totals?: { costUsd: number; durationMs: number; tokens: number; calls: number };
  finished: boolean;
};

export function emptySession(question: string, context: string, mode: Mode, lang: Lang, limitUsd: number): SessionState {
  return {
    id: `s-${Date.now()}`,
    createdAt: Date.now(),
    question,
    context,
    mode,
    lang,
    demo: false,
    stage: "idle",
    roles: [],
    spentUsd: 0,
    limitUsd,
    finished: false,
  };
}

export function reduce(state: SessionState, event: CouncilEvent): SessionState {
  const patchRole = (id: RoleId, patch: Partial<RoleState>) => ({
    ...state,
    roles: state.roles.map((r) => (r.id === id ? { ...r, ...patch } : r)),
  });
  switch (event.type) {
    case "start":
      return {
        ...state,
        demo: event.demo,
        mode: event.mode,
        limitUsd: event.budgetUsd,
        roles: event.roles.map((r) => ({ id: r.id, model: r.model, status: "waiting" })),
      };
    case "stage":
      return { ...state, stage: event.stage };
    case "role_start":
      return event.round === 1 ? patchRole(event.roleId, { status: "thinking" }) : patchRole(event.roleId, { round2: "thinking" });
    case "role_done":
      return patchRole(event.roleId, { status: "done", answer: event.answer, usage: event.usage, label: event.label, model: event.usage.model });
    case "role_revised":
      return patchRole(event.roleId, { round2: "done", revision: event.revision });
    case "role_failed":
      return event.round === 1
        ? patchRole(event.roleId, { status: "failed", failure: event.reason })
        : patchRole(event.roleId, { round2: "failed" });
    case "quorum":
      return { ...state, quorum: { quorum: event.quorum, completed: event.completed, requested: event.requested } };
    case "comparison":
      return { ...state, comparison: event.comparison, labels: event.labels, roundTwoSkipped: event.skippedRoundTwo };
    case "decision":
      return { ...state, card: event.card };
    case "budget":
      return { ...state, spentUsd: event.spentUsd, limitUsd: event.limitUsd };
    case "error":
      return { ...state, error: event.message };
    case "done":
      return { ...state, totals: event.totals, finished: true, stage: "done" };
    default:
      return state;
  }
}

export function toMarkdown(state: SessionState, roleName: (id: RoleId) => string): string {
  const lines: string[] = [];
  const card = state.card;
  lines.push(`# ${state.lang === "ru" ? "Карточка решения" : "Decision Card"}`, "", `> ${state.question}`, "");
  if (card) {
    lines.push(`**${card.decision}**`, "", `${state.lang === "ru" ? "Уверенность" : "Confidence"}: ${Math.round(card.confidence * 100)}% — ${card.confidenceNote}`, "");
    const section = (title: string, items: string[]) => {
      if (!items.length) return;
      lines.push(`## ${title}`, ...items.map((i) => `- ${i}`), "");
    };
    const ru = state.lang === "ru";
    section(ru ? "Почему" : "Why", card.rationale);
    section(ru ? "Следующие шаги" : "Next steps", card.nextSteps);
    section(ru ? "Риски" : "Risks", card.risks.map((r) => `[${r.severity}] ${r.risk} → ${r.mitigation}`));
    section(ru ? "Когда остановиться" : "Stop if", card.stopConditions);
    section(ru ? "Выяснить до действий" : "Find out before acting", card.openQuestions);
    section(ru ? "Особое мнение" : "Minority view", card.dissentKept);
    section(ru ? "Отвергнутые варианты" : "Rejected options", card.alternatives.map((a) => `${a.option} — ${a.whyNot}`));
  }
  lines.push(`## ${state.lang === "ru" ? "Эксперты" : "Experts"}`);
  for (const role of state.roles) {
    if (role.answer) lines.push(`- **${roleName(role.id)}** (${role.model}): ${role.answer.recommendation}`);
  }
  if (state.totals) {
    lines.push("", `_$${state.totals.costUsd.toFixed(3)} · ${Math.round(state.totals.durationMs / 1000)} s · ${state.totals.calls} calls · MY AI Council_`);
  }
  return lines.join("\n");
}
