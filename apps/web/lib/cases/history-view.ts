// What a History card shows as its title, subtitle and "Требует проверки" label (history-title).
// Pure functions, no Node imports: used by app/history/page.tsx (server and byok history) and unit tests.

export const HISTORY_TITLE_MAX = 120;

// Shown under "Требует проверки" when the chair flagged human review but gave no reason.
export const REVIEW_REASON_FALLBACK =
  "Председатель совета попросил проверить решение человеком перед тем, как действовать.";

type BriefLike = {
  version?: unknown;
  sourceText?: unknown;
};

type RunLike = {
  humanReviewRequired?: unknown;
  humanReviewReason?: unknown;
};

export type HistoryCaseLike = {
  title?: unknown;
  status?: unknown;
  briefVersions?: unknown;
  runs?: unknown;
};

function oneLine(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

// First `max` characters of the text on one line; a longer text is cut at a word boundary
// (when one is close enough) and ends with "…". The result, "…" included, is at most `max` long.
export function clipTitle(value: unknown, max = HISTORY_TITLE_MAX): string {
  const text = oneLine(value);

  if (text.length <= max) {
    return text;
  }

  let cut = text.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(" ");

  // Cut a word in the middle only when there is no space in the last ~third of the text.
  if (lastSpace >= Math.floor(max * 0.6)) {
    cut = cut.slice(0, lastSpace);
  }

  return `${cut.replace(/[\s.,;:!?…\-–—]+$/u, "")}…`;
}

// The person's own question: the source text of the first brief version.
export function originalQuestion(item: HistoryCaseLike): string {
  const versions = Array.isArray(item.briefVersions)
    ? (item.briefVersions as BriefLike[]).filter(
        (brief) => brief && typeof brief === "object",
      )
    : [];

  const first = [...versions].sort(
    (a, b) =>
      (typeof a.version === "number" ? a.version : Number.MAX_SAFE_INTEGER) -
      (typeof b.version === "number" ? b.version : Number.MAX_SAFE_INTEGER),
  )[0];

  return oneLine(first?.sourceText);
}

// Card title: the question (first 120 characters); old records without it keep their saved title.
export function historyTitle(item: HistoryCaseLike): string {
  return clipTitle(originalQuestion(item)) || oneLine(item.title) || "Без названия";
}

// Card subtitle: the decision as the brief phrased it (the saved title), when it says something
// other than the title itself.
export function historySubtitle(item: HistoryCaseLike): string | null {
  const brief = oneLine(item.title);

  if (!brief || !originalQuestion(item) || brief === originalQuestion(item)) {
    return null;
  }

  return brief;
}

// "Требует проверки" only when the chair explicitly flagged human review for the latest run
// (runs saved before history-title have no flag: their review status was set automatically).
export function humanReview(
  item: HistoryCaseLike,
): { required: boolean; reason: string } {
  const latestRun = Array.isArray(item.runs)
    ? (item.runs[0] as RunLike | undefined)
    : undefined;

  if (
    item.status !== "needs_human_review" ||
    !latestRun ||
    latestRun.humanReviewRequired !== true
  ) {
    return { required: false, reason: "" };
  }

  return {
    required: true,
    reason: oneLine(latestRun.humanReviewReason) || REVIEW_REASON_FALLBACK,
  };
}

// The status the card shows: an automatic (not explicit) review flag of an old run reads as a ready decision.
export function displayStatus<Status extends string>(
  item: HistoryCaseLike & { status: Status },
): Status | "decision_ready" {
  if (item.status === "needs_human_review" && !humanReview(item).required) {
    return "decision_ready";
  }

  return item.status;
}

// Records saved by older versions (or edited by hand in the browser) may miss the lists the card
// reads; empty lists instead of a crashed History page.
export function withHistoryDefaults<Item extends object>(item: Item): Item {
  const record = item as Record<string, unknown>;

  return {
    ...item,
    tags: Array.isArray(record.tags) ? record.tags : [],
    briefVersions: Array.isArray(record.briefVersions) ? record.briefVersions : [],
    runs: Array.isArray(record.runs) ? record.runs : [],
  };
}
