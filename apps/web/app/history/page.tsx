"use client";

import Link from "next/link";
import {
  useEffect,
  useMemo,
  useState,
} from "react";

import {
  describeRunMetrics,
  type RunCostSource,
  type RunMetrics,
} from "@/lib/cases/run-metrics";
import {
  DecisionLifecyclePanel,
  type FinalDecisionCard,
} from "@/components/ui/council/DecisionLifecyclePanel";
import { DecisionExportButtons } from "@/components/council/decision/DecisionExportButtons";
import { useByok } from "@/components/byok/byok-client";
import { DEMO_MODE } from "@/lib/demo/mode";
import {
  clearLocalHistory,
  downloadLocalHistory,
  readLocalHistory,
  setStarLocally,
} from "@/components/byok/local-history";
import {
  displayStatus,
  historySubtitle,
  historyTitle,
  humanReview,
  withHistoryDefaults,
} from "@/lib/cases/history-view";

// Full decision of a run, loaded when the case is opened (history-decision).
// card === null: old record without a saved full Decision Card.
type RunDecisionState =
  | { status: "loading" }
  | { status: "ready"; card: FinalDecisionCard | null };

type CaseStatus =
  | "draft"
  | "needs_information"
  | "ready_for_council"
  | "running"
  | "incomplete"
  | "needs_human_review"
  | "decision_ready"
  | "accepted"
  | "superseded"
  | "archived";

type BriefVersion = {
  id: string;
  version: number;
  sourceText: string;
  preparedBrief: string | null;
  domains: string[];
  riskLevel:
    | "unknown"
    | "low"
    | "medium"
    | "high"
    | "critical";
  createdAt: string;
};

type CouncilRun = {
  id: string;
  status: string;
  decisionSummary: string | null;
  confidence: number | null;
  providerCostUsd: number;
  createdAt: string;
  metrics?: RunMetrics;
  humanReviewRequired?: boolean;
  humanReviewReason?: string;
};

type CouncilCase = {
  id: string;
  title: string;
  summary: string;
  starred: boolean;
  status: CaseStatus;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  briefVersions: BriefVersion[];
  runs: CouncilRun[];
};

type FilterId =
  | "all"
  | "starred"
  | "attention"
  | "unfinished";

const filters: Array<{
  id: FilterId;
  label: string;
}> = [
  {
    id: "all",
    label: "Все",
  },
  {
    id: "starred",
    label: "★ Важные",
  },
  {
    id: "attention",
    label: "Требуют внимания",
  },
  {
    id: "unfinished",
    label: "Незавершённые",
  },
];

const statusLabels: Record<
  CaseStatus,
  string
> = {
  draft: "Черновик",
  needs_information:
    "Требуются данные",
  ready_for_council:
    "Готов к запуску",
  running: "В работе",
  incomplete: "Не завершён",
  needs_human_review:
    "Требует проверки",
  decision_ready:
    "Решение готово",
  accepted: "Принято",
  superseded: "Заменено",
  archived: "Архив",
};

function statusClasses(
  status: CaseStatus,
): string {
  if (
    status === "decision_ready" ||
    status === "accepted"
  ) {
    return "border-emerald-500/25 bg-emerald-500/10 text-emerald-200";
  }

  if (
    status === "needs_information" ||
    status === "incomplete" ||
    status === "needs_human_review"
  ) {
    return "border-amber-500/25 bg-amber-500/10 text-amber-200";
  }

  if (status === "running") {
    return "border-blue-500/25 bg-blue-500/10 text-blue-200";
  }

  return "border-zinc-700 bg-zinc-900 text-zinc-300";
}

// Where the cost comes from, in plain words (ru-texts; the shared label in lib/cases/run-metrics.ts
// says "OpenRouter" and stays as it is for the bench script).
function costSourceText(
  source: RunCostSource | undefined,
): string {
  if (source === "openrouter") {
    return "по данным сервиса моделей";
  }

  if (source === "openrouter_partial") {
    return "по данным сервиса моделей, не по всем запросам";
  }

  return "нет данных";
}

function formatDate(
  value: string,
): string {
  return new Intl.DateTimeFormat(
    "ru-RU",
    {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    },
  ).format(new Date(value));
}

function matchesFilter(
  item: CouncilCase,
  filter: FilterId,
): boolean {
  if (filter === "starred") {
    return item.starred;
  }

  if (filter === "attention") {
    return [
      "needs_information",
      "incomplete",
      "needs_human_review",
    ].includes(displayStatus(item));
  }

  if (filter === "unfinished") {
    return [
      "draft",
      "needs_information",
      "ready_for_council",
      "running",
      "incomplete",
    ].includes(item.status);
  }

  return true;
}

export default function HistoryPage() {
  const [cases, setCases] = useState<
    CouncilCase[]
  >([]);

  const [loading, setLoading] =
    useState(true);

  const [error, setError] =
    useState<string | null>(null);

  const [query, setQuery] =
    useState("");

  const [activeFilter, setActiveFilter] =
    useState<FilterId>("all");

  const [
    expandedCaseId,
    setExpandedCaseId,
  ] = useState<string | null>(null);

  const [
    updatingCaseId,
    setUpdatingCaseId,
  ] = useState<string | null>(null);

  const [
    runDecisions,
    setRunDecisions,
  ] = useState<
    Record<string, RunDecisionState>
  >({});

  // byok: in byok mode the history is read from this browser (components/byok/local-history.ts),
  // the server has no shared history. mode === null: the server has not said its mode yet.
  const { mode } = useByok();
  // pages-demo: the demo (no server) reads the same browser history.
  const byok = mode === "byok" || DEMO_MODE;

  const [confirmClear, setConfirmClear] =
    useState(false);

  async function loadRunDecision(
    caseId: string,
    runId: string,
  ) {
    if (runDecisions[runId]) {
      return;
    }

    if (byok) {
      const stored =
        readLocalHistory().decisions[runId];

      setRunDecisions((current) => ({
        ...current,
        [runId]: {
          status: "ready",
          card: (stored as FinalDecisionCard | undefined) ?? null,
        },
      }));

      return;
    }

    setRunDecisions((current) => ({
      ...current,
      [runId]: { status: "loading" },
    }));

    let card: FinalDecisionCard | null =
      null;

    try {
      const response = await fetch(
        `/api/cases/${encodeURIComponent(caseId)}/runs/${encodeURIComponent(runId)}`,
        {
          cache: "no-store",
        },
      );

      if (response.ok) {
        const payload =
          (await response.json()) as {
            decisionCard?: FinalDecisionCard | null;
          };

        card =
          payload.decisionCard ?? null;
      }
    } catch {
      card = null;
    }

    setRunDecisions((current) => ({
      ...current,
      [runId]: { status: "ready", card },
    }));
  }

  function resetSearch() {
    setQuery("");
    setActiveFilter("all");
  }

  useEffect(() => {
    if (mode === null) {
      return;
    }

    async function loadCases() {
      try {
        setLoading(true);
        setError(null);

        if (byok) {
          setCases(
            (
              readLocalHistory()
                .cases as unknown as CouncilCase[]
            ).map(withHistoryDefaults),
          );

          return;
        }

        const response = await fetch(
          "/api/cases",
          {
            cache: "no-store",
          },
        );

        const payload =
          (await response.json()) as {
            cases?: CouncilCase[];
            error?: string;
          };

        if (
          !response.ok ||
          !payload.cases
        ) {
          throw new Error(
            payload.error ||
              "История не загрузилась.",
          );
        }

        setCases(
          payload.cases.map(
            withHistoryDefaults,
          ),
        );
      } catch (loadError) {
        setError(
          loadError instanceof Error
            ? loadError.message
            : "История не загрузилась.",
        );
      } finally {
        setLoading(false);
      }
    }

    void loadCases();
  }, [mode, byok]);

  const filteredCases = useMemo(() => {
    const normalizedQuery =
      query.trim().toLowerCase();

    return cases.filter((item) => {
      if (
        !matchesFilter(
          item,
          activeFilter,
        )
      ) {
        return false;
      }

      if (!normalizedQuery) {
        return true;
      }

      const searchableText = [
        item.title,
        item.summary,
        ...item.tags,
        ...item.briefVersions.map(
          (brief) =>
            brief.sourceText,
        ),
      ]
        .join(" ")
        .toLowerCase();

      return searchableText.includes(
        normalizedQuery,
      );
    });
  }, [
    cases,
    query,
    activeFilter,
  ]);

  async function toggleStar(
    item: CouncilCase,
  ) {
    try {
      setUpdatingCaseId(item.id);

      if (byok) {
        setStarLocally(item.id, !item.starred);
        setCases(
          (
            readLocalHistory()
              .cases as unknown as CouncilCase[]
          ).map(withHistoryDefaults),
        );

        return;
      }

      const response = await fetch(
        `/api/cases/${item.id}`,
        {
          method: "PATCH",
          headers: {
            "Content-Type":
              "application/json",
          },
          body: JSON.stringify({
            starred: !item.starred,
          }),
        },
      );

      const payload =
        (await response.json()) as {
          case?: CouncilCase;
          error?: string;
        };

      if (
        !response.ok ||
        !payload.case
      ) {
        throw new Error(
          payload.error ||
            "Не удалось обновить кейс.",
        );
      }

      setCases((currentCases) =>
        currentCases.map(
          (currentCase) =>
            currentCase.id ===
            item.id
              ? payload.case!
              : currentCase,
        ),
      );
    } catch (updateError) {
      setError(
        updateError instanceof Error
          ? updateError.message
          : "Не удалось обновить кейс.",
      );
    } finally {
      setUpdatingCaseId(null);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <header className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.18em] text-zinc-500">
            Ваши решения
          </p>

          <h1 className="mt-3 text-4xl font-semibold tracking-tight text-white">
            История решений
          </h1>

          <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">
            Все версии кейсов,
            исследования и решения в
            одном месте.
          </p>
        </div>

        <Link
          href="/"
          className="inline-flex w-fit items-center justify-center rounded-xl bg-white px-5 py-3 text-sm font-semibold text-black transition hover:bg-zinc-200"
        >
          ＋ Новое решение
        </Link>
      </header>

      {byok && (
        <section
          data-testid="byok-history-panel"
          className="flex flex-col gap-4 rounded-2xl border border-zinc-800 bg-zinc-900/50 p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="max-w-xl text-sm leading-6 text-zinc-400">
            {DEMO_MODE
              ? "Демо: решения хранятся только в этом браузере. Сервера у демо нет — ничего никуда не отправляется."
              : <>
            Ваши решения хранятся только в этом браузере. На сервере остаются лишь временные рабочие
            данные совета — они удаляются автоматически.
              </>}
          </p>

          {confirmClear ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-zinc-300">
                Удалить все решения из этого браузера?
              </span>
              <button
                type="button"
                onClick={() => {
                  clearLocalHistory();
                  setCases([]);
                  setRunDecisions({});
                  setExpandedCaseId(null);
                  setConfirmClear(false);
                }}
                className="inline-flex min-h-11 items-center justify-center rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2 text-sm font-semibold text-red-200 transition hover:border-red-400"
              >
                Да, удалить
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="inline-flex min-h-11 items-center justify-center rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-2 text-sm font-semibold text-white transition hover:border-zinc-500"
              >
                Отмена
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={cases.length === 0}
                onClick={() => downloadLocalHistory()}
                className="inline-flex min-h-11 items-center justify-center rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-2 text-sm font-semibold text-white transition hover:border-zinc-500 disabled:opacity-50"
              >
                Скачать мои решения
              </button>
              <button
                type="button"
                disabled={cases.length === 0}
                onClick={() => setConfirmClear(true)}
                className="inline-flex min-h-11 items-center justify-center rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-2 text-sm font-semibold text-white transition hover:border-zinc-500 disabled:opacity-50"
              >
                Очистить
              </button>
            </div>
          )}
        </section>
      )}

      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-4">
        <div className="flex flex-col gap-4">
          <input
            value={query}
            onChange={(event) =>
              setQuery(
                event.target.value,
              )
            }
            placeholder="Поиск по решениям, тегам и исходным данным…"
            className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-3 text-sm text-white outline-none placeholder:text-zinc-600 focus:border-zinc-600"
          />

          <div className="flex flex-wrap gap-2">
            {filters.map((filter) => {
              const active =
                activeFilter ===
                filter.id;

              return (
                <button
                  key={filter.id}
                  type="button"
                  onClick={() =>
                    setActiveFilter(
                      filter.id,
                    )
                  }
                  className={`rounded-full border px-4 py-2 text-xs font-medium transition ${
                    active
                      ? "border-white bg-white text-black"
                      : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700 hover:text-white"
                  }`}
                >
                  {filter.label}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {error && (
        <div className="rounded-2xl border border-red-500/25 bg-red-500/10 p-5 text-sm text-red-200">
          {error}
        </div>
      )}

      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map(
            (item) => (
              <div
                key={item}
                className="h-44 animate-pulse rounded-2xl border border-zinc-800 bg-zinc-900/50"
              />
            ),
          )}
        </div>
      ) : cases.length === 0 ? (
        error ? null : (
          <section
            data-testid="history-empty"
            className="rounded-2xl border border-dashed border-zinc-800 py-20 text-center"
          >
            <p className="text-lg font-medium text-white">
              Здесь будут ваши решения
            </p>

            <Link
              href="/"
              className="mt-6 inline-flex min-h-11 items-center justify-center rounded-xl bg-white px-5 py-3 text-sm font-semibold text-black transition hover:bg-zinc-200"
            >
              Задать первый вопрос
            </Link>
          </section>
        )
      ) : filteredCases.length === 0 ? (
        <section
          data-testid="history-search-empty"
          className="rounded-2xl border border-dashed border-zinc-800 py-20 text-center"
        >
          <p className="text-lg font-medium text-white">
            Ничего не нашли по этому
            запросу
          </p>

          <button
            type="button"
            onClick={resetSearch}
            className="mt-6 inline-flex min-h-11 items-center justify-center rounded-xl border border-zinc-700 bg-zinc-950 px-5 py-3 text-sm font-semibold text-white transition hover:border-zinc-500"
          >
            Сбросить поиск
          </button>
        </section>
      ) : (
        <section className="space-y-3">
          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span>
              Найдено:{" "}
              {filteredCases.length}
            </span>

            <span>
              Сначала обновлённые
            </span>
          </div>

          {filteredCases.map(
            (item) => {
              const expanded =
                expandedCaseId ===
                item.id;

              const latestBrief =
                item.briefVersions[0];

              const latestRun =
                item.runs[0];

              const runMetrics =
                latestRun
                  ? describeRunMetrics(
                      latestRun.metrics,
                    )
                  : null;

              const runDecision =
                latestRun
                  ? runDecisions[
                      latestRun.id
                    ]
                  : undefined;

              // history-title: the question as the title, the brief's phrasing below it,
              // "Требует проверки" only on the chair's explicit flag (with the reason).
              const shownStatus =
                displayStatus(item);

              const subtitle =
                historySubtitle(item);

              const review =
                humanReview(item);

              // When the full decision is open below, the short summary line is not repeated.
              const fullDecisionShown =
                expanded &&
                runDecision?.status ===
                  "ready" &&
                runDecision.card !== null;

              return (
                <article
                  key={item.id}
                  className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/50 transition hover:border-zinc-700"
                >
                  <div className="p-5 sm:p-6">
                    <div className="flex items-start gap-4">
                      <button
                        type="button"
                        disabled={
                          updatingCaseId ===
                          item.id
                        }
                        onClick={() =>
                          void toggleStar(item)
                        }
                        title={
                          item.starred
                            ? "Убрать из важных"
                            : "Пометить важным"
                        }
                        className={`mt-0.5 text-2xl transition ${
                          item.starred
                            ? "text-amber-300"
                            : "text-zinc-700 hover:text-zinc-300"
                        }`}
                      >
                        {item.starred
                          ? "★"
                          : "☆"}
                      </button>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                          <div>
                            <h2
                              data-user-content
                              className="text-lg font-semibold text-white"
                            >
                              {historyTitle(item)}
                            </h2>

                            {subtitle && (
                              <p
                                data-model-content
                                data-testid="history-brief-title"
                                className="mt-1 line-clamp-2 max-w-3xl text-sm leading-6 text-zinc-500"
                              >
                                {subtitle}
                              </p>
                            )}

                            {!fullDecisionShown && (
                              <p
                                data-model-content
                                className="mt-2 line-clamp-2 max-w-3xl text-sm leading-6 text-zinc-400"
                              >
                                {latestRun
                                  ?.decisionSummary ||
                                  item.summary}
                              </p>
                            )}
                          </div>

                          <span
                            title={
                              review.required
                                ? review.reason
                                : undefined
                            }
                            aria-describedby={
                              review.required
                                ? `review-reason-${item.id}`
                                : undefined
                            }
                            className={`w-fit shrink-0 rounded-full border px-3 py-1.5 text-xs ${statusClasses(
                              shownStatus,
                            )}`}
                          >
                            {
                              statusLabels[
                                shownStatus
                              ]
                            }
                          </span>
                        </div>

                        {review.required && (
                          <p
                            id={`review-reason-${item.id}`}
                            data-model-content
                            data-testid="history-review-reason"
                            className="mt-3 max-w-3xl text-xs leading-5 text-amber-200"
                          >
                            Почему проверка: {review.reason}
                          </p>
                        )}

                        <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-xs text-zinc-500">
                          <span>
                            Обновлено:{" "}
                            {formatDate(
                              item.updatedAt,
                            )}
                          </span>

                          <span>
                            Брифов:{" "}
                            {
                              item
                                .briefVersions
                                .length
                            }
                          </span>

                          <span>
                            Запусков:{" "}
                            {item.runs.length}
                          </span>

                          {latestRun
                            ?.confidence !==
                            null &&
                            latestRun
                              ?.confidence !==
                              undefined && (
                              <span>
                                Уверенность:{" "}
                                {Math.round(
                                  latestRun.confidence *
                                    100,
                                )}
                                %
                              </span>
                            )}

                          {runMetrics && (
                            <span data-testid="run-duration">
                              Время:{" "}
                              {
                                runMetrics.totalDuration
                              }
                            </span>
                          )}

                          {runMetrics && (
                            <span data-testid="run-cost">
                              Стоимость:{" "}
                              {
                                runMetrics.totalCost
                              }
                              {runMetrics.totalCost !==
                                "—" &&
                                ` (${costSourceText(latestRun?.metrics?.costSource)})`}
                            </span>
                          )}
                        </div>

                        {item.tags.length >
                          0 && (
                          <div
                            data-model-content
                            className="mt-4 flex flex-wrap gap-2"
                          >
                            {item.tags.map(
                              (tag) => (
                                <span
                                  key={tag}
                                  className="rounded-full border border-zinc-800 bg-zinc-950 px-3 py-1 text-xs text-zinc-400"
                                >
                                  {tag}
                                </span>
                              ),
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="mt-5 flex justify-end border-t border-zinc-800 pt-4">
                      <button
                        type="button"
                        onClick={() => {
                          setExpandedCaseId(
                            expanded
                              ? null
                              : item.id,
                          );

                          if (
                            !expanded &&
                            latestRun
                          ) {
                            void loadRunDecision(
                              item.id,
                              latestRun.id,
                            );
                          }
                        }}
                        className="rounded-lg px-4 py-2 text-sm font-medium text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
                      >
                        {expanded
                          ? "Скрыть"
                          : "Открыть кейс"}
                      </button>
                    </div>
                  </div>

                  {expanded && (
                    <div className="border-t border-zinc-800 bg-zinc-950/60 p-5 sm:p-6">
                      {latestRun &&
                        (!runDecision ||
                        runDecision.status ===
                          "loading" ? (
                          <p className="mb-6 text-sm text-zinc-400">
                            Загружаем решение…
                          </p>
                        ) : runDecision.card ? (
                          <div
                            data-testid="history-decision"
                            className="mb-6 space-y-4"
                          >
                            <DecisionLifecyclePanel
                              roundTwo={null}
                              roundTwoLoading={false}
                              roundTwoError={null}
                              decisionCard={
                                runDecision.card
                              }
                              finalizing={false}
                              finalError={null}
                              stepTimes={runMetrics}
                            />

                            <DecisionExportButtons
                              decisionCard={
                                runDecision.card
                              }
                            />
                          </div>
                        ) : (
                          <p
                            data-testid="history-decision-missing"
                            className="mb-6 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 text-sm leading-6 text-zinc-300"
                          >
                            Полное решение для этой
                            записи не сохранилось —
                            показан краткий итог выше.
                          </p>
                        ))}

                      <div className="grid gap-6 lg:grid-cols-2">
                        <details>
                          <summary className="min-h-11 cursor-pointer py-3 text-xs font-medium uppercase tracking-[0.15em] text-zinc-500">
                            Исходные данные
                          </summary>

                          <p
                            data-user-content
                            className="mt-3 whitespace-pre-wrap text-sm leading-6 text-zinc-300"
                          >
                            {
                              latestBrief
                                ?.sourceText
                            }
                          </p>
                        </details>

                        <details>
                          <summary className="min-h-11 cursor-pointer py-3 text-xs font-medium uppercase tracking-[0.15em] text-zinc-500">
                            Последний бриф
                          </summary>

                          <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-zinc-300">
                            {latestBrief
                              ?.preparedBrief ||
                              "Кейс ещё не подготовлен для совета."}
                          </p>
                        </details>
                      </div>

                      {runMetrics && (
                        <p
                          data-testid="run-steps"
                          className="mt-6 text-xs leading-5 text-zinc-500"
                        >
                          Время по шагам:{" "}
                          {runMetrics.steps
                            .map(
                              (step) =>
                                `${step.label} ${step.duration}`,
                            )
                            .join(" · ")}
                          {" "}· Стоимость:{" "}
                          {runMetrics.totalCost}{" "}
                          ({costSourceText(latestRun?.metrics?.costSource)})
                        </p>
                      )}
                    </div>
                  )}
                </article>
              );
            },
          )}
        </section>
      )}
    </div>
  );
}