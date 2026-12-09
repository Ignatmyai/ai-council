// speed-visible (owner mode): the person sees the time of each step.
// - waiting screen: "Этап N из 4 · прошло 0:07", ticking (stub slow mode on every step);
// - decision screen and History: seconds of brief / Round 1 / comparison / Round 2 / final under
//   "Подробнее" of the decision card;
// - History: a skipped Round 2 is "пропущен", an old record without metrics shows "—".
// Screenshots: .e2e-run/screenshots/speed-visible/*.png.
import fs from "node:fs";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

import {
  SHOTS_DIR,
  WIDTHS,
  decideButton,
  expectNoHorizontalScroll,
  stubConfig,
  stubReset,
  viewportFor,
} from "./helpers";

const DIR = path.resolve(SHOTS_DIR, "..", "speed-visible");
const casesFile = path.resolve(__dirname, "..", "..", ".e2e-run", ".data", "cases.json");

const STEP_SECONDS = [/бриф \d/, /раунд 1 \d/, /сравнение \d/, /раунд 2 \d/, /итог \d/];

async function snap(page: Page, name: string) {
  fs.mkdirSync(DIR, { recursive: true });
  if ((page.viewportSize()?.width ?? 1440) < 760) {
    await expectNoHorizontalScroll(page, name);
  }
  await page.screenshot({ path: path.join(DIR, `${name}.png`) });
}

test.beforeEach(async ({ request }) => {
  await stubReset(request);
});

test.afterEach(async ({ request }) => {
  await stubReset(request);
});

for (const width of WIDTHS) {
  test(`waiting screen shows "Этап N из 4" and elapsed; step seconds under «Подробнее» at ${width}px`, async ({
    page,
    request,
  }) => {
    test.setTimeout(240_000);
    await page.setViewportSize(viewportFor(width));
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await stubConfig(request, {
      byStep: {
        brief: "slow:2500",
        round1: "slow:4000",
        compare: "slow:3000",
        round2: "slow:3000",
        final: "slow:3000",
      },
    });

    const question = `Скорость ${width}: нанять второго бэкендера или отдать на аутсорс? ${Date.now()}`;
    await page.goto("/");
    await page.locator("#council-challenge").fill(question);
    await page.getByRole("button", { name: "Подготовить бриф →" }).click();

    // Brief: its own waiting screen, elapsed only (not one of the 4 Council stages).
    await expect(page.getByTestId("brief-elapsed")).toHaveText(/Прошло 0:0\d/);
    await snap(page, `01-brief-waiting-${width}`);
    await expect(page.getByText("Бриф подготовлен")).toBeVisible({ timeout: 60_000 });

    await decideButton(page).click();

    const stage = page.getByTestId("council-stage");
    const elapsed = page.getByTestId("council-elapsed");
    await expect(stage).toContainText("Этап 1 из 4");
    await expect(elapsed).toHaveText(/прошло 0:0\d/);
    const first = await elapsed.textContent();
    // Ticking in the browser while Round 1 is still running (slow:4000).
    await expect(elapsed).not.toHaveText(first ?? "", { timeout: 3_500 });
    await expect(stage).toContainText("Этап 1 из 4");
    await snap(page, `02-stage-1-${width}`);

    await expect(stage).toContainText("Этап 2 из 4", { timeout: 30_000 });
    await expect(stage).toContainText("Этап 3 из 4", { timeout: 30_000 });
    await snap(page, `03-stage-3-${width}`);
    await expect(stage).toContainText("Этап 4 из 4", { timeout: 30_000 });
    // Elapsed counts from the start of Round 1, not from the stage: at least 4+3+3 s by now.
    await expect(elapsed).toHaveText(/прошло 0:(1\d|[2-5]\d)/);

    await expect(page.getByText("Итоговое решение готово")).toBeVisible({ timeout: 60_000 });

    // Decision screen: "Подробнее" of the decision card (under "Открыть заключения экспертов").
    await page.getByRole("button", { name: "Открыть заключения экспертов" }).click();
    const card = page.getByTestId("final-decision-card");
    await card.locator("summary", { hasText: "Подробнее" }).click();
    const times = card.getByTestId("decision-step-times");
    await expect(times).toBeVisible();
    for (const pattern of STEP_SECONDS) {
      await expect(times).toContainText(pattern);
    }
    // With slow mode every step takes seconds, shown as "N,N с".
    await expect(times).toContainText(/раунд 1 [4-9],\d с/);
    await times.scrollIntoViewIfNeeded();
    await snap(page, `04-decision-details-${width}`);

    // History: the same seconds under "Подробнее" of the saved decision.
    await expect
      .poll(
        async () => {
          const payload = (await (await request.get("/api/cases")).json()) as {
            cases: Array<{ runs: Array<{ metrics?: unknown }>; briefVersions: Array<{ sourceText: string }> }>;
          };
          return payload.cases.some(
            (item) => item.briefVersions[0]?.sourceText === question && item.runs[0]?.metrics,
          );
        },
        { timeout: 30_000 },
      )
      .toBe(true);

    await page.goto("/history");
    const article = page.locator("article").filter({ has: page.getByRole("heading", { name: question }) });
    await article.getByRole("button", { name: "Открыть кейс" }).click();
    const decision = article.getByTestId("history-decision");
    await expect(decision).toBeVisible({ timeout: 30_000 });
    await decision.locator("summary", { hasText: "Подробнее" }).click();
    const historyTimes = decision.getByTestId("decision-step-times");
    for (const pattern of STEP_SECONDS) {
      await expect(historyTimes).toContainText(pattern);
    }
    await expect(historyTimes).toContainText(/раунд 1 [4-9],\d с/);
    await historyTimes.scrollIntoViewIfNeeded();
    await snap(page, `05-history-details-${width}`);

    expect(pageErrors).toEqual([]);
  });
}

function seedRecords() {
  const database = JSON.parse(fs.readFileSync(casesFile, "utf8")) as { version: 1; cases: unknown[] };
  const base = {
    summary: "Запись для проверки времени шагов",
    starred: false,
    status: "decision_ready",
    tags: [],
    createdAt: "2026-11-01T10:00:00.000Z",
    updatedAt: "2026-11-01T10:05:00.000Z",
    archivedAt: null,
  };
  const brief = (id: string, sourceText: string) => ({
    id,
    version: 1,
    sourceText,
    preparedBrief: "Бриф",
    domains: [],
    riskLevel: "medium",
    createdAt: base.createdAt,
  });
  const run = (id: string, briefVersionId: string, extra: object) => ({
    id,
    briefVersionId,
    status: "decision_ready",
    coreModelsCompleted: 5,
    coreModelsRequired: 5,
    additionalModels: [],
    providerCostUsd: 0.02,
    totalTokens: 1000,
    decisionSummary: "Краткое решение",
    confidence: 0.7,
    createdAt: base.updatedAt,
    updatedAt: base.updatedAt,
    ...extra,
  });
  const step = (durationMs: number, extra: object = {}) => ({
    durationMs,
    startedAt: null,
    completedAt: null,
    costUsd: null,
    costSource: "none",
    calls: 5,
    callsWithCost: 0,
    ...extra,
  });
  database.cases.push(
    {
      ...base,
      id: "speed-visible-skipped",
      title: "Скорость: второй раунд пропущен",
      briefVersions: [brief("sv-b1", "Скорость: второй раунд пропущен?")],
      runs: [
        run("sv-r1", "sv-b1", {
          metrics: {
            version: 1,
            steps: {
              brief: step(12_300),
              roundOne: step(41_000),
              comparison: step(7_400),
              roundTwo: step(0, { skipped: true }),
              final: step(20_000),
            },
            totalDurationMs: 80_700,
            totalCostUsd: null,
            costSource: "none",
            calls: 17,
            callsWithCost: 0,
            recordedAt: base.updatedAt,
          },
        }),
      ],
    },
    {
      ...base,
      id: "speed-visible-old",
      title: "Скорость: старая запись без времени",
      briefVersions: [brief("sv-b2", "Скорость: старая запись без времени?")],
      runs: [run("sv-r2", "sv-b2", {})],
    },
  );
  fs.writeFileSync(casesFile, JSON.stringify(database, null, 2));
}

test("History: a skipped Round 2 is «пропущен», an old record without metrics shows «—»", async ({ page }) => {
  await page.goto("/history");
  // cases.json exists once the app has saved anything; create it through the API if needed.
  if (!fs.existsSync(casesFile)) {
    fs.mkdirSync(path.dirname(casesFile), { recursive: true });
    fs.writeFileSync(casesFile, JSON.stringify({ version: 1, cases: [] }));
  }
  seedRecords();

  for (const width of WIDTHS) {
    await page.setViewportSize(viewportFor(width));
    await page.goto("/history");

    const skipped = page.locator("article").filter({ hasText: "Скорость: второй раунд пропущен?" });
    await skipped.getByRole("button", { name: "Открыть кейс" }).click();
    const steps = skipped.getByTestId("run-steps");
    await expect(steps).toContainText("раунд 2 пропущен");
    await expect(steps).toContainText("бриф 12,3 с");
    await expect(steps).not.toContainText("раунд 2 0");
    await steps.scrollIntoViewIfNeeded();
    await snap(page, `06-history-skipped-${width}`);

    const old = page.locator("article").filter({ hasText: "Скорость: старая запись без времени?" });
    await old.getByRole("button", { name: "Открыть кейс" }).click();
    await expect(old.getByTestId("run-steps")).toContainText("бриф — · раунд 1 — · сравнение — · раунд 2 — · итог —");
    await expect(old.getByTestId("history-decision-missing")).toBeVisible();
  }
});
