// Step 1 "Задача": free-text question (moved 1:1 from app/page.tsx).
import type { CouncilWorkflow } from "@/components/council/use-council-workflow";

type TaskStepProps = Pick<
  CouncilWorkflow,
  | "challenge"
  | "setChallenge"
  | "setBriefError"
  | "composerBusy"
  | "briefError"
  | "briefLoading"
>;

export function TaskStep({
  challenge,
  setChallenge,
  setBriefError,
  composerBusy,
  briefError,
  briefLoading,
}: TaskStepProps) {
  return (
    <section className="p-6 sm:p-8 lg:p-10">
      <div className="max-w-3xl">
        <label
          htmlFor="council-challenge"
          className="block text-2xl font-semibold tracking-tight text-white sm:text-3xl"
        >
          Опишите ситуацию обычными
          словами
        </label>

        <p
          id="council-challenge-hint"
          className="mt-3 text-sm leading-6 text-zinc-400 sm:text-base"
        >
          Я помогу превратить ваш
          запрос в точный бриф для
          глубокого исследования.
        </p>
      </div>

      <div className="relative mt-7">
        <textarea
          id="council-challenge"
          aria-describedby="council-challenge-hint"
          value={challenge}
          maxLength={30000}
          disabled={composerBusy}
          autoFocus
          onChange={(event) => {
            setChallenge(
              event.target.value,
            );

            setBriefError(null);
          }}
          placeholder="Например: хочу открыть ресторан на Тверской. Бюджет 25 млн рублей, помещение 180 м². Нужно понять, жизнеспособен ли проект и на каких условиях."
          className="min-h-56 w-full resize-y rounded-2xl border border-zinc-700 bg-zinc-950 px-5 py-5 pb-12 text-base leading-7 text-white shadow-inner outline-none transition placeholder:text-zinc-600 focus:border-white focus:ring-4 focus:ring-white/5 disabled:cursor-wait disabled:opacity-60"
        />

        <span className="pointer-events-none absolute bottom-4 right-4 text-xs text-zinc-600">
          {challenge.length.toLocaleString(
            "ru-RU",
          )}
          /30 000
        </span>
      </div>

      {briefError && (
        <div className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm leading-6 text-red-200">
          {briefError}
        </div>
      )}

      <div className="mt-6 flex flex-col gap-4 border-t border-zinc-800 pt-6 sm:flex-row sm:items-center sm:justify-between">
        <button
          type="submit"
          disabled={
            composerBusy ||
            challenge.trim().length < 10
          }
          className="inline-flex min-h-12 items-center justify-center rounded-xl bg-white px-6 py-3 text-sm font-semibold text-black transition hover:bg-zinc-200 disabled:cursor-wait disabled:opacity-60"
        >
          {briefLoading
            ? "Готовим бриф… можно закрыть страницу — результат сохранится"
            : "Подготовить бриф →"}
        </button>

        <p className="max-w-sm text-xs leading-5 text-zinc-600">
          На этом шаге 5 ИИ-экспертов
          только структурируют задачу.
          Глубокое исследование начнётся
          после вашего подтверждения.
        </p>
      </div>
    </section>
  );
}
