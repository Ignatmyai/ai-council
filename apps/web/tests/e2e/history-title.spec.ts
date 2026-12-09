// history-title (owner mode): the History card title is the person's question (first 120
// characters, cut with «…»), the brief's phrasing is the subtitle, "Требует проверки" appears only when
// the chair explicitly flagged human review and shows the reason as visible text (works on a phone).
// Screenshots: .e2e-run/screenshots/history-title/<name>-<width>.png.
import fs from "node:fs";
import path from "node:path";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { REVIEW_REASON_FALLBACK, clipTitle } from "../../lib/cases/history-view";
import {
  SHOTS_DIR,
  STUB_FINAL_SUMMARY,
  WIDTHS,
  decideButton,
  expectNoHorizontalScroll,
  prepareBrief,
  press,
  seen,
  stubReset,
  viewportFor,
} from "./helpers";

const DIR = path.resolve(SHOTS_DIR, "..", "history-title");

// tests/stub-openrouter/server.mjs, finalPayload.
const STUB_REVIEW_REASON = "[STUB] The budget decision needs a human owner.";

async function snap(page: Page, name: string, target: Locator) {
  fs.mkdirSync(DIR, { recursive: true });
  await target.scrollIntoViewIfNeeded();
  if ((page.viewportSize()?.width ?? 1440) < 760) {
    await expectNoHorizontalScroll(page, name);
  }
  await page.screenshot({ path: path.join(DIR, `${name}.png`) });
}

// A long question (> 120 characters) that starts with a unique marker, so the card is easy to find.
function longQuestion(label: string) {
  return (
    `Вопрос ${label} ${Date.now()}-${Math.floor(Math.random() * 1e6)}: стоит ли нашей команде из 12 человек ` +
    "переводить сервис оплаты на микросервисы в этом квартале, если бюджет ограничен, а бэкендеров всего двое?"
  );
}

test.beforeEach(async ({ request }) => {
  await stubReset(request);
});

for (const width of WIDTHS) {
  test(`History title = the question, brief as subtitle, review label with reason at ${width}px`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize(viewportFor(width));

    const question = longQuestion(`заголовок-${width}`);
    expect(question.length).toBeGreaterThan(120);
    await prepareBrief(page, question);
    await expect(decideButton(page)).toBeEnabled();
    await decideButton(page).click();
    await seen(page, page.getByText("Итоговое решение готово"), "Итоговое решение готово", 90_000);

    await page.goto("/history");
    const title = clipTitle(question);
    const caseCard = page.locator("article").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
    await expect(caseCard).toHaveCount(1, { timeout: 30_000 });

    const heading = caseCard.getByRole("heading", { level: 2 });
    await expect(heading).toHaveText(title);
    expect(title.length).toBeLessThanOrEqual(120);
    expect(title.endsWith("…")).toBe(true);

    // The brief's phrasing of the decision (stub: "[STUB] ...") is the subtitle, not the title.
    const subtitle = caseCard.getByTestId("history-brief-title");
    await seen(page, subtitle, "brief subtitle");
    await expect(subtitle).toContainText("[STUB]");
    await expect(heading).not.toContainText("[STUB]");

    // The stub chair flags human review explicitly with a reason: label + visible reason.
    const chip = caseCard.getByText("Требует проверки", { exact: true });
    await seen(page, chip, "review label");
    const reason = caseCard.getByTestId("history-review-reason");
    await seen(page, reason, "review reason");
    await expect(reason).toContainText(STUB_REVIEW_REASON);
    await expect(chip).toHaveAttribute("title", STUB_REVIEW_REASON);
    await seen(page, caseCard.getByText(STUB_FINAL_SUMMARY), "short decision stays");
    await snap(page, `01-history-title-${width}`, caseCard);
  });
}

// Data replaced in the browser only (page.route): old records and edge cases of the label.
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
  confidence: 0.6,
  providerCostUsd: 0.42,
  createdAt: "2026-11-01T10:05:00.000Z",
};

const MOCK_CASES = [
  {
    // Saved before history-title: review status set automatically, no flag in the run.
    ...BASE,
    id: "title-old-auto-review",
    title: "Необходимо провести анализ старой записи",
    status: "needs_human_review",
    briefVersions: [
      { id: "b1", version: 1, sourceText: "Старый вопрос человека?", preparedBrief: "Бриф", domains: [], riskLevel: "medium", createdAt: BASE.createdAt },
    ],
    runs: [{ ...RUN, id: "r1" }],
  },
  {
    // Old record without brief versions at all: the saved title stays.
    ...BASE,
    id: "title-no-question",
    title: "Запись без исходного вопроса",
    status: "decision_ready",
    briefVersions: [],
    runs: [{ ...RUN, id: "r2" }],
  },
  {
    // Explicit flag, no reason: neutral explanation.
    ...BASE,
    id: "title-flag-no-reason",
    title: "Необходимо оценить запуск",
    status: "needs_human_review",
    briefVersions: [
      { id: "b3", version: 1, sourceText: "Запускать ли продукт в декабре?", preparedBrief: "Бриф", domains: [], riskLevel: "medium", createdAt: BASE.createdAt },
    ],
    runs: [{ ...RUN, id: "r3", humanReviewRequired: true, humanReviewReason: "" }],
  },
];

for (const width of WIDTHS) {
  test(`History old records and label without reason at ${width}px`, async ({ page }) => {
    await page.setViewportSize(viewportFor(width));
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.route("**/api/cases", (route) =>
      route.request().method() === "GET"
        ? route.fulfill({ json: { cases: MOCK_CASES, total: MOCK_CASES.length } })
        : route.continue(),
    );
    await page.goto("/history");

    const cards = page.locator("article");
    await expect(cards).toHaveCount(3, { timeout: 30_000 });

    const oldCard = cards.nth(0);
    await expect(oldCard.getByRole("heading", { level: 2 })).toHaveText("Старый вопрос человека?");
    await expect(oldCard.getByTestId("history-brief-title")).toHaveText("Необходимо провести анализ старой записи");
    await expect(oldCard.getByText("Решение готово", { exact: true })).toBeVisible();
    await expect(oldCard.getByText("Требует проверки")).toHaveCount(0);
    await expect(oldCard.getByTestId("history-review-reason")).toHaveCount(0);

    const noQuestion = cards.nth(1);
    await expect(noQuestion.getByRole("heading", { level: 2 })).toHaveText("Запись без исходного вопроса");
    await expect(noQuestion.getByTestId("history-brief-title")).toHaveCount(0);

    const noReason = cards.nth(2);
    await expect(noReason.getByRole("heading", { level: 2 })).toHaveText("Запускать ли продукт в декабре?");
    await expect(noReason.getByText("Требует проверки", { exact: true })).toBeVisible();
    await expect(noReason.getByTestId("history-review-reason")).toContainText(REVIEW_REASON_FALLBACK);

    // "Требуют внимания" holds only the explicitly flagged case.
    await press(page, page.getByRole("button", { name: "Требуют внимания" }));
    await expect(cards).toHaveCount(1);
    await expect(cards.first().getByRole("heading", { level: 2 })).toHaveText("Запускать ли продукт в декабре?");
    await press(page, page.getByRole("button", { name: "Все", exact: true }));
    await expect(cards).toHaveCount(3);

    await snap(page, `02-history-old-records-${width}`, cards.nth(0));
    await snap(page, `03-history-review-no-reason-${width}`, noReason);
    expect(pageErrors).toEqual([]);
  });
}
