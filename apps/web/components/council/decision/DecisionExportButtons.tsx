"use client";

// "Скопировать решение" / "Скачать .md" (history-decision): after the council (DecisionReadyCard)
// and in an opened History case. Markdown comes from components/council/lib/decision-markdown.ts.
import { useState } from "react";

import type { FinalDecisionCard } from "@/components/ui/council/DecisionLifecyclePanel";
import {
  buildDecisionMarkdown,
  downloadDecisionMarkdown,
} from "@/components/council/lib/decision-markdown";

// Same look as the secondary button of DecisionReadyCard (min-h-12 = 48 px tap target).
const buttonClass =
  "inline-flex min-h-12 items-center justify-center rounded-xl border border-zinc-700 bg-zinc-950 px-6 py-3 text-sm font-semibold text-white transition hover:border-zinc-500";

export function decisionMarkdownMeta(card: FinalDecisionCard) {
  return {
    roundsUsed: card.execution.roundsUsed,
    costUsd: card.execution.providerCostUsd,
    confidencePercent: Math.round(card.confidence.value * 100),
  };
}

export function DecisionExportButtons({
  decisionCard,
}: {
  decisionCard: FinalDecisionCard;
}) {
  const [status, setStatus] = useState<{
    kind: "ok" | "error";
    text: string;
  } | null>(null);

  async function copyDecision() {
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("clipboard unavailable");
      }

      await navigator.clipboard.writeText(
        buildDecisionMarkdown(decisionCard, decisionMarkdownMeta(decisionCard)),
      );

      setStatus({ kind: "ok", text: "Скопировано" });
    } catch {
      setStatus({
        kind: "error",
        text: "Не удалось скопировать: браузер не дал доступ к буферу обмена. Скачайте .md.",
      });
    }
  }

  function downloadDecision() {
    try {
      downloadDecisionMarkdown(decisionCard, decisionMarkdownMeta(decisionCard));
      setStatus(null);
    } catch {
      setStatus({
        kind: "error",
        text: "Не удалось скачать файл. Попробуйте скопировать решение.",
      });
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => void copyDecision()}
          className={buttonClass}
        >
          Скопировать решение
        </button>

        <button
          type="button"
          onClick={downloadDecision}
          className={buttonClass}
        >
          Скачать .md
        </button>
      </div>

      <p
        role="status"
        aria-live="polite"
        data-testid="decision-export-status"
        className={
          status?.kind === "error"
            ? "text-sm text-amber-200"
            : "text-sm text-emerald-300"
        }
      >
        {status?.text}
      </p>
    </div>
  );
}
