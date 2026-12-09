// cost-speed: after a full run on the stub, History shows the time per step and the cost
// with its source; an old record (saved before these fields existed) shows "—".
import fs from "node:fs";
import path from "node:path";

import { expect, test } from "@playwright/test";

const STUB = `http://127.0.0.1:${process.env.E2E_STUB_PORT || 4100}`;
const shotsDir = path.resolve(__dirname, "..", "..", "..", "..", ".e2e-run", "screenshots", "cost-speed");
// playwright.config.ts starts Next with apps/web/.e2e-run as its working directory.
const casesFile = path.resolve(__dirname, "..", "..", ".e2e-run", ".data", "cases.json");

type StoredRun = { metrics?: { totalDurationMs: number | null; totalCostUsd: number | null; costSource: string } };
type StoredCase = { id: string; title: string; runs: StoredRun[] };

function addOldRecord() {
  const database = JSON.parse(fs.readFileSync(casesFile, "utf8")) as { version: 1; cases: unknown[] };
  // Shape of a case saved by the live service before cost-speed (no `metrics` on the run).
  database.cases.push({
    id: "old-case-cost-speed-e2e",
    title: "Старая запись без времени и стоимости",
    summary: "Запись в старом формате",
    starred: false,
    status: "needs_human_review",
    tags: [],
    createdAt: "2026-11-01T10:00:00.000Z",
    updatedAt: "2026-11-01T10:05:00.000Z",
    archivedAt: null,
    briefVersions: [
      {
        id: "old-brief-cost-speed-e2e",
        version: 1,
        sourceText: "Старый исходный текст кейса",
        preparedBrief: "Старый бриф",
        domains: [],
        riskLevel: "medium",
        createdAt: "2026-11-01T10:00:00.000Z",
      },
    ],
    runs: [
      {
        id: "old-run-cost-speed-e2e",
        briefVersionId: "old-brief-cost-speed-e2e",
        status: "decision_ready",
        coreModelsCompleted: 5,
        coreModelsRequired: 5,
        additionalModels: [],
        providerCostUsd: 0.42,
        totalTokens: 12345,
        decisionSummary: "Старое решение",
        confidence: 0.6,
        createdAt: "2026-11-01T10:05:00.000Z",
        updatedAt: "2026-11-01T10:05:00.000Z",
      },
    ],
  });
  fs.writeFileSync(casesFile, JSON.stringify(database, null, 2));
}

test.beforeEach(async ({ request }) => {
  await request.post(`${STUB}/__stub/reset`);
});

test("history shows time per step and cost after a full run on the stub", async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");

  const title = `Cost-speed e2e: hire a second backend developer or outsource? ${Date.now()}`;
  await page.locator("#council-challenge").fill(title);
  await page.getByRole("button", { name: "Подготовить бриф →" }).click();

  const decide = page.getByRole("button", { name: "Получить решение →" });
  await expect(decide).toBeEnabled({ timeout: 60_000 });
  await decide.click();

  await expect(page.getByText("[STUB] Run a one-week pilot with fixed success metrics, then decide.").first()).toBeVisible({
    timeout: 90_000,
  });

  // The page saves the run to History after the Decision Card; wait until it is there with metrics.
  let saved: StoredCase | undefined;
  await expect
    .poll(
      async () => {
        const payload = (await (await request.get("/api/cases")).json()) as { cases: StoredCase[] };
        saved = payload.cases.find((item) => item.runs[0]?.metrics);
        return Boolean(saved);
      },
      { timeout: 30_000 },
    )
    .toBe(true);

  const metrics = saved!.runs[0].metrics!;
  expect(metrics.totalDurationMs).toBeGreaterThan(0);
  expect(metrics.totalCostUsd).toBeGreaterThan(0); // the stub returns usage.cost > 0
  expect(metrics.costSource).toBe("openrouter");

  addOldRecord();

  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.goto("/history");

    const newCase = page.locator("article").filter({ has: page.locator("[data-testid=run-cost]") }).first();
    await expect(newCase.getByTestId("run-duration")).toContainText(/Время: \d/);
    await expect(newCase.getByTestId("run-cost")).toContainText(/Стоимость: \$\d+\.\d+ \(по данным сервиса моделей\)/);

    await newCase.getByRole("button", { name: "Открыть кейс" }).click();
    const steps = newCase.getByTestId("run-steps");
    await expect(steps).toContainText(/бриф \d/);
    await expect(steps).toContainText(/раунд 1 \d/);
    await expect(steps).toContainText(/сравнение \d/);
    await expect(steps).toContainText(/раунд 2 \d/);
    await expect(steps).toContainText(/итог \d/);
    await expect(steps).toContainText("(по данным сервиса моделей)");

    const oldCase = page.locator("article").filter({ hasText: "Старая запись без времени и стоимости" });
    await expect(oldCase.getByTestId("run-duration")).toHaveText("Время: —");
    await expect(oldCase.getByTestId("run-cost")).toHaveText("Стоимость: —");

    // The app scrolls inside its own container, so fullPage does not reach below the first screen:
    // one shot of the top of the page, one scrolled to the step times of the opened case.
    await page.screenshot({ path: path.join(shotsDir, `history-${width}.png`), fullPage: true });
    await steps.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(shotsDir, `history-${width}-steps.png`) });
    await oldCase.scrollIntoViewIfNeeded();
    await oldCase.screenshot({ path: path.join(shotsDir, `history-${width}-old-record.png`) });
  }
});
