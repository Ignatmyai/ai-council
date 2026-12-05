import { BudgetGuard, loadPrices } from "./budget";
import { BudgetExceeded, callJson } from "./openrouter";
import { comparisonPrompt, parseComparison, parseDecision, parseRevision, parseRoleAnswer, roundOnePrompt, roundTwoPrompt, synthesisPrompt } from "./prompts";
import { CHAIR_FALLBACK, chairModel, rolesForMode, ROUND_TWO_THRESHOLD } from "./roles";
import type { Comparison, CouncilEvent, CouncilRequest, RoleAnswer, RoleId, RoleRevision, RoleSpec, Usage } from "./types";

const ROLE_MAX_TOKENS = 1800;
const CHAIR_MAX_TOKENS = 2200;
const ROLE_TIMEOUT_MS = 120_000;
const CHAIR_TIMEOUT_MS = 150_000;
const LABELS = ["Expert A", "Expert B", "Expert C", "Expert D", "Expert E"];

function shuffle<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function reasonOf(error: unknown): string {
  if (error instanceof BudgetExceeded) return "budget";
  return error instanceof Error ? error.message.slice(0, 200) : "unknown error";
}

/**
 * Runs one council session and reports every step through `emit`.
 *
 * Round 1   — every expert answers alone, in parallel.
 * Quorum    — 5/5 full, 4/5 or 3/5 degraded (disclosed), fewer = stop, no card.
 * Compare   — the chair maps consensus / disagreement on ANONYMISED answers.
 * Round 2   — only in «Консилиум» and only if experts really disagree.
 * Synthesis — the chair writes one Decision Card, keeping minority views.
 */
export async function runCouncil(
  request: CouncilRequest,
  apiKey: string,
  emit: (event: CouncilEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const started = Date.now();
  const roles = rolesForMode(request.mode);
  const budget = new BudgetGuard(request.budgetUsd, await loadPrices());
  let calls = 0;
  let tokens = 0;

  const track = (usage: Usage | null) => {
    if (!usage) return;
    calls += 1;
    tokens += usage.promptTokens + usage.completionTokens;
    emit({ type: "budget", spentUsd: budget.spentUsd, limitUsd: budget.limitUsd });
  };

  emit({
    type: "start",
    sessionId: crypto.randomUUID(),
    mode: request.mode,
    roles: roles.map((r) => ({ id: r.id, model: r.model })),
    budgetUsd: request.budgetUsd,
    demo: false,
  });

  // Keep money aside for the chair (comparison + Decision Card) before any expert
  // starts, so a session never ends with five answers and no decision.
  const chairText = "x".repeat(roles.length * 6000) + request.question;
  const chairHold = budget.reserve(chairModel(), chairText, CHAIR_MAX_TOKENS * 2);
  if (!chairHold) {
    emit({ type: "error", message: "budget_too_small" });
    emit({ type: "done", totals: { costUsd: 0, durationMs: Date.now() - started, tokens, calls } });
    return;
  }

  // ---------------- Round 1 ----------------
  emit({ type: "stage", stage: "round_one" });
  const labelFor = new Map<RoleId, string>();
  shuffle(roles).forEach((role, index) => labelFor.set(role.id, LABELS[index]));

  const answers = new Map<RoleId, RoleAnswer>();
  await Promise.all(
    roles.map(async (role) => {
      emit({ type: "role_start", round: 1, roleId: role.id, model: role.model });
      try {
        const { json, usage } = await callJson({
          apiKey,
          model: role.model,
          fallback: role.fallback,
          messages: roundOnePrompt(role, request.question, request.context ?? "", request.lang),
          maxTokens: ROLE_MAX_TOKENS,
          timeoutMs: ROLE_TIMEOUT_MS,
          budget,
          signal,
        });
        const answer = parseRoleAnswer(json);
        answers.set(role.id, answer);
        track(usage);
        emit({ type: "role_done", round: 1, roleId: role.id, label: labelFor.get(role.id)!, answer, usage });
      } catch (error) {
        emit({ type: "role_failed", round: 1, roleId: role.id, reason: reasonOf(error) });
      }
    }),
  );

  const completed = answers.size;
  const minimum = Math.min(3, roles.length);
  const quorum = completed === roles.length ? "full" : completed >= minimum ? "degraded" : "failed";
  emit({ type: "quorum", quorum, completed, requested: roles.length });
  budget.release(chairHold);
  if (quorum === "failed") {
    emit({ type: "error", message: "quorum" });
    emit({ type: "done", totals: { costUsd: budget.spentUsd, durationMs: Date.now() - started, tokens, calls } });
    return;
  }

  const answered = roles.filter((r) => answers.has(r.id));
  const anonymised = shuffle(answered).map((role) => ({
    role,
    label: labelFor.get(role.id)!,
    answer: answers.get(role.id)!,
  }));
  const labels: Record<string, RoleId> = Object.fromEntries(anonymised.map((a) => [a.label, a.role.id]));

  // ---------------- Comparison ----------------
  emit({ type: "stage", stage: "comparison" });
  let comparison: Comparison = {
    agreementScore: 0.5,
    consensus: [],
    disagreements: [],
    uniqueInsights: [],
    ranking: [],
    needsRoundTwo: true,
  };
  let comparisonUsage: Usage | null = null;
  try {
    const { json, usage } = await callJson({
      apiKey,
      model: chairModel(),
      fallback: CHAIR_FALLBACK,
      messages: comparisonPrompt(request.question, anonymised, request.lang),
      maxTokens: CHAIR_MAX_TOKENS,
      timeoutMs: CHAIR_TIMEOUT_MS,
      budget,
      signal,
    });
    comparison = parseComparison(json);
    comparisonUsage = usage;
    track(usage);
  } catch {
    // The map is a helper, not a gate: synthesis still works from the raw answers.
  }

  const disagree =
    (comparison.needsRoundTwo || comparison.agreementScore < ROUND_TWO_THRESHOLD) &&
    comparison.disagreements.length > 0;
  // Round 2 only if the money for it AND for the final card is still there.
  const debateText = JSON.stringify(anonymised.map((a) => a.answer)) + JSON.stringify(comparison);
  const debateWorst =
    anonymised.reduce((sum, a) => sum + budget.worstCase(a.role.model, debateText, 1200), 0) +
    budget.worstCase(chairModel(), debateText + debateText, CHAIR_MAX_TOKENS);
  let skipReason: "mode" | "agreement" | "budget" | null = null;
  if (request.mode !== "consilium") skipReason = "mode";
  else if (!disagree) skipReason = "agreement";
  else if (budget.spentUsd + debateWorst > budget.limitUsd) skipReason = "budget";
  const wantRoundTwo = skipReason === null;
  emit({ type: "comparison", comparison, labels, usage: comparisonUsage, skippedRoundTwo: skipReason });

  // ---------------- Round 2 (only when it can change the decision) ----------------
  const revisions = new Map<RoleId, RoleRevision>();
  if (wantRoundTwo) {
    emit({ type: "stage", stage: "round_two" });
    const plain = anonymised.map(({ label, answer }) => ({ label, answer }));
    await Promise.all(
      anonymised.map(async ({ role, label }: { role: RoleSpec; label: string }) => {
        emit({ type: "role_start", round: 2, roleId: role.id, model: role.model });
        try {
          const { json, usage } = await callJson({
            apiKey,
            model: role.model,
            fallback: role.fallback,
            messages: roundTwoPrompt(role, request.question, label, comparison, plain, request.lang),
            maxTokens: 1200,
            timeoutMs: ROLE_TIMEOUT_MS,
            budget,
            signal,
          });
          const revision = parseRevision(json);
          revisions.set(role.id, revision);
          track(usage);
          emit({ type: "role_revised", round: 2, roleId: role.id, revision, usage });
        } catch (error) {
          emit({ type: "role_failed", round: 2, roleId: role.id, reason: reasonOf(error) });
        }
      }),
    );
  }

  // ---------------- Synthesis ----------------
  emit({ type: "stage", stage: "synthesis" });
  const quorumNote =
    quorum === "degraded"
      ? `Only ${completed} of ${roles.length} experts answered. Say so in confidenceNote and lower confidence accordingly.`
      : "All experts answered.";
  try {
    const { json, usage } = await callJson({
      apiKey,
      model: chairModel(),
      fallback: CHAIR_FALLBACK,
      messages: synthesisPrompt(
        request.question,
        anonymised.map(({ role, label, answer }) => ({ label, answer, revision: revisions.get(role.id) })),
        comparison,
        quorumNote,
        request.lang,
      ),
      maxTokens: CHAIR_MAX_TOKENS,
      timeoutMs: CHAIR_TIMEOUT_MS,
      budget,
      signal,
    });
    track(usage);
    emit({ type: "decision", card: parseDecision(json), usage });
  } catch (error) {
    emit({ type: "error", message: reasonOf(error) === "budget" ? "budget" : "synthesis" });
  }

  emit({ type: "stage", stage: "done" });
  emit({ type: "done", totals: { costUsd: budget.spentUsd, durationMs: Date.now() - started, tokens, calls } });
}
