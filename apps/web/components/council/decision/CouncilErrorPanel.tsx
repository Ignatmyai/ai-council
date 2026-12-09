// Step 3: a council step failed (moved 1:1 from app/page.tsx; fix-ui added the optional
// `lead` sentence and the retry button for the comparison / Round 2 / final steps).
import type { CouncilWorkflow } from "@/components/council/use-council-workflow";

type CouncilErrorPanelProps = Pick<
  CouncilWorkflow,
  "resetDecisionResults"
> & {
  error: string;

  // What failed and what a retry will do, in plain words (shown above the reason).
  lead?: string;

  // Retry of the failed step; omitted when the API has no retry for it or it is blocked.
  retry?: {
    label: string;
    run: () => Promise<void>;
  };
};

export function CouncilErrorPanel({
  error,
  lead,
  retry,
  resetDecisionResults,
}: CouncilErrorPanelProps) {
  return (
    <div className="py-8">
      <div className="max-w-2xl">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-red-400">
          Исследование не завершено
        </p>

        <h2 className="mt-3 text-2xl font-semibold text-white">
          Не удалось получить
          итоговое решение
        </h2>

        {lead && (
          <p className="mt-4 text-sm leading-6 text-zinc-400">
            {lead}
          </p>
        )}

        <p className="mt-4 whitespace-pre-wrap text-sm leading-6 text-zinc-400">
          {lead ? `Причина: ${error}` : error}
        </p>

        <div className="mt-6 flex flex-wrap gap-3">
          {retry && (
            <button
              type="button"
              onClick={() =>
                void retry.run()
              }
              className="rounded-xl bg-white px-6 py-3 text-sm font-semibold text-black transition hover:bg-zinc-200"
            >
              {retry.label}
            </button>
          )}

          <button
            type="button"
            onClick={
              resetDecisionResults
            }
            className={
              retry
                ? "rounded-xl border border-zinc-700 bg-zinc-950 px-6 py-3 text-sm font-semibold text-white transition hover:border-zinc-500"
                : "rounded-xl bg-white px-6 py-3 text-sm font-semibold text-black transition hover:bg-zinc-200"
            }
          >
            Вернуться к брифу
          </button>
        </div>
      </div>
    </div>
  );
}
