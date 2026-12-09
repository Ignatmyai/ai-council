import { mkdir, readFile, writeFile } from "fs/promises";
import path from "path";
import { dataRoot, visitorScope } from "@/lib/byok/visitor-context";

// Hard server-side budget stop per councilId.
//
// v2: in-memory reservation is the source of truth for the check itself.
// Round 1 fires all 5 role calls via Promise.allSettled — they start
// within milliseconds of each other. A pure check-then-write against a
// file (v1) races: all 5 read spentUsd=0 before any of them has written
// back, so all 5 pass the check and the real ceiling is only enforced
// after the fact, once it's too late to matter.
//
// Fix: reserveBudgetSlot() checks and increments an in-memory Map
// synchronously, with no `await` between the read and the write. Node
// is single-threaded for JS execution -- the event loop cannot interleave
// two calls to a synchronous function, so this closes the race for calls
// within the same process. The on-disk file remains for cross-restart
// visibility/telemetry (recordSpend still updates real cost afterward),
// but it is no longer what the gate decision is based on.
//
// This does not handle multiple server processes (no clustering here --
// single systemd unit) or true multi-tenant concurrency across different
// councilId values sharing one budget, which is out of scope for a
// per-run budget stop.

const BUDGET_DIR = (): string => path.join(
  dataRoot(),
  "council-budget",
);

type Reservation = {
  reservedUsd: number;
  maxBudgetUsd: number;
};

// In-memory reservation ledger: councilId to { reserved, maxBudgetUsd }.
// reserved is a conservative running total that includes both actual
// recorded spend and any in-flight calls that have been granted a slot
// but haven't reported their real cost back yet.
const reservations: Map<string, Reservation> = new Map();

// Conservative flat estimate used only to decide whether a NEW call may
// start, before its real cost is known. Chosen from observed worst-case
// per-call costs in this project (top-tier models, long context) rather
// than computed per-request -- keeping the estimator itself simple was a
// deliberate tradeoff to avoid a second maintenance-heavy model-pricing
// table on top of the one capability matrix already planned.
const CONSERVATIVE_CALL_ESTIMATE_USD = 0.03;

// Exported for the pre-run estimate and the retry offer (cost-fast).
export const BUDGET_CALL_ESTIMATE_USD = CONSERVATIVE_CALL_ESTIMATE_USD;

export class BudgetExceededError extends Error {
  spentUsd: number;
  maxBudgetUsd: number;

  constructor(spentUsd: number, maxBudgetUsd: number) {
    super(
      "Council run exceeded budget: $" +
        spentUsd.toFixed(4) +
        " spent/reserved of $" +
        maxBudgetUsd.toFixed(2) +
        " limit.",
    );
    this.name = "BudgetExceededError";
    this.spentUsd = spentUsd;
    this.maxBudgetUsd = maxBudgetUsd;
  }
}

type BudgetRecord = {
  councilId: string;
  maxBudgetUsd: number;
  spentUsd: number;
  callCount: number;
  createdAt: string;
  updatedAt: string;
};

export function getMaxBudgetUsd(): number {
  const raw = process.env.COUNCIL_MAX_BUDGET_USD?.trim();
  const parsed = raw ? Number(raw) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 8;
}

function budgetPath(councilId: string): string {
  return path.join(BUDGET_DIR(), councilId + ".json");
}

async function writeBudgetRecord(
  record: BudgetRecord,
): Promise<void> {
  await mkdir(BUDGET_DIR(), { recursive: true });
  await writeFile(
    budgetPath(record.councilId),
    JSON.stringify(record, null, 2),
    "utf-8",
  );
}

// Synchronous check-and-reserve -- no await between read and write, so
// this cannot race against a concurrent call to itself within the same
// process. Call this immediately before firing a paid model request.
export function reserveBudgetSlot(
  councilId: string,
): void {
  reserveBudgetSlots(councilId, 1);
}

// All-or-nothing reservation of `count` calls (cost-fast). The brief
// reserves its 5 calls at once, so a brief that does not fit its limit is
// stopped before ANY paid request (otherwise 3 calls would be paid for a
// brief that fails anyway). `maxBudgetUsd` sets the limit of a ledger that
// does not exist yet (the brief has its own limit, see briefMaxBudgetUsd).
export function reserveBudgetSlots(
  councilId: string,
  count: number,
  maxBudgetUsdForNewLedger: number = getMaxBudgetUsd(),
): void {
  const existing = reservations.get(visitorScope() + councilId);
  const maxBudgetUsd = existing
    ? existing.maxBudgetUsd
    : maxBudgetUsdForNewLedger;
  const reservedUsd = existing ? existing.reservedUsd : 0;
  const requestedUsd = CONSERVATIVE_CALL_ESTIMATE_USD * Math.max(1, count);

  // Check WITH the new reservation (fix-engine): before, the check
  // ran before adding the estimate, so the last granted call pushed the
  // reserved total over the limit (0.09 + 0.03 = 0.12 > 0.10).
  // The small epsilon keeps exact multiples (3 x 0.03 = 0.09 <= 0.09) from
  // failing on floating-point noise.
  if (
    reservedUsd + requestedUsd >
    maxBudgetUsd + 1e-9
  ) {
    throw new BudgetExceededError(reservedUsd, maxBudgetUsd);
  }

  reservations.set(visitorScope() + councilId, {
    reservedUsd: reservedUsd + requestedUsd,
    maxBudgetUsd: maxBudgetUsd,
  });
}

// Limit for preparing ONE brief (cost-fast). The brief runs before a
// council exists, so it cannot use the council ledger; it gets its own
// ledger per brief text with this limit. Default $1.00: enough for the 5
// reservations ($0.15) plus several failed attempts of the same text, and
// independent of COUNCIL_MAX_BUDGET_USD so a small council limit (e2e $0.10)
// does not block the brief.
export function briefMaxBudgetUsd(): number {
  const raw = process.env.COUNCIL_BRIEF_MAX_BUDGET_USD?.trim();
  const parsed = raw ? Number(raw) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

export type BudgetRetryOffer = {
  // true when the remaining limit covers the guard's reservations for
  // every failed role, i.e. the retry route will not be refused by the guard.
  retryAllowed: boolean;
  // Expected cost of the retry: failed roles x the average real cost of the
  // completed roles of the round (or the flat estimate when unknown).
  retryCostUsd: number;
  budgetRemainingUsd: number;
};

function roundUsd(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

// Answer for a round stopped by the budget (cost-fast): may the missing
// experts be retried within the remaining limit, and for about how much.
export function budgetRetryOffer(
  councilId: string,
  failedCount: number,
  perCallCostUsd: number | null = null,
): BudgetRetryOffer {
  const { spentUsd, maxBudgetUsd } = getBudgetStatus(councilId);
  const remaining = Math.max(0, maxBudgetUsd - spentUsd);
  const count = Math.max(0, failedCount);
  const perCall =
    typeof perCallCostUsd === "number" &&
    Number.isFinite(perCallCostUsd) &&
    perCallCostUsd > 0
      ? perCallCostUsd
      : CONSERVATIVE_CALL_ESTIMATE_USD;

  return {
    retryAllowed:
      count > 0 &&
      count * CONSERVATIVE_CALL_ESTIMATE_USD <= remaining + 1e-9,
    retryCostUsd: roundUsd(count * perCall),
    budgetRemainingUsd: roundUsd(remaining),
  };
}

// Kept async for call-site compatibility with existing await sites;
// internally synchronous -- the reservation itself has no I/O.
export async function assertBudgetAvailable(
  councilId: string,
): Promise<void> {
  reserveBudgetSlot(councilId);
}

// Per-council queue for the on-disk record (in-process).
const recordQueues: Map<string, Promise<void>> = new Map();

async function withRecordLock(
  councilId: string,
  task: () => Promise<void>,
): Promise<void> {
  const previous = recordQueues.get(visitorScope() + councilId) ?? Promise.resolve();
  const current = previous.then(task, task);
  const settled = current.catch(() => undefined);

  recordQueues.set(visitorScope() + councilId, settled);

  try {
    await current;
  } finally {
    if (recordQueues.get(visitorScope() + councilId) === settled) {
      recordQueues.delete(visitorScope() + councilId);
    }
  }
}

async function readCallCount(
  councilId: string,
): Promise<number> {
  try {
    const raw = await readFile(budgetPath(councilId), "utf-8");
    const parsed = JSON.parse(raw) as BudgetRecord;
    return parsed.callCount || 0;
  } catch {
    return 0;
  }
}

// Call after every successful paid model request with its real cost.
// Reconciles the reservation with the actual price and persists to disk
// for restart-survival / inspection.
export async function recordSpend(
  councilId: string,
  costUsd: number,
): Promise<void> {
  if (!Number.isFinite(costUsd) || costUsd < 0) {
    return;
  }

  const existing = reservations.get(visitorScope() + councilId);
  const maxBudgetUsd = existing ? existing.maxBudgetUsd : getMaxBudgetUsd();
  const priorReserved = existing ? existing.reservedUsd : 0;

  // Replace this call's flat estimate with its real cost. Since we don't
  // track per-call reservation identity, this is an approximation that
  // trends toward the true total as more calls complete -- acceptable
  // because the estimate is conservative (usually >= real cost).
  const correctedReserved = Math.max(
    0,
    priorReserved - CONSERVATIVE_CALL_ESTIMATE_USD + costUsd,
  );

  reservations.set(visitorScope() + councilId, {
    reservedUsd: correctedReserved,
    maxBudgetUsd: maxBudgetUsd,
  });

  // The file update is a read-modify-write of callCount; parallel calls
  // for one council are queued so none of them is lost (fix-engine).
  // spentUsd is taken from memory at write time, so the last write wins
  // with the latest total.
  await withRecordLock(councilId, async () => {
    const priorCallCount = await readCallCount(councilId);
    const latest = reservations.get(visitorScope() + councilId);

    await writeBudgetRecord({
      councilId: councilId,
      maxBudgetUsd: maxBudgetUsd,
      spentUsd: latest ? latest.reservedUsd : correctedReserved,
      callCount: priorCallCount + 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  });
}

export function getBudgetStatus(
  councilId: string,
): { spentUsd: number; maxBudgetUsd: number } {
  const existing = reservations.get(visitorScope() + councilId);
  return {
    spentUsd: existing ? existing.reservedUsd : 0,
    maxBudgetUsd: existing ? existing.maxBudgetUsd : getMaxBudgetUsd(),
  };
}
