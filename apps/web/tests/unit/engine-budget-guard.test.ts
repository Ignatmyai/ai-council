// lib/council/budget-guard.ts — hard budget stop per councilId.
// Tests run against a temporary .data folder (see helpers/sandbox.ts).

import { readFile } from "node:fs/promises";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createSandbox, type Sandbox } from "./helpers/sandbox";

type BudgetModule = typeof import("@/lib/council/budget-guard");

let sandbox: Sandbox;
let budget: BudgetModule;
let counter = 0;

function councilId(): string {
  counter += 1;
  return `council-budget-test-${counter}`;
}

async function loadWithLimit(limitUsd?: string) {
  sandbox = await createSandbox(
    limitUsd === undefined ? {} : { COUNCIL_MAX_BUDGET_USD: limitUsd },
  );
  budget = await import("@/lib/council/budget-guard");
}

afterEach(async () => {
  await sandbox.cleanup();
});

describe("budget-guard: limit from env", () => {
  beforeEach(async () => {
    await loadWithLimit();
  });

  it("defaults to $8 when COUNCIL_MAX_BUDGET_USD is not set", () => {
    expect(budget.getBudgetStatus(councilId())).toEqual({ spentUsd: 0, maxBudgetUsd: 8 });
  });

  it("ignores a non-numeric, zero or negative limit and keeps $8", () => {
    for (const raw of ["abc", "0", "-5", "   "]) {
      process.env.COUNCIL_MAX_BUDGET_USD = raw;
      expect(budget.getBudgetStatus(councilId()).maxBudgetUsd).toBe(8);
    }
  });

  it("reads a valid limit at the moment the councilId is first seen", () => {
    process.env.COUNCIL_MAX_BUDGET_USD = "0.5";
    const id = councilId();
    budget.reserveBudgetSlot(id);
    process.env.COUNCIL_MAX_BUDGET_USD = "100";
    // The limit is frozen in the in-memory reservation for this council.
    expect(budget.getBudgetStatus(id)).toEqual({ spentUsd: 0.03, maxBudgetUsd: 0.5 });
  });
});

describe("budget-guard: reservations", () => {
  beforeEach(async () => {
    await loadWithLimit("0.1");
  });

  // fix-engine (defect 4): the check now includes the new $0.03, so a
  // call is allowed only while reserved + 0.03 <= limit (was: reserved < limit).
  it("reserves a flat $0.03 per call and throws BudgetExceededError once reserved + $0.03 > limit", () => {
    const id = councilId();
    budget.reserveBudgetSlot(id); // 0.00 -> 0.03
    budget.reserveBudgetSlot(id); // 0.03 -> 0.06
    budget.reserveBudgetSlot(id); // 0.06 -> 0.09 (0.09 <= 0.10)

    expect(() => budget.reserveBudgetSlot(id)).toThrow(budget.BudgetExceededError);

    try {
      budget.reserveBudgetSlot(id);
    } catch (error) {
      expect(error).toBeInstanceOf(budget.BudgetExceededError);
      const exceeded = error as InstanceType<BudgetModule["BudgetExceededError"]>;
      expect(exceeded.maxBudgetUsd).toBe(0.1);
      expect(exceeded.spentUsd).toBeCloseTo(0.09, 10);
      expect(exceeded.message).toContain("$0.10 limit");
    }
  });

  it("keeps budgets of different councils independent", () => {
    const a = councilId();
    const b = councilId();
    for (let i = 0; i < 3; i += 1) budget.reserveBudgetSlot(a);
    expect(() => budget.reserveBudgetSlot(a)).toThrow(budget.BudgetExceededError);
    expect(() => budget.reserveBudgetSlot(b)).not.toThrow();
  });

  it("parallel calls (Promise.allSettled of 50 assertBudgetAvailable) cannot pass the check more often than sequential ones", async () => {
    const id = councilId();
    const results = await Promise.allSettled(
      Array.from({ length: 50 }, () => budget.assertBudgetAvailable(id)),
    );

    const granted = results.filter((r) => r.status === "fulfilled").length;
    const rejected = results.filter((r) => r.status === "rejected");

    // Same count as the sequential case above: the check is synchronous,
    // there is no read/write race inside one process.
    expect(granted).toBe(3);
    expect(rejected).toHaveLength(47);
    for (const r of rejected) {
      expect((r as PromiseRejectedResult).reason).toBeInstanceOf(budget.BudgetExceededError);
    }
  });

  // БЫЛ ДЕФЕКТ (исправлен в fix-engine): budget-guard.ts:109 checks `reservedUsd >= max`
  // BEFORE adding the new $0.03, so the last granted call pushes the
  // reservation over the limit (0.09 + 0.03 = 0.12 > 0.10). With 50 parallel
  // calls the reserved total ends at $0.12 for a $0.10 limit.
  it("ИСПРАВЛЕНО (fix-engine): reserved total never exceeds the limit, even with 50 parallel reservations", async () => {
    const id = councilId();
    await Promise.allSettled(
      Array.from({ length: 50 }, () => budget.assertBudgetAvailable(id)),
    );
    expect(budget.getBudgetStatus(id).spentUsd).toBeLessThanOrEqual(0.1);
  });
});

describe("budget-guard: recordSpend", () => {
  beforeEach(async () => {
    await loadWithLimit("1");
  });

  it("replaces the flat estimate with the real cost and persists a record in .data/council-budget", async () => {
    const id = councilId();
    budget.reserveBudgetSlot(id);
    await budget.recordSpend(id, 0.01);

    expect(budget.getBudgetStatus(id).spentUsd).toBeCloseTo(0.01, 10);

    const record = JSON.parse(
      await readFile(path.join(sandbox.dataDir, "council-budget", `${id}.json`), "utf-8"),
    );
    expect(record).toMatchObject({ councilId: id, maxBudgetUsd: 1, callCount: 1 });
    expect(record.spentUsd).toBeCloseTo(0.01, 10);
  });

  it("ignores NaN, Infinity and negative costs (reservation stays)", async () => {
    const id = councilId();
    budget.reserveBudgetSlot(id);
    await budget.recordSpend(id, Number.NaN);
    await budget.recordSpend(id, Number.POSITIVE_INFINITY);
    await budget.recordSpend(id, -1);
    expect(budget.getBudgetStatus(id).spentUsd).toBeCloseTo(0.03, 10);
  });

  it("never goes below zero when spend is recorded without a reservation", async () => {
    const id = councilId();
    await budget.recordSpend(id, 0.001);
    expect(budget.getBudgetStatus(id).spentUsd).toBe(0);
  });

  it("an expensive real call blocks further reservations", async () => {
    const id = councilId();
    budget.reserveBudgetSlot(id);
    await budget.recordSpend(id, 1.5);
    expect(() => budget.reserveBudgetSlot(id)).toThrow(budget.BudgetExceededError);
  });

  it("parallel reserve + recordSpend of 20 calls: in-memory total equals the sum of real costs", async () => {
    const id = councilId();
    await Promise.all(
      Array.from({ length: 20 }, async () => {
        await budget.assertBudgetAvailable(id);
        await budget.recordSpend(id, 0.01);
      }),
    );
    expect(budget.getBudgetStatus(id).spentUsd).toBeCloseTo(0.2, 10);
  });

  // БЫЛ ДЕФЕКТ (исправлен в fix-engine): budget-guard.ts:168-177 — recordSpend does
  // read-modify-write of callCount without a lock; parallel calls read the
  // same old value, so the persisted callCount is lower than the real number
  // of paid calls (telemetry only, the gate itself uses memory).
  it("ИСПРАВЛЕНО (fix-engine): persisted callCount equals the number of parallel recordSpend calls", async () => {
    const id = councilId();
    await Promise.all(
      Array.from({ length: 20 }, async () => {
        await budget.assertBudgetAvailable(id);
        await budget.recordSpend(id, 0.01);
      }),
    );
    const record = JSON.parse(
      await readFile(path.join(sandbox.dataDir, "council-budget", `${id}.json`), "utf-8"),
    );
    expect(record.callCount).toBe(20);
  });
});
