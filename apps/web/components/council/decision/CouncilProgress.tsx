// Step 3: progress screen while the Council works (moved 1:1 from app/page.tsx).
// KNOWN DEFECT: finalError is not shown here, so a failed final step
// leaves this progress screen forever.
import type { CouncilWorkflow } from "@/components/council/use-council-workflow";
import { useElapsed } from "@/components/council/lib/use-elapsed";
import { formatElapsed } from "@/lib/cases/run-metrics";

type CouncilProgressProps = Pick<
  CouncilWorkflow,
  "councilStageLabel"
> &
  Partial<
    Pick<
      CouncilWorkflow,
      "councilStageNumber" | "councilStartedAt"
    >
  >;

export function CouncilProgress({
  councilStageLabel,
  councilStageNumber,
  councilStartedAt = null,
}: CouncilProgressProps) {
  // speed-visible: "Этап N из 4 · прошло 0:42", ticking in the browser.
  const elapsed = useElapsed(councilStartedAt);

  return (
    <div className="py-12 text-center">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-zinc-700 bg-zinc-950">
        <span className="h-3 w-3 animate-pulse rounded-full bg-white" />
      </div>

      {councilStageNumber && (
        <p
          data-testid="council-stage"
          className="mt-6 text-xs font-semibold uppercase tracking-[0.18em] text-zinc-500"
        >
          Этап {councilStageNumber} из 4
          {elapsed !== null && (
            <span data-testid="council-elapsed">
              {" "}· прошло {formatElapsed(elapsed)}
            </span>
          )}
        </p>
      )}

      <h2 className={`${councilStageNumber ? "mt-3" : "mt-6"} text-2xl font-semibold text-white`}>
        {councilStageLabel}
      </h2>

      <p className="mx-auto mt-3 max-w-lg text-sm leading-6 text-zinc-400">
        Пять экспертов проводят
        глубокое исследование в двух
        раундах. Итоговое решение
        появится здесь автоматически.
      </p>

      <div className="mx-auto mt-8 h-1.5 max-w-md overflow-hidden rounded-full bg-zinc-800">
        <div className="h-full w-1/3 animate-pulse rounded-full bg-white" />
      </div>
    </div>
  );
}
