// history-title (byok mode, history in this browser): the same title / subtitle / review label
// rules as the server history. Seeded records cover old data; one real run with a visitor key checks
// what the app itself saves. Screenshots: .e2e-run/screenshots/history-title/byok-<name>-<width>.png.
import fs from "node:fs";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { HISTORY_STORAGE } from "../../components/byok/local-history";
import { REVIEW_REASON_FALLBACK, clipTitle } from "../../lib/cases/history-view";
import {
  SHOTS_DIR,
  WIDTHS,
  decideButton,
  expectNoHorizontalScroll,
  stubReset,
  viewportFor,
} from "./helpers";

const DIR = path.resolve(SHOTS_DIR, "..", "history-title");
const STUB_REVIEW_REASON = "[STUB] The budget decision needs a human owner.";

async function snap(page: Page, name: string) {
  fs.mkdirSync(DIR, { recursive: true });
  if ((page.viewportSize()?.width ?? 1440) < 760) {
    await expectNoHorizontalScroll(page, name);
  }
  await page.screenshot({ path: path.join(DIR, `${name}.png`) });
}

const LONG_QUESTION =
  "Стоит ли нашей команде из 12 человек переводить сервис оплаты на микросервисы в этом квартале, " +
  "если бюджет ограничен, а бэкендеров всего двое и релиз уже через месяц?";

const BASE = {
  summary: "Краткое описание",
  starred: false,
  tags: [],
  createdAt: "2026-11-01T10:00:00.000Z",
  updatedAt: "2026-11-01T10:05:00.000Z",
};

const RUN = {
  status: "decision_ready",
  decisionSummary: "Краткое решение",
  confidence: 0.7,
  providerCostUsd: 0.1,
  createdAt: "2026-11-01T10:05:00.000Z",
};

const brief = (id: string, sourceText: string) => ({
  id,
  version: 1,
  sourceText,
  preparedBrief: "Бриф",
  domains: [],
  riskLevel: "medium",
  createdAt: BASE.createdAt,
});

const SEEDED = {
  version: 1,
  decisions: {},
  cases: [
    {
      ...BASE,
      id: "byok-title-flagged",
      title: "Необходимо провести анализ перехода на микросервисы",
      status: "needs_human_review",
      briefVersions: [brief("b1", LONG_QUESTION)],
      runs: [{ ...RUN, id: "r1", humanReviewRequired: true, humanReviewReason: "Бюджет утверждает финдиректор." }],
    },
    {
      ...BASE,
      id: "byok-title-old",
      title: "Необходимо провести анализ старой записи",
      status: "needs_human_review",
      briefVersions: [brief("b2", "Старый вопрос из браузера?")],
      runs: [{ ...RUN, id: "r2" }],
    },
    {
      ...BASE,
      id: "byok-title-no-brief",
      title: "Запись без исходного вопроса",
      status: "needs_human_review",
      runs: [{ ...RUN, id: "r3", humanReviewRequired: true }],
    },
  ],
};

test.beforeEach(async ({ request }) => {
  await stubReset(request);
});

for (const width of WIDTHS) {
  test(`byok History: question as title, brief subtitle, review label only on the flag at ${width}px`, async ({ page }) => {
    await page.setViewportSize(viewportFor(width));
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.addInitScript(
      ([key, value]) => window.localStorage.setItem(key, value),
      [HISTORY_STORAGE, JSON.stringify(SEEDED)] as const,
    );
    await page.goto("/history");
    await expect(page.getByTestId("byok-history-panel")).toBeVisible({ timeout: 30_000 });

    const cards = page.locator("article");
    await expect(cards).toHaveCount(3);

    const flagged = cards.nth(0);
    await expect(flagged.getByRole("heading", { level: 2 })).toHaveText(clipTitle(LONG_QUESTION));
    await expect(flagged.getByTestId("history-brief-title")).toHaveText(
      "Необходимо провести анализ перехода на микросервисы",
    );
    await expect(flagged.getByText("Требует проверки", { exact: true })).toBeVisible();
    await expect(flagged.getByTestId("history-review-reason")).toContainText("Бюджет утверждает финдиректор.");

    const old = cards.nth(1);
    await expect(old.getByRole("heading", { level: 2 })).toHaveText("Старый вопрос из браузера?");
    await expect(old.getByText("Решение готово", { exact: true })).toBeVisible();
    await expect(old.getByTestId("history-review-reason")).toHaveCount(0);

    // No brief versions in the stored record: saved title, neutral review explanation, no crash.
    const noBrief = cards.nth(2);
    await expect(noBrief.getByRole("heading", { level: 2 })).toHaveText("Запись без исходного вопроса");
    await expect(noBrief.getByTestId("history-review-reason")).toContainText(REVIEW_REASON_FALLBACK);

    await flagged.scrollIntoViewIfNeeded();
    await snap(page, `byok-01-history-seeded-${width}`);
    expect(pageErrors).toEqual([]);
  });
}

test("byok History: a real run saves the question as the title and the chair's reason", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize(viewportFor(1440));
  const question =
    `Вопрос свой ключ ${Date.now()}-${Math.floor(Math.random() * 1e6)}: стоит ли нашей команде ` +
    "переводить сервис оплаты на микросервисы в этом квартале, если бюджет ограничен?";

  await page.goto("/");
  await expect(page.getByTestId("byok-key-screen")).toBeVisible({ timeout: 30_000 });
  await page.locator("#byok-key").fill(`sk-or-v1-HISTORYTITLE${Date.now()}`);
  await page.getByRole("button", { name: "Проверить ключ и продолжить →" }).click();
  await page.locator("#council-challenge").fill(question);
  await page.getByRole("button", { name: "Подготовить бриф →" }).click();
  await expect(page.getByText("Бриф подготовлен")).toBeVisible({ timeout: 60_000 });
  await decideButton(page).click();
  await expect(page.getByText("Итоговое решение готово")).toBeVisible({ timeout: 120_000 });

  await page.goto("/history");
  const card = page.locator("article").filter({
    has: page.getByRole("heading", { name: clipTitle(question), exact: true }),
  });
  await expect(card).toHaveCount(1, { timeout: 30_000 });
  await expect(card.getByTestId("history-brief-title")).toContainText("[STUB]");
  await expect(card.getByText("Требует проверки", { exact: true })).toBeVisible();
  await expect(card.getByTestId("history-review-reason")).toContainText(STUB_REVIEW_REASON);
  await card.scrollIntoViewIfNeeded();
  await snap(page, "byok-02-history-real-run-1440");
});
