// cost-fast: the "≈ N минут, ≈ $N" line above the start button, and the brief budget stop.
// The budget stop of a round with the retry price is covered in customer-budget.spec.ts (it runs
// its own Next server with a small council limit).
import path from "node:path";

import { expect, test, type APIRequestContext } from "@playwright/test";

import {
  WIDTHS,
  decideButton,
  prepareBrief,
  seen,
  shot,
  stubReset,
  uniqueChallenge,
  viewportFor,
} from "./helpers";

// .e2e-run/screenshots/cost-fast
const SHOTS = path.resolve(__dirname, "..", "..", "..", "..", ".e2e-run", "screenshots", "cost-fast");

const LINE = /^≈ \d+ минут[аы]?, (≈ \$\d+\.\d\d|< \$0\.01) · (по прошлым запускам|примерная оценка)$/;

type Estimate = { source: "history" | "default"; runs: number; durationMs: number; costUsd: number };

async function apiEstimate(request: APIRequestContext): Promise<Estimate> {
  const response = await request.get("/api/council/estimate");
  expect(response.ok()).toBeTruthy();
  return (await response.json()) as Estimate;
}

function label(source: Estimate["source"]) {
  return source === "history" ? "по прошлым запускам" : "примерная оценка";
}

test.describe("estimate above the start button", () => {
  for (const width of WIDTHS) {
    test(`the brief step shows time and cost before the council at ${width}px`, async ({ page, request }) => {
      await page.setViewportSize(viewportFor(width));
      await stubReset(request);
      await prepareBrief(page, uniqueChallenge(`estimate-${width}`));

      const expected = await apiEstimate(request);
      const line = page.getByTestId("council-estimate");
      await seen(page, line, "estimate line");
      await expect(line).toHaveText(LINE);
      await expect(line).toContainText(label(expected.source));
      if (expected.source === "default") {
        // Fixed estimate (lib/cases/run-estimate.ts DEFAULT_COUNCIL_ESTIMATE).
        await expect(line).toHaveText("≈ 4 минуты, ≈ $0.36 · примерная оценка");
      }
      // The line is above the button, in the same column.
      const lineBox = await line.boundingBox();
      const buttonBox = await decideButton(page).boundingBox();
      expect(lineBox && buttonBox && lineBox.y + lineBox.height <= buttonBox.y).toBeTruthy();
      await shot(page, `01-estimate-${expected.source}-${width}`, SHOTS);
    });
  }

  test("after a finished council the estimate comes from past runs", async ({ page, request }) => {
    test.setTimeout(180_000);
    await page.setViewportSize(viewportFor(1440));
    await stubReset(request);
    await prepareBrief(page, uniqueChallenge("estimate-run"));
    await decideButton(page).click();
    await expect(page.getByText("Итоговое решение готово")).toBeVisible({ timeout: 90_000 });

    // The run (with metrics) is saved right after the decision.
    await expect.poll(async () => (await apiEstimate(request)).source, { timeout: 15_000 }).toBe("history");
    const expected = await apiEstimate(request);
    expect(expected.runs).toBeGreaterThanOrEqual(1);

    for (const width of WIDTHS) {
      await page.setViewportSize(viewportFor(width));
      await prepareBrief(page, uniqueChallenge(`estimate-history-${width}`));
      const line = page.getByTestId("council-estimate");
      await seen(page, line, "estimate line from history");
      await expect(line).toHaveText(LINE);
      await expect(line).toContainText("по прошлым запускам");
      await shot(page, `02-estimate-history-${width}`, SHOTS);
    }
  });
});

test.describe("brief budget stop", () => {
  for (const width of WIDTHS) {
    test(`the brief stopped by its budget limit says so in plain words at ${width}px`, async ({ page }) => {
      await page.setViewportSize(viewportFor(width));
      // Same answer as app/api/briefs/prepare for BriefBudgetError (checked in tests/unit/cost-fast.test.ts);
      // a real one needs a server with COUNCIL_BRIEF_MAX_BUDGET_USD < $0.15.
      await page.route("**/api/briefs/prepare", (route) =>
        route.fulfill({
          status: 409,
          contentType: "application/json",
          body: JSON.stringify({
            error: "Brief budget limit reached: $0.0000 spent/reserved of $0.10 limit.",
            errorCode: "budget_exhausted",
            budgetScope: "brief",
            budgetLimitUsd: 0.1,
            budgetSpentUsd: 0,
          }),
        }),
      );

      await page.goto("/");
      await page.locator("#council-challenge").fill(uniqueChallenge(`brief-budget-${width}`));
      await page.getByRole("button", { name: "Подготовить бриф →" }).click();
      const message = page.getByText(
        "Достигнут лимит бюджета на подготовку брифа ($0.10). Модели не вызывались, деньги не потрачены.",
        { exact: false },
      );
      await seen(page, message, "brief budget message");
      await expect(page.getByText("Brief budget limit reached")).toHaveCount(0);
      await shot(page, `03-brief-budget-${width}`, SHOTS);
    });
  }
});
