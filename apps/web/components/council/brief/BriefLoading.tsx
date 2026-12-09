// Step 2 while the brief is being prepared (moved 1:1 from app/page.tsx).
import { useState } from "react";

import { useElapsed } from "@/components/council/lib/use-elapsed";
import { formatElapsed } from "@/lib/cases/run-metrics";

export function BriefLoading() {
  // speed-visible: the brief is not one of the 4 Council stages, so only the elapsed time
  // is shown here; this screen is mounted exactly while the brief is being prepared.
  const [startedAt] = useState(() => Date.now());
  const elapsed = useElapsed(startedAt);

  return (
    <div className="py-12 text-center">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-zinc-700 bg-zinc-950">
        <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-white" />
      </div>

      <h2 className="mt-5 text-2xl font-semibold text-white">
        Готовим бриф
      </h2>

      <p
        data-testid="brief-elapsed"
        className="mt-2 text-xs font-semibold uppercase tracking-[0.18em] text-zinc-500"
      >
        Прошло {formatElapsed(elapsed)}
      </p>

      <p className="mx-auto mt-3 max-w-lg text-sm leading-6 text-zinc-400">
        Выделяем цель, ограничения,
        риски и информацию, которая
        может повлиять на итоговое
        решение.
      </p>

      <div className="mx-auto mt-7 h-1.5 max-w-sm overflow-hidden rounded-full bg-zinc-800">
        <div className="h-full w-1/3 animate-pulse rounded-full bg-white" />
      </div>
    </div>
  );
}
