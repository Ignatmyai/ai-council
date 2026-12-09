// One expert's Round 1 conclusion in the expert details (moved 1:1 from app/page.tsx).
import type { RoleResult } from "@/components/council/types";
import {
  formatDuration,
  formatUsd,
  privacyLabel,
  riskClass,
} from "@/components/council/lib/format";
import { roleLabel } from "@/components/council/lib/role-labels";

export function RoleResultCard({
  roleResult,
}: {
  roleResult: RoleResult;
}) {
  const {
    role,
    telemetry,
    decision,
  } = roleResult;

  return (
    <article
      className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6"
    >
      <div className="flex flex-col gap-4 border-b border-zinc-800 pb-5 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">
            Эксперт
          </p>

          <h2 className="mt-2 text-xl font-semibold text-white">
            {roleLabel(role.id, role.name)}
          </h2>
        </div>

        <div className="flex flex-wrap gap-2 text-xs">
          <span className="rounded-full border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-zinc-300">
            Уверенность{" "}
            {Math.round(
              decision.confidence
                .value * 100,
            )}
            %
          </span>

          <span className="rounded-full border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-zinc-300">
            {formatDuration(
              telemetry.latencyMs,
            )}
          </span>

          <span className="rounded-full border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-zinc-300">
            {formatUsd(
              telemetry.costUsd,
            )}
          </span>
        </div>
      </div>

      <div className="mt-6 space-y-5">
        <div>
          <h3 className="text-sm font-medium text-zinc-500">
            Рекомендация
          </h3>

          <p
            data-model-content
            className="mt-2 whitespace-pre-wrap text-base leading-7 text-zinc-100"
          >
            {
              decision.recommendation
            }
          </p>
        </div>

        <div>
          <h3 className="text-sm font-medium text-zinc-500">
            Краткий вывод
          </h3>

          <p
            data-model-content
            className="mt-2 whitespace-pre-wrap text-sm leading-6 text-zinc-300"
          >
            {decision.summary}
          </p>
        </div>

        {decision.risks.length >
          0 && (
          <div>
            <h3 className="text-sm font-medium text-zinc-500">
              Риски
            </h3>

            <div className="mt-3 grid gap-3">
              {decision.risks.map(
                (
                  risk,
                  index,
                ) => (
                  <div
                    key={`${role.id}-risk-${index}`}
                    className={`rounded-xl border p-4 ${riskClass(
                      risk.severity,
                    )}`}
                  >
                    <p
                      data-model-content
                      className="font-medium"
                    >
                      {risk.risk}
                    </p>

                    <p className="mt-2 text-sm opacity-80">
                      Как снизить:{" "}
                      <span data-model-content>
                        {
                          risk.mitigation
                        }
                      </span>
                    </p>
                  </div>
                ),
              )}
            </div>
          </div>
        )}

        <details className="rounded-xl border border-zinc-800 bg-zinc-950/60">
          <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-zinc-300">
            Подробнее
          </summary>

          <div className="space-y-6 border-t border-zinc-800 p-4">
            <div>
              <h4 className="text-sm font-medium text-zinc-500">
                Ход рассуждений
              </h4>

              <ul data-model-content className="mt-2 space-y-2 text-sm leading-6 text-zinc-300">
                {decision.reasoning.map(
                  (
                    item,
                    index,
                  ) => (
                    <li
                      key={`${role.id}-reasoning-${index}`}
                    >
                      • {item}
                    </li>
                  ),
                )}
              </ul>
            </div>

            {decision.assumptions
              .length > 0 && (
              <div>
                <h4 className="text-sm font-medium text-zinc-500">
                  Допущения
                </h4>

                <ul data-model-content className="mt-2 space-y-2 text-sm leading-6 text-zinc-300">
                  {decision.assumptions.map(
                    (
                      item,
                      index,
                    ) => (
                      <li
                        key={`${role.id}-assumption-${index}`}
                      >
                        • {item}
                      </li>
                    ),
                  )}
                </ul>
              </div>
            )}

            {decision.dissent
              .length > 0 && (
              <div>
                <h4 className="text-sm font-medium text-zinc-500">
                  Возможные возражения
                </h4>

                <ul data-model-content className="mt-2 space-y-2 text-sm leading-6 text-zinc-300">
                  {decision.dissent.map(
                    (
                      item,
                      index,
                    ) => (
                      <li
                        key={`${role.id}-dissent-${index}`}
                      >
                        • {item}
                      </li>
                    ),
                  )}
                </ul>
              </div>
            )}

            {decision.nextActions
              .length > 0 && (
              <div>
                <h4 className="text-sm font-medium text-zinc-500">
                  Следующие шаги
                </h4>

                <ol data-model-content className="mt-2 space-y-2 text-sm leading-6 text-zinc-300">
                  {decision.nextActions.map(
                    (
                      item,
                      index,
                    ) => (
                      <li
                        key={`${role.id}-action-${index}`}
                      >
                        {index + 1}.{" "}
                        {item}
                      </li>
                    ),
                  )}
                </ol>
              </div>
            )}

            <div className="grid gap-3 text-xs text-zinc-500 md:grid-cols-3">
              <span>
                Модель: {role.usedModel}
              </span>

              <span>
                Провайдер:{" "}
                {telemetry.provider ||
                  "нет данных"}
              </span>

              <span>
                Приватность:{" "}
                {privacyLabel(
                  telemetry.privacyMode,
                )}
              </span>

              <span>
                Токены:{" "}
                {telemetry.totalTokens.toLocaleString("ru-RU")}
              </span>

              <span>
                Токены рассуждения:{" "}
                {telemetry.reasoningTokens.toLocaleString("ru-RU")}
              </span>

              <span>
                Кэшированные токены:{" "}
                {telemetry.cachedTokens.toLocaleString("ru-RU")}
              </span>
            </div>
          </div>
        </details>
      </div>
    </article>
  );
}
