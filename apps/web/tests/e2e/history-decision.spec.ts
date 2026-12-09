// history-decision: the full decision opens from History, "Скопировать решение" / "Скачать .md"
// work after the council and in an opened case, empty History / empty search have clear states.
// Screenshots: .e2e-run/screenshots/history-decision/<name>-<width>.png.
import fs from "node:fs";
import path from "node:path";

import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";

import { DECISION_DATE_PREFIX, buildDecisionMarkdown } from "../../components/council/lib/decision-markdown";
import type { FinalDecisionCard } from "../../components/ui/council/DecisionLifecyclePanel";
import {
  SHOTS_DIR,
  STUB_FINAL_SUMMARY,
  decideButton,
  expectNoHorizontalScroll,
  prepareBrief,
  press,
  seen,
  stubReset,
  uniqueChallenge,
  viewportFor,
  WIDTHS,
} from "./helpers";

const DIR = path.resolve(SHOTS_DIR, "..", "history-decision");

// Stub chair answer (tests/stub-openrouter/server.mjs, finalPayload).
const STUB_RISK = "[STUB] Pilot results are ambiguous";
const STUB_DISSENT = "[STUB] Budget";

async function snap(page: Page, name: string, target?: Locator) {
  fs.mkdirSync(DIR, { recursive: true });
  if (target) {
    await target.scrollIntoViewIfNeeded();
  }
  // phone-usable: no horizontal scroll on the phone layout.
  if ((page.viewportSize()?.width ?? 1440) < 760) {
    await expectNoHorizontalScroll(page, name);
  }
  // The app scrolls inside its own container: a viewport shot of the scrolled place.
  await page.screenshot({ path: path.join(DIR, `${name}.png`) });
}

// Markdown without the "Дата: <time>" line (it differs between two calls of the builder;
// ru-texts: was "Generated: <ISO time>").
function withoutTimestamp(markdown: string) {
  return markdown
    .split("\n")
    .filter((line) => !line.startsWith(DECISION_DATE_PREFIX))
    .join("\n");
}

// The Windows clipboard stores line breaks as CRLF; the copied text itself is the LF Markdown.
async function readClipboard(page: Page) {
  return (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, "\n");
}

async function clearClipboard(page: Page) {
  await page.evaluate(() => navigator.clipboard.writeText(""));
}

type ApiCase = { id: string; briefVersions: Array<{ sourceText: string }>; runs: Array<{ id: string }> };

async function savedCard(request: APIRequestContext, challenge: string) {
  let found: ApiCase | undefined;
  await expect
    .poll(
      async () => {
        const payload = (await (await request.get("/api/cases")).json()) as { cases: ApiCase[] };
        found = payload.cases.find(
          (item) => item.briefVersions.some((brief) => brief.sourceText === challenge) && item.runs.length > 0,
        );
        return Boolean(found);
      },
      { timeout: 30_000 },
    )
    .toBe(true);

  const response = await request.get(`/api/cases/${found!.id}/runs/${found!.runs[0].id}`);
  expect(response.ok()).toBeTruthy();
  const { decisionCard } = (await response.json()) as { decisionCard: FinalDecisionCard | null };
  expect(decisionCard).not.toBeNull();
  return decisionCard!;
}

function expectedMarkdown(card: FinalDecisionCard) {
  return withoutTimestamp(
    buildDecisionMarkdown(card, {
      roundsUsed: card.execution.roundsUsed,
      costUsd: card.execution.providerCostUsd,
      confidencePercent: Math.round(card.confidence.value * 100),
    }),
  );
}

async function checkTapTarget(locator: Locator, label: string) {
  const box = await locator.boundingBox();
  if (box) {
    expect(box.height, `${label}: tap target height`).toBeGreaterThanOrEqual(44);
  }
}

test.beforeEach(async ({ request }) => {
  await stubReset(request);
});

for (const width of WIDTHS) {
  test(`decision opens from History, copy and .md download at ${width}px`, async ({ page, context, request, baseURL }) => {
    test.setTimeout(180_000);
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: baseURL });
    await page.setViewportSize(viewportFor(width));

    const challenge = uniqueChallenge(`history-decision-${width}`);
    await prepareBrief(page, challenge);
    await expect(decideButton(page)).toBeEnabled();
    await decideButton(page).click();
    await seen(page, page.getByText("Итоговое решение готово"), "Итоговое решение готово", 90_000);

    // 1. Decision screen after the council: copy + download buttons.
    const copyAfterCouncil = page.getByRole("button", { name: "Скопировать решение" });
    const downloadAfterCouncil = page.getByRole("button", { name: "Скачать .md" });
    await seen(page, copyAfterCouncil, "copy button after council");
    await seen(page, downloadAfterCouncil, "download button after council");
    await checkTapTarget(copyAfterCouncil, "Скопировать решение");
    await checkTapTarget(downloadAfterCouncil, "Скачать .md");

    const card = await savedCard(request, challenge);
    const expected = expectedMarkdown(card);
    expect(expected).toContain(STUB_FINAL_SUMMARY);
    expect(expected).toContain(STUB_RISK);
    expect(expected).toContain(STUB_DISSENT);

    await clearClipboard(page);
    await press(page, copyAfterCouncil);
    await expect(page.getByTestId("decision-export-status").first()).toHaveText("Скопировано");
    expect(withoutTimestamp(await readClipboard(page))).toBe(expected);
    await snap(page, `01-decision-buttons-${width}`, copyAfterCouncil);

    const [councilDownload] = await Promise.all([page.waitForEvent("download"), press(page, downloadAfterCouncil)]);
    expect(councilDownload.suggestedFilename()).toMatch(/^council-decision-\d+\.md$/);
    const councilFile = fs.readFileSync((await councilDownload.path())!, "utf8");
    expect(withoutTimestamp(councilFile)).toBe(expected);

    // The full decision block after the council (behind "Открыть заключения экспертов").
    await press(page, page.getByRole("button", { name: "Открыть заключения экспертов" }));
    const councilCard = page.getByTestId("final-decision-card");
    await expect(councilCard).toBeVisible();
    const councilCardText = await councilCard.innerText();

    // 2. History: open the case, the same full decision.
    await page.goto("/history");
    const marker = challenge.slice(challenge.lastIndexOf("[") + 1, -1);
    await page.getByPlaceholder("Поиск по решениям, тегам и исходным данным…").fill(marker);
    const caseCard = page.locator("article").filter({ hasText: STUB_FINAL_SUMMARY });
    await expect(caseCard).toHaveCount(1, { timeout: 30_000 });
    await press(page, caseCard.getByRole("button", { name: "Открыть кейс" }));

    const historyDecision = caseCard.getByTestId("history-decision");
    await seen(page, historyDecision, "full decision in History", 30_000);
    const historyCard = historyDecision.getByTestId("final-decision-card");
    for (const text of [STUB_FINAL_SUMMARY, STUB_RISK, STUB_DISSENT]) {
      await seen(page, historyCard.getByText(text, { exact: true }), `History: ${text}`);
    }
    expect(await historyCard.innerText()).toBe(councilCardText);
    await snap(page, `02-history-decision-${width}`, historyCard);

    // Source text and brief are collapsed below the decision; the internal prompt is not open.
    const sourceDetails = caseCard.locator("details").filter({ hasText: "Исходные данные" });
    const briefDetails = caseCard.locator("details").filter({ hasText: "Последний бриф" });
    await expect(sourceDetails).not.toHaveAttribute("open", /.*/);
    await expect(briefDetails).not.toHaveAttribute("open", /.*/);
    await press(page, sourceDetails.locator("summary"));
    await expect(sourceDetails).toHaveAttribute("open", "");
    await seen(page, sourceDetails.getByText(challenge, { exact: true }), "History: source text after expanding");

    // 3. Copy and download in the opened case.
    const copyInHistory = historyDecision.getByRole("button", { name: "Скопировать решение" });
    const downloadInHistory = historyDecision.getByRole("button", { name: "Скачать .md" });
    await checkTapTarget(copyInHistory, "History: Скопировать решение");
    await checkTapTarget(downloadInHistory, "History: Скачать .md");
    await clearClipboard(page);
    await press(page, copyInHistory);
    await expect(historyDecision.getByTestId("decision-export-status")).toHaveText("Скопировано");
    expect(withoutTimestamp(await readClipboard(page))).toBe(expected);
    await snap(page, `03-history-buttons-${width}`, copyInHistory);

    const [historyDownload] = await Promise.all([page.waitForEvent("download"), press(page, downloadInHistory)]);
    expect(historyDownload.suggestedFilename()).toMatch(/\.md$/);
    const historyFile = fs.readFileSync((await historyDownload.path())!, "utf8");
    expect(withoutTimestamp(historyFile)).toBe(expected);
    expect(historyFile).toContain(STUB_FINAL_SUMMARY);
  });
}

// History data is replaced in the browser only (page.route), so these checks do not depend on
// cases created by other specs in the same run.
const OLD_CASE = {
  id: "history-decision-old-case",
  title: "Старая запись без полного решения",
  summary: "Запись в старом формате",
  starred: false,
  status: "needs_human_review",
  tags: [],
  createdAt: "2026-11-01T10:00:00.000Z",
  updatedAt: "2026-11-01T10:05:00.000Z",
  briefVersions: [
    {
      id: "history-decision-old-brief",
      version: 1,
      sourceText: "Старый исходный вопрос",
      preparedBrief: "Старый бриф",
      domains: [],
      riskLevel: "medium",
      createdAt: "2026-11-01T10:00:00.000Z",
    },
  ],
  runs: [
    {
      id: "history-decision-old-run",
      status: "decision_ready",
      decisionSummary: "Старое краткое решение",
      confidence: 0.6,
      providerCostUsd: 0.42,
      createdAt: "2026-11-01T10:05:00.000Z",
    },
  ],
};

async function mockCases(page: Page, cases: unknown[]) {
  await page.route("**/api/cases", (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ json: { cases, total: cases.length } })
      : route.continue(),
  );
}

for (const width of WIDTHS) {
  test(`empty History: "Здесь будут ваши решения" -> first question at ${width}px`, async ({ page }) => {
    await page.setViewportSize(viewportFor(width));
    await mockCases(page, []);
    await page.goto("/history");

    const empty = page.getByTestId("history-empty");
    await seen(page, empty.getByText("Здесь будут ваши решения"), "empty History text");
    await expect(page.getByText("Кейсы не найдены")).toHaveCount(0);
    const firstQuestion = empty.getByRole("link", { name: "Задать первый вопрос" });
    await seen(page, firstQuestion, "Задать первый вопрос");
    await checkTapTarget(firstQuestion, "Задать первый вопрос");
    await snap(page, `04-history-empty-${width}`, empty);

    await press(page, firstQuestion);
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator("#council-challenge")).toBeVisible();
  });

  test(`empty search: "Ничего не нашли" -> reset search and filters at ${width}px`, async ({ page }) => {
    await page.setViewportSize(viewportFor(width));
    await mockCases(page, [OLD_CASE]);
    await page.goto("/history");

    const search = page.getByPlaceholder("Поиск по решениям, тегам и исходным данным…");
    const oldCase = page.locator("article").filter({ hasText: OLD_CASE.title });
    await expect(oldCase).toHaveCount(1);

    await search.fill("такого текста нет ни в одном кейсе");
    const nothing = page.getByTestId("history-search-empty");
    await seen(page, nothing.getByText(/^Ничего не нашли/), "empty search text");
    await expect(oldCase).toHaveCount(0);
    const reset = nothing.getByRole("button", { name: "Сбросить поиск" });
    await checkTapTarget(reset, "Сбросить поиск");
    await snap(page, `05-history-search-empty-${width}`, nothing);

    await press(page, reset);
    await expect(search).toHaveValue("");
    await expect(oldCase).toHaveCount(1);

    // A filter with no matches gives the same state; reset returns to "Все".
    await press(page, page.getByRole("button", { name: "★ Важные" }));
    await seen(page, nothing.getByText(/^Ничего не нашли/), "empty filter text");
    await press(page, nothing.getByRole("button", { name: "Сбросить поиск" }));
    await expect(oldCase).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Все", exact: true })).toHaveClass(/bg-white/);
  });

  test(`old record without a full decision opens without errors at ${width}px`, async ({ page }) => {
    await page.setViewportSize(viewportFor(width));
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await mockCases(page, [OLD_CASE]);
    await page.goto("/history");

    const oldCase = page.locator("article").filter({ hasText: OLD_CASE.title });
    await press(page, oldCase.getByRole("button", { name: "Открыть кейс" }));
    const missing = oldCase.getByTestId("history-decision-missing");
    await seen(page, missing, "no full decision line");
    await expect(missing).toContainText("Полное решение для этой записи не сохранилось");
    await seen(page, oldCase.getByText("Старое краткое решение"), "short summary stays");
    await expect(oldCase.getByRole("button", { name: "Скопировать решение" })).toHaveCount(0);
    await snap(page, `06-history-old-record-${width}`, oldCase);
    expect(pageErrors).toEqual([]);
  });
}
