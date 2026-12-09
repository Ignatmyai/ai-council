// speed-visible (byok mode, history in this browser): a real run with a visitor key shows the
// stage counter while waiting, the step seconds under «Подробнее» on the decision screen and in the
// browser history; seeded records: a skipped Round 2 is «пропущен», an old record shows «—».
import fs from "node:fs";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { HISTORY_STORAGE } from "../../components/byok/local-history";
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
const STEP_SECONDS = [/бриф \d/, /раунд 1 \d/, /сравнение \d/, /раунд 2 \d/, /итог \d/];

async function snap(page: Page, name: string) {
  fs.mkdirSync(DIR, { recursive: true });
  if ((page.viewportSize()?.width ?? 1440) < 760) {
    await expectNoHorizontalScroll(page, name);
  }
  await page.screenshot({ path: path.join(DIR, `${name}.png`) });
}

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

const CARD = {
  decisionId: "dec-sv",
  protocolVersion: "test",
  recommendation: { summary: "Сохранённое решение", rationale: ["Причина"] },
  agreement: { value: 0.9, agreedPoints: 3, disagreements: 0 },
  confidence: { value: 0.8, level: "High", rationale: "Все согласны" },
  remainingDissent: [],
  risks: [],
  nextActions: ["Шаг"],
  humanReview: { required: false, reason: "" },
  execution: { roundsUsed: 1, providerCostUsd: 0.01, totalTokens: 100, durationMs: 1000, status: "ok" },
};

const brief = (id: string, sourceText: string) => ({
  id,
  version: 1,
  sourceText,
  preparedBrief: "Бриф",
  domains: [],
  riskLevel: "medium",
  createdAt: "2026-11-01T10:00:00.000Z",
});

const BASE = {
  summary: "Краткое описание",
  starred: false,
  status: "decision_ready",
  tags: [],
  createdAt: "2026-11-01T10:00:00.000Z",
  updatedAt: "2026-11-01T10:05:00.000Z",
};

const RUN = {
  status: "decision_ready",
  decisionSummary: "Краткое решение",
  confidence: 0.8,
  providerCostUsd: 0.01,
  createdAt: "2026-11-01T10:05:00.000Z",
};

const SEEDED = {
  version: 1,
  decisions: { "sv-r1": CARD },
  cases: [
    {
      ...BASE,
      id: "sv-skipped",
      title: "Второй раунд пропущен",
      briefVersions: [brief("sv-b1", "Браузер: второй раунд пропущен?")],
      runs: [
        {
          ...RUN,
          id: "sv-r1",
          metrics: {
            version: 1,
            steps: {
              brief: step(9_800),
              roundOne: step(38_000),
              comparison: step(6_100),
              roundTwo: step(0, { skipped: true }),
              final: step(19_500),
            },
            totalDurationMs: 73_400,
            totalCostUsd: null,
            costSource: "none",
            calls: 17,
            callsWithCost: 0,
            recordedAt: "2026-11-01T10:05:00.000Z",
          },
        },
      ],
    },
    {
      ...BASE,
      id: "sv-old",
      title: "Старая запись",
      briefVersions: [brief("sv-b2", "Браузер: старая запись без времени?")],
      runs: [{ ...RUN, id: "sv-r2" }],
    },
  ],
};

test.beforeEach(async ({ request }) => {
  await stubReset(request);
});

test.afterEach(async ({ request }) => {
  await stubReset(request);
});

for (const width of WIDTHS) {
  test(`byok History: skipped Round 2 «пропущен» under «Подробнее», old record «—» at ${width}px`, async ({ page }) => {
    await page.setViewportSize(viewportFor(width));
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.addInitScript(
      ([key, value]) => window.localStorage.setItem(key, value),
      [HISTORY_STORAGE, JSON.stringify(SEEDED)] as const,
    );
    await page.goto("/history");
    await expect(page.getByTestId("byok-history-panel")).toBeVisible({ timeout: 30_000 });

    const skipped = page.locator("article").filter({ hasText: "Браузер: второй раунд пропущен?" });
    await skipped.getByRole("button", { name: "Открыть кейс" }).click();
    const decision = skipped.getByTestId("history-decision");
    await decision.locator("summary", { hasText: "Подробнее" }).click();
    const times = decision.getByTestId("decision-step-times");
    await expect(times).toHaveText(
      "Время по шагам: бриф 9,8 с · раунд 1 38,0 с · сравнение 6,1 с · раунд 2 пропущен · итог 19,5 с",
    );
    await times.scrollIntoViewIfNeeded();
    await snap(page, `byok-01-history-skipped-${width}`);

    const old = page.locator("article").filter({ hasText: "Браузер: старая запись без времени?" });
    await old.getByRole("button", { name: "Открыть кейс" }).click();
    await expect(old.getByTestId("run-steps")).toContainText("бриф — · раунд 1 — · сравнение — · раунд 2 — · итог —");
    expect(pageErrors).toEqual([]);
  });
}

test("byok: stage counter while waiting, step seconds on the decision screen and in browser history", async ({
  page,
  request,
}) => {
  test.setTimeout(240_000);
  await page.setViewportSize(viewportFor(390));
  await stubConfig(request, { byStep: { round1: "slow:3000", compare: "slow:2000", round2: "slow:2000", final: "slow:2000" } });

  const question = `Свой ключ скорость ${Date.now()}: переводить оплату на микросервисы в этом квартале?`;
  await page.goto("/");
  await expect(page.getByTestId("byok-key-screen")).toBeVisible({ timeout: 30_000 });
  await page.locator("#byok-key").fill(`sk-or-v1-SPEEDVISIBLE${Date.now()}`);
  await page.getByRole("button", { name: "Проверить ключ и продолжить →" }).click();
  await page.locator("#council-challenge").fill(question);
  await page.getByRole("button", { name: "Подготовить бриф →" }).click();
  await expect(page.getByText("Бриф подготовлен")).toBeVisible({ timeout: 60_000 });
  await decideButton(page).click();

  await expect(page.getByTestId("council-stage")).toContainText("Этап 1 из 4");
  await expect(page.getByTestId("council-elapsed")).toHaveText(/прошло 0:\d\d/);
  await snap(page, "byok-02-stage-1-390");
  await expect(page.getByTestId("council-stage")).toContainText("Этап 4 из 4", { timeout: 60_000 });
  await expect(page.getByText("Итоговое решение готово")).toBeVisible({ timeout: 120_000 });

  await page.getByRole("button", { name: "Открыть заключения экспертов" }).click();
  const card = page.getByTestId("final-decision-card");
  await card.locator("summary", { hasText: "Подробнее" }).click();
  for (const pattern of STEP_SECONDS) {
    await expect(card.getByTestId("decision-step-times")).toContainText(pattern);
  }

  await page.goto("/history");
  const article = page.locator("article").filter({ has: page.getByRole("heading", { name: question }) });
  await expect(article).toHaveCount(1, { timeout: 30_000 });
  await article.getByRole("button", { name: "Открыть кейс" }).click();
  const decision = article.getByTestId("history-decision");
  await decision.locator("summary", { hasText: "Подробнее" }).click();
  const times = decision.getByTestId("decision-step-times");
  for (const pattern of STEP_SECONDS) {
    await expect(times).toContainText(pattern);
  }
  await times.scrollIntoViewIfNeeded();
  await snap(page, "byok-03-history-real-run-390");
});
