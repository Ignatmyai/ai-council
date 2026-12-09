// Round 1 totals + all expert cards in the expert details (moved 1:1 from app/page.tsx).
import type { CouncilSuccessResponse } from "@/components/council/types";
import { RoleResultCard } from "@/components/council/details/RoleResultCard";
import {
  formatDuration,
  formatUsd,
} from "@/components/council/lib/format";

export function RoundOneResults({
  result,
}: {
  result: CouncilSuccessResponse;
}) {
  return (
    <section className="space-y-6">
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5">
          <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">
            Эксперты ответили
          </p>
          <p className="mt-2 text-3xl font-semibold text-white">
            {
              result.roundOne.totals
                .rolesCompleted
            }
            /
            {
              result.roundOne.totals
                .rolesRequested
            }
          </p>
        </div>

        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5">
          <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">
            Стоимость
          </p>
          <p className="mt-2 text-3xl font-semibold text-white">
            {formatUsd(
              result.roundOne.totals
                .costUsd,
            )}
          </p>
        </div>

        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5">
          <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">
            Токены
          </p>
          <p className="mt-2 text-3xl font-semibold text-white">
            {result.roundOne.totals.totalTokens.toLocaleString("ru-RU")}
          </p>
        </div>

        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5">
          <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">
            Время
          </p>
          <p className="mt-2 text-3xl font-semibold text-white">
            {formatDuration(
              result.roundOne.durationMs,
            )}
          </p>
        </div>
      </div>

      <div className="space-y-5">
        {result.roundOne.roles.map(
          (roleResult) => (
            <RoleResultCard
              key={roleResult.role.id}
              roleResult={roleResult}
            />
          ),
        )}
      </div>
    </section>
  );
}
