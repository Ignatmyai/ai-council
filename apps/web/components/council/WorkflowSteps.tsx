// Step indicator "Задача / Бриф / Решение" (moved 1:1 from app/page.tsx).
import type { CouncilWorkflow } from "@/components/council/use-council-workflow";

const workflowSteps = [
  {
    number: 1,
    label: "Задача",
  },
  {
    number: 2,
    label: "Бриф",
  },
  {
    number: 3,
    label: "Решение",
  },
] as const;

type WorkflowStepsProps = Pick<
  CouncilWorkflow,
  "workflowStep"
>;

export function WorkflowSteps({
  workflowStep,
}: WorkflowStepsProps) {
  return (
    <div
      aria-label="Этапы подготовки решения"
      className="border-b border-zinc-800 bg-zinc-950/70 p-3 sm:p-4"
    >
      <div className="grid grid-cols-3 gap-2">
        {workflowSteps.map(
          (step) => {
            const completed =
              workflowStep >
              step.number;

            const current =
              workflowStep ===
              step.number;

            return (
              <div
                key={step.number}
                aria-current={
                  current
                    ? "step"
                    : undefined
                }
                className={`flex min-w-0 items-center gap-2 rounded-xl px-3 py-3 transition sm:gap-3 sm:px-4 ${
                  current
                    ? "bg-white text-black"
                    : completed
                      ? "bg-zinc-800 text-white"
                      : "text-zinc-600"
                }`}
              >
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                    current
                      ? "bg-black text-white"
                      : completed
                        ? "bg-white text-black"
                        : "border border-zinc-800 bg-zinc-950"
                  }`}
                >
                  {completed
                    ? "✓"
                    : step.number}
                </span>

                <span className="truncate text-xs font-semibold sm:text-sm">
                  {step.label}
                </span>
              </div>
            );
          },
        )}
      </div>
    </div>
  );
}
