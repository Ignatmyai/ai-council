// Decision Card -> Markdown (moved 1:1 from app/page.tsx).
// Used by DecisionExportButtons ("Скопировать решение" / "Скачать .md", history-decision).
// ru-texts: headings in Russian; the "Generated: <ISO>" line is now "Дата: <ru-RU date>".
import type { FinalDecisionCard } from "@/components/ui/council/DecisionLifecyclePanel";
import { severityLabel } from "@/components/council/lib/role-labels";
import { ROUND_TWO_SKIPPED_NOTE } from "@/lib/council/round-two-skip";

export const DECISION_DATE_PREFIX = "Дата: ";

function formatDecisionDate(date: Date): string {
  return new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function buildDecisionMarkdown(
  card: FinalDecisionCard,
  meta: { roundsUsed: number; costUsd: number; confidencePercent: number },
): string {
  const lines: string[] = [];

  lines.push("# MY AI Council — итоговое решение");
  lines.push("");
  lines.push(`${DECISION_DATE_PREFIX}${formatDecisionDate(new Date())}`);
  lines.push(`Раундов: ${meta.roundsUsed} | Уверенность: ${meta.confidencePercent}% | Стоимость: $${meta.costUsd.toFixed(4)}`);
  if (card.roundTwoSkipped) {
    lines.push(ROUND_TWO_SKIPPED_NOTE);
  }
  lines.push("");
  lines.push("## Рекомендация");
  lines.push("");
  lines.push(card.recommendation.summary ?? "");
  lines.push("");
  if (card.recommendation.rationale?.length) {
    for (const r of card.recommendation.rationale) {
      lines.push(`- ${r}`);
    }
    lines.push("");
  }

  if (card.risks?.length) {
    lines.push("## Риски");
    lines.push("");
    for (const risk of card.risks) {
      lines.push(`- **${risk.risk}** (${severityLabel(risk.severity)}) — ${risk.mitigation}`);
    }
    lines.push("");
  }

  if (card.remainingDissent?.length) {
    lines.push("## Оставшиеся разногласия");
    lines.push("");
    for (const d of card.remainingDissent) {
      lines.push(`### ${d.topic}`);
      for (const pos of d.positions) {
        lines.push(`- ${pos}`);
      }
      lines.push(`Влияние: ${d.impact}`);
      lines.push("");
    }
  }

  if (card.nextActions?.length) {
    lines.push("## Следующие шаги");
    lines.push("");
    card.nextActions.forEach((step, i) => {
      lines.push(`${i + 1}. ${step}`);
    });
    lines.push("");
  }

  if (card.humanReview?.reason) {
    lines.push("## Нужна проверка человеком");
    lines.push("");
    lines.push(card.humanReview.reason);
    lines.push("");
  }

  return lines.join("\n");
}

export function downloadDecisionMarkdown(
  card: FinalDecisionCard,
  meta: { roundsUsed: number; costUsd: number; confidencePercent: number },
): void {
  const markdown = buildDecisionMarkdown(card, meta);
  const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `council-decision-${Date.now()}.md`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
