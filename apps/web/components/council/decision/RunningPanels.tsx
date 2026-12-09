// Step 3: "already running" screens for a duplicate request (moved 1:1 from app/page.tsx).
import type {
  CouncilRunningResponse,
  RoundTwoRunningResponse,
} from "@/components/council/types";
import type { CouncilWorkflow } from "@/components/council/use-council-workflow";

type RoundOneRunningPanelProps = Pick<
  CouncilWorkflow,
  "startCouncil"
> & {
  roundOneRunning: CouncilRunningResponse;
};

export function RoundOneRunningPanel({
  roundOneRunning,
  startCouncil,
}: RoundOneRunningPanelProps) {
  return (
    <div className="space-y-7 py-4">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-blue-400">
          Анализ уже выполняется
        </p>

        <h2 className="mt-3 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
          Такое же заседание совета уже запущено
        </h2>

        <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">
          Второй платный запуск не создан.
          Дополнительная стоимость этого
          запроса — $0. Готовые результаты
          будут использованы автоматически.
        </p>
      </div>

      <div className="rounded-2xl border border-blue-500/20 bg-blue-500/5 p-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-blue-100">
              Выполнено экспертов
            </p>

            <p className="mt-2 text-3xl font-semibold text-white">
              {
                roundOneRunning
                  .execution
                  ?.rolesCompleted ??
                0
              }
              /
              {
                roundOneRunning
                  .execution
                  ?.rolesRequested ??
                5
              }
            </p>
          </div>

          <span className="rounded-full border border-blue-500/20 bg-blue-500/10 px-3 py-1 text-xs text-blue-200">
            В процессе
          </span>
        </div>
      </div>

      <div className="flex justify-end border-t border-zinc-800 pt-6">
        <button
          type="button"
          onClick={() =>
            void startCouncil()
          }
          className="inline-flex min-h-12 items-center justify-center rounded-xl bg-white px-7 py-3 text-sm font-semibold text-black transition hover:bg-zinc-200"
        >
          Проверить готовность →
        </button>
      </div>
    </div>
  );
}

type ComparisonRunningPanelProps = Pick<
  CouncilWorkflow,
  "comparing" | "resumeSemanticComparison"
>;

export function ComparisonRunningPanel({
  comparing,
  resumeSemanticComparison,
}: ComparisonRunningPanelProps) {
  return (
    <div className="space-y-7 py-4">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-blue-400">
          Сравнение уже выполняется
        </p>

        <h2 className="mt-3 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
          Карта согласия экспертов уже формируется
        </h2>

        <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">
          Второе платное сравнение не
          запущено. Дополнительная стоимость
          этого этапа — $0. Готовый результат
          будет загружен из сохранённого
          выполнения.
        </p>
      </div>

      <div className="rounded-2xl border border-blue-500/20 bg-blue-500/5 p-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-blue-100">
              Сравнение заключений
            </p>

            <p className="mt-2 text-sm leading-6 text-blue-200/70">
              Сопоставляем выводы, риски
              и разногласия пяти экспертов.
            </p>
          </div>

          <span className="rounded-full border border-blue-500/20 bg-blue-500/10 px-3 py-1 text-xs text-blue-200">
            В процессе
          </span>
        </div>
      </div>

      <div className="flex justify-end border-t border-zinc-800 pt-6">
        <button
          type="button"
          disabled={
            comparing
          }
          onClick={() =>
            void resumeSemanticComparison()
          }
          className="inline-flex min-h-12 items-center justify-center rounded-xl bg-white px-7 py-3 text-sm font-semibold text-black transition hover:bg-zinc-200 disabled:cursor-wait disabled:opacity-60"
        >
          {comparing
            ? "Проверяем…"
            : "Проверить готовность →"}
        </button>
      </div>
    </div>
  );
}

type RoundTwoRunningPanelProps = Pick<
  CouncilWorkflow,
  "roundTwoLoading" | "resumeRoundTwoExecution"
> & {
  roundTwoRunning: RoundTwoRunningResponse;
};

export function RoundTwoRunningPanel({
  roundTwoRunning,
  roundTwoLoading,
  resumeRoundTwoExecution,
}: RoundTwoRunningPanelProps) {
  return (
    <div className="space-y-7 py-4">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-blue-400">
          Второй раунд уже выполняется
        </p>

        <h2 className="mt-3 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
          Такой же пересмотр экспертов уже запущен
        </h2>

        <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">
          Второй платный запуск не создан.
          Дополнительная стоимость этого
          этапа — $0. Совет автоматически
          проверяет готовность сохранённого
          выполнения.
        </p>
      </div>

      <div className="rounded-2xl border border-blue-500/20 bg-blue-500/5 p-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-blue-100">
              Пересмотр завершили
            </p>

            <p className="mt-2 text-3xl font-semibold text-white">
              {
                roundTwoRunning
                  .execution
                  ?.rolesCompleted ??
                0
              }
              /
              {
                roundTwoRunning
                  .execution
                  ?.rolesRequested ??
                5
              }
            </p>
          </div>

          <span className="rounded-full border border-blue-500/20 bg-blue-500/10 px-3 py-1 text-xs text-blue-200">
            В процессе
          </span>
        </div>
      </div>

      <div className="flex justify-end border-t border-zinc-800 pt-6">
        <button
          type="button"
          disabled={
            roundTwoLoading
          }
          onClick={() =>
            void resumeRoundTwoExecution()
          }
          className="inline-flex min-h-12 items-center justify-center rounded-xl bg-white px-7 py-3 text-sm font-semibold text-black transition hover:bg-zinc-200 disabled:cursor-wait disabled:opacity-60"
        >
          {roundTwoLoading
            ? "Проверяем…"
            : "Проверить готовность →"}
        </button>
      </div>
    </div>
  );
}

type FinalRunningPanelProps = Pick<
  CouncilWorkflow,
  "finalizing" | "resumeFinalDecision"
>;

export function FinalRunningPanel({
  finalizing,
  resumeFinalDecision,
}: FinalRunningPanelProps) {
  return (
    <div className="space-y-7 py-4">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-blue-400">
          Итоговый синтез уже выполняется
        </p>

        <h2 className="mt-3 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
          Финальное решение формируется в другом запросе
        </h2>

        <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">
          Повторный платный синтез не создан.
          Дополнительная стоимость этого
          этапа — $0. Готовое итоговое решение
          будет загружено из сохранённого
          результата.
        </p>
      </div>

      <div className="rounded-2xl border border-blue-500/20 bg-blue-500/5 p-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-blue-100">
              Итоговое решение
            </p>

            <p className="mt-2 text-sm leading-6 text-blue-200/70">
              Ожидаем завершения и проверяем
              сохранённый результат.
            </p>
          </div>

          <span className="rounded-full border border-blue-500/20 bg-blue-500/10 px-3 py-1 text-xs text-blue-200">
            В процессе
          </span>
        </div>
      </div>

      <div className="flex justify-end border-t border-zinc-800 pt-6">
        <button
          type="button"
          disabled={
            finalizing
          }
          onClick={() =>
            void resumeFinalDecision()
          }
          className="inline-flex min-h-12 items-center justify-center rounded-xl bg-white px-7 py-3 text-sm font-semibold text-black transition hover:bg-zinc-200 disabled:cursor-wait disabled:opacity-60"
        >
          {finalizing
            ? "Проверяем…"
            : "Проверить готовность →"}
        </button>
      </div>
    </div>
  );
}
