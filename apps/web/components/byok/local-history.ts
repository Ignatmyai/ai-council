// History of a byok visitor, kept in THIS browser (byok).
//
// Why localStorage and not IndexedDB: the history page works with a small list of cases and opens
// one full decision at a time; localStorage is synchronous and needs ~40 lines instead of an async
// database layer. Size: one finished decision on the stub is ~10-20 KB as JSON (case + full Decision
// Card); a live answer is longer (estimate 20-60 KB), so the usual 5 MB per site fits roughly
// 100-250 decisions. When the browser refuses to store more, saving throws QuotaExceeded and the
// caller shows "download and clear" (the run itself is not lost on screen).
// Shape: { version: 1, cases: CouncilCase[] (as GET /api/cases returned them), decisions: { [runId]: FinalDecisionCard } }
export const HISTORY_STORAGE = "my-ai-council.history.v1";

export type StoredCase = {
  id: string;
  starred?: boolean;
  updatedAt?: string;
  [field: string]: unknown;
};

export type LocalHistory = {
  version: 1;
  cases: StoredCase[];
  decisions: Record<string, unknown>;
};

function empty(): LocalHistory {
  return { version: 1, cases: [], decisions: {} };
}

export function readLocalHistory(): LocalHistory {
  try {
    const raw = window.localStorage.getItem(HISTORY_STORAGE);
    if (!raw) return empty();
    const parsed = JSON.parse(raw) as Partial<LocalHistory>;
    return {
      version: 1,
      cases: Array.isArray(parsed.cases) ? parsed.cases : [],
      decisions:
        parsed.decisions && typeof parsed.decisions === "object" ? parsed.decisions : {},
    };
  } catch {
    return empty();
  }
}

function writeLocalHistory(history: LocalHistory) {
  window.localStorage.setItem(HISTORY_STORAGE, JSON.stringify(history));
}

// Newest first, the same order as GET /api/cases.
export function saveRunLocally(councilCase: StoredCase, runId: string, decisionCard: unknown) {
  const history = readLocalHistory();
  const previous = history.cases.find((item) => item.id === councilCase.id);
  const merged: StoredCase = { ...councilCase, starred: previous?.starred ?? councilCase.starred ?? false };
  history.cases = [merged, ...history.cases.filter((item) => item.id !== councilCase.id)];
  history.decisions[runId] = decisionCard;
  writeLocalHistory(history);
}

export function setStarLocally(caseId: string, starred: boolean): StoredCase | null {
  const history = readLocalHistory();
  const target = history.cases.find((item) => item.id === caseId);
  if (!target) return null;
  target.starred = starred;
  writeLocalHistory(history);
  return target;
}

export function clearLocalHistory() {
  try {
    window.localStorage.removeItem(HISTORY_STORAGE);
  } catch {
    // Nothing stored or storage blocked: nothing to clear.
  }
}

// One JSON file with everything (cases + full decisions).
export function downloadLocalHistory(now = new Date()) {
  const history = readLocalHistory();
  const file = new Blob(
    [JSON.stringify({ exportedAt: now.toISOString(), ...history }, null, 2)],
    { type: "application/json" },
  );
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = `moi-resheniya-${now.toISOString().slice(0, 10)}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
