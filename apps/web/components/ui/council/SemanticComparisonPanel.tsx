import {
  criticalityLabel,
  roleLabel,
  roleLabels,
  severityLabel,
  strengthLabel,
} from "@/components/council/lib/role-labels";

export type SemanticComparison = {
  summary: string;

  overallAgreement: number;

  agreedPoints: Array<{
    topic: string;
    conclusion: string;
    supportingRoleIds: string[];
    strength: "strong" | "moderate";
  }>;

  disagreements: Array<{
    topic: string;
    criticality:
      | "critical"
      | "important"
      | "optional";

    positions: Array<{
      roleId: string;
      roleName: string;
      position: string;
    }>;

    whyItMatters: string;
    roundTwoQuestion: string;
  }>;

  sharedRisks: Array<{
    risk: string;
    severity:
      | "low"
      | "medium"
      | "high"
      | "critical";

    supportingRoleIds: string[];
    mitigationDirection: string;
  }>;

  unresolvedQuestions: string[];

  roundTwoRequired: boolean;

  telemetry: {
    requestedModel: string;
    usedModel: string;
    provider: string | null;
    latencyMs: number;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    costUsd: number | null;
    privacyMode: "zdr";
  };
};

type SemanticComparisonPanelProps = {
  comparison: SemanticComparison | null;
  loading: boolean;
  error: string | null;
};

function formatUsd(
  value: number | null,
): string {
  if (value === null) {
    return "—";
  }

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 4,
    maximumFractionDigits: 4,
  }).format(value);
}

function formatDuration(
  milliseconds: number,
): string {
  return `${(milliseconds / 1000).toFixed(1).replace(".", ",")} с`;
}

function criticalityClass(
  criticality:
    | "critical"
    | "important"
    | "optional",
): string {
  if (criticality === "critical") {
    return "border-red-500/30 bg-red-500/10 text-red-100";
  }

  if (criticality === "important") {
    return "border-amber-500/30 bg-amber-500/10 text-amber-100";
  }

  return "border-zinc-700 bg-zinc-950 text-zinc-200";
}

function riskClass(
  severity:
    | "low"
    | "medium"
    | "high"
    | "critical",
): string {
  if (severity === "critical") {
    return "border-red-500/30 bg-red-500/10";
  }

  if (severity === "high") {
    return "border-orange-500/30 bg-orange-500/10";
  }

  if (severity === "low") {
    return "border-emerald-500/30 bg-emerald-500/10";
  }

  return "border-amber-500/30 bg-amber-500/10";
}

export function SemanticComparisonPanel({
  comparison,
  loading,
  error,
}: SemanticComparisonPanelProps) {
  if (loading) {
    return (
      <section className="rounded-2xl border border-blue-500/20 bg-blue-500/10 p-6">
        <p className="text-xs font-medium uppercase tracking-[0.18em] text-blue-300">
          Сравнение заключений
        </p>

        <h2 className="mt-2 text-xl font-semibold text-blue-100">
          Поиск совпадений и разногласий…
        </h2>

        <p className="mt-2 text-sm leading-6 text-blue-200/70">
          Служебный шаг сравнивает смыслы пяти
          заключений. Он не является шестым участником
          совета и не добавляет собственных решений.
        </p>
      </section>
    );
  }

  if (error) {
    return (
      <section className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-6 text-amber-100">
        <p className="font-semibold">
          Пять заключений получены, но сравнение не завершилось
        </p>

        <p className="mt-2 whitespace-pre-wrap text-sm leading-6 opacity-80">
          {error}
        </p>
      </section>
    );
  }

  if (!comparison) {
    return null;
  }

  const agreementPercent = Math.round(
    comparison.overallAgreement * 100,
  );

  return (
    <section className="space-y-6 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6">
      <div className="flex flex-col gap-4 border-b border-zinc-800 pb-5 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.18em] text-zinc-500">
            Сравнение заключений
          </p>

          <h2 className="mt-2 text-2xl font-semibold text-white">
            Карта согласия экспертов
          </h2>

          <p
            data-model-content
            className="mt-2 max-w-4xl text-sm leading-6 text-zinc-400"
          >
            {comparison.summary}
          </p>
        </div>

        <span
          className={`w-fit rounded-full border px-4 py-2 text-sm font-medium ${
            comparison.roundTwoRequired
              ? "border-amber-500/30 bg-amber-500/10 text-amber-200"
              : "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
          }`}
        >
          {comparison.roundTwoRequired
            ? "Нужен второй раунд"
            : "Можно принимать решение"}
        </span>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-4">
          <p className="text-xs uppercase tracking-[0.15em] text-zinc-500">
            Согласие
          </p>

          <p className="mt-2 text-3xl font-semibold text-white">
            {agreementPercent}%
          </p>
        </div>

        <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-4">
          <p className="text-xs uppercase tracking-[0.15em] text-zinc-500">
            Совпадений
          </p>

          <p className="mt-2 text-3xl font-semibold text-white">
            {comparison.agreedPoints.length}
          </p>
        </div>

        <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-4">
          <p className="text-xs uppercase tracking-[0.15em] text-zinc-500">
            Разногласий
          </p>

          <p className="mt-2 text-3xl font-semibold text-white">
            {comparison.disagreements.length}
          </p>
        </div>

        <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-4">
          <p className="text-xs uppercase tracking-[0.15em] text-zinc-500">
            Стоимость сравнения
          </p>

          <p className="mt-2 text-3xl font-semibold text-white">
            {formatUsd(comparison.telemetry.costUsd)}
          </p>
        </div>
      </div>

      {comparison.agreedPoints.length > 0 && (
        <div>
          <h3 className="text-lg font-semibold text-white">
            Совпадающие выводы
          </h3>

          <div className="mt-3 grid gap-3">
            {comparison.agreedPoints.map(
              (point, index) => (
                <article
                  key={`${point.topic}-${index}`}
                  className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h4
                      data-model-content
                      className="font-medium text-emerald-100"
                    >
                      {point.topic}
                    </h4>

                    <span className="rounded-full border border-emerald-500/20 px-3 py-1 text-xs uppercase tracking-[0.14em] text-emerald-300">
                      {strengthLabel(point.strength)}
                    </span>
                  </div>

                  <p
                    data-model-content
                    className="mt-2 text-sm leading-6 text-emerald-100/80"
                  >
                    {point.conclusion}
                  </p>

                  <p className="mt-3 text-xs text-emerald-300/70">
                    Эксперты: {roleLabels(point.supportingRoleIds)}
                  </p>
                </article>
              ),
            )}
          </div>
        </div>
      )}

      {comparison.disagreements.length > 0 && (
        <div>
          <h3 className="text-lg font-semibold text-white">
            Существенные разногласия
          </h3>

          <div className="mt-3 space-y-4">
            {comparison.disagreements.map(
              (disagreement, index) => (
                <article
                  key={`${disagreement.topic}-${index}`}
                  className={`rounded-xl border p-5 ${criticalityClass(
                    disagreement.criticality,
                  )}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h4
                      data-model-content
                      className="font-semibold"
                    >
                      {disagreement.topic}
                    </h4>

                    <span className="rounded-full border border-current/20 px-3 py-1 text-xs uppercase tracking-[0.14em]">
                      {criticalityLabel(disagreement.criticality)}
                    </span>
                  </div>

                  <p
                    data-model-content
                    className="mt-3 text-sm leading-6 opacity-80"
                  >
                    {disagreement.whyItMatters}
                  </p>

                  <div className="mt-4 grid gap-3">
                    {disagreement.positions.map(
                      (position) => (
                        <div
                          key={`${disagreement.topic}-${position.roleId}`}
                          className="rounded-lg border border-white/10 bg-black/20 p-3"
                        >
                          <p className="text-xs font-medium uppercase tracking-[0.14em] opacity-60">
                            {roleLabel(position.roleId, position.roleName)}
                          </p>

                          <p
                            data-model-content
                            className="mt-2 text-sm leading-6"
                          >
                            {position.position}
                          </p>
                        </div>
                      ),
                    )}
                  </div>

                  <div className="mt-4 rounded-lg border border-white/10 bg-black/20 p-4">
                    <p className="text-xs font-medium uppercase tracking-[0.14em] opacity-60">
                      Вопрос для второго раунда
                    </p>

                    <p
                      data-model-content
                      className="mt-2 text-sm font-medium leading-6"
                    >
                      {disagreement.roundTwoQuestion}
                    </p>
                  </div>
                </article>
              ),
            )}
          </div>
        </div>
      )}

      {comparison.sharedRisks.length > 0 && (
        <div>
          <h3 className="text-lg font-semibold text-white">
            Общие риски
          </h3>

          <div className="mt-3 grid gap-3 lg:grid-cols-2">
            {comparison.sharedRisks.map(
              (risk, index) => (
                <article
                  key={`${risk.risk}-${index}`}
                  className={`rounded-xl border p-4 ${riskClass(
                    risk.severity,
                  )}`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <p
                      data-model-content
                      className="font-medium text-white"
                    >
                      {risk.risk}
                    </p>

                    <span className="text-xs uppercase tracking-[0.14em] text-zinc-400">
                      {severityLabel(risk.severity)}
                    </span>
                  </div>

                  <p
                    data-model-content
                    className="mt-3 text-sm leading-6 text-zinc-300"
                  >
                    {risk.mitigationDirection}
                  </p>

                  <p className="mt-3 text-xs text-zinc-500">
                    Эксперты: {roleLabels(risk.supportingRoleIds)}
                  </p>
                </article>
              ),
            )}
          </div>
        </div>
      )}

      {comparison.unresolvedQuestions.length > 0 && (
        <div>
          <h3 className="text-lg font-semibold text-white">
            Нерешённые вопросы
          </h3>

          <ol
            data-model-content
            className="mt-3 space-y-2 text-sm leading-6 text-zinc-300"
          >
            {comparison.unresolvedQuestions.map(
              (question, index) => (
                <li
                  key={`${question}-${index}`}
                  className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-3"
                >
                  {index + 1}. {question}
                </li>
              ),
            )}
          </ol>
        </div>
      )}

      <details className="border-t border-zinc-800 pt-4 text-xs text-zinc-500">
        <summary className="cursor-pointer">
          Подробнее
        </summary>

        <div className="mt-3 flex flex-wrap gap-3">
          <span>
            Модель: {comparison.telemetry.usedModel}
          </span>

          <span>
            Провайдер:{" "}
            {comparison.telemetry.provider || "—"}
          </span>

          <span>
            Время:{" "}
            {formatDuration(
              comparison.telemetry.latencyMs,
            )}
          </span>

          <span>
            Токены:{" "}
            {comparison.telemetry.totalTokens.toLocaleString("ru-RU")}
          </span>

          <span>Приватность: данные не хранятся у провайдера (ZDR)</span>
        </div>
      </details>
    </section>
  );
}
