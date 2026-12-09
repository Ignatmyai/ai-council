// pages-demo: the static demo (out/ from `npm run build:pages`) served under /ai-council/ like
// GitHub Pages (scripts/serve-pages.mjs). Walks question -> brief -> council -> decision -> history
// at 1440 and 390 px on the recorded example, checks the demo banner, and fails on any HTTP error
// (pages, scripts, styles, fonts, images, links), failed request, request outside the base path,
// console error or page error. Run: `npm run build:pages && npm run e2e:pages`.
import fs from "node:fs";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { DEMO_BANNER_TEXT, DEMO_QUESTION } from "../../lib/demo/mode";
import { expectNoHorizontalScroll } from "../e2e/helpers";

const BASE = process.env.PAGES_BASE_PATH || "/ai-council";
const SHOTS_DIR = path.resolve(__dirname, "..", "..", "..", "..", ".e2e-run", "screenshots", "pages-demo");
// Chair summary of the recorded example (tests/demo/stub-ru.ts).
const FINAL_SUMMARY =
  "Провести недельный пилот CRM на части заказов с заранее заданными мерами успеха, затем решать о полном переходе.";

function watchProblems(page: Page) {
  const problems: string[] = [];
  page.on("response", (response) => {
    if (response.status() >= 400) problems.push(`HTTP ${response.status()} ${response.url()}`);
  });
  page.on("requestfailed", (request) => {
    // A client navigation may cancel prefetches of the page it leaves; that is not a broken link.
    if (request.failure()?.errorText === "net::ERR_ABORTED") return;
    problems.push(`failed ${request.url()} (${request.failure()?.errorText})`);
  });
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin === new URL(page.url() || request.url()).origin && !url.pathname.startsWith(`${BASE}/`)) {
      problems.push(`outside ${BASE}/: ${request.url()}`);
    }
  });
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`console: ${message.text()}`);
  });
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  return problems;
}

async function shot(page: Page, name: string) {
  if ((page.viewportSize()?.width ?? 1440) < 760) await expectNoHorizontalScroll(page, name);
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS_DIR, `${name}.png`), fullPage: true });
}

// Every same-origin link and image on the page answers 200; every <img> is decoded.
async function expectLinksAndImages(page: Page, label: string) {
  const { links, images } = await page.evaluate(() => ({
    links: [...document.querySelectorAll("a[href]")].map((a) => (a as HTMLAnchorElement).href),
    images: [...document.images].map((img) => ({ src: img.currentSrc || img.src, ok: img.complete && img.naturalWidth > 0 })),
  }));
  const origin = new URL(page.url()).origin;
  for (const href of new Set(links)) {
    const url = new URL(href);
    if (url.origin !== origin) continue;
    expect(url.pathname.startsWith(`${BASE}/`), `${label}: link inside ${BASE}/: ${href}`).toBeTruthy();
    const response = await page.request.get(href);
    expect(response.status(), `${label}: link ${href}`).toBe(200);
  }
  for (const image of images) {
    expect(image.ok, `${label}: image ${image.src}`).toBeTruthy();
  }
}

async function openMenuIfFolded(page: Page) {
  if ((page.viewportSize()?.width ?? 1440) < 760) {
    await page.getByRole("button", { name: "Меню", exact: true }).click();
  }
}

for (const width of [1440, 390] as const) {
  test(`static demo under ${BASE}/: question -> brief -> council -> decision -> history at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    const problems = watchProblems(page);

    // 01 home: banner, the example question is already there
    await page.goto(`${BASE}/`);
    await expect(page.getByTestId("demo-banner")).toHaveText(DEMO_BANNER_TEXT);
    await expect(page.getByRole("heading", { name: "Новое решение" })).toBeVisible();
    await expect(page.locator("#council-challenge")).toHaveValue(DEMO_QUESTION);
    await expectLinksAndImages(page, "home");
    await shot(page, `01-home-${width}`);

    // 02-03 brief
    await page.getByRole("button", { name: "Подготовить бриф →" }).click();
    await expect(page.getByRole("heading", { name: "Готовим бриф" })).toBeVisible();
    await shot(page, `02-brief-loading-${width}`);
    await expect(page.getByText("Бриф подготовлен")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("Что нужно решить")).toBeVisible();
    await shot(page, `03-brief-ready-${width}`);

    // 04-07 council stages, then the decision
    await page.getByRole("button", { name: "Получить решение →" }).click();
    await expect(page.getByRole("heading", { name: "Эксперты независимо исследуют задачу" })).toBeVisible();
    await shot(page, `04-round1-running-${width}`);
    await expect(page.getByRole("heading", { name: "Сравниваем заключения экспертов" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("heading", { name: "Эксперты пересматривают выводы" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("heading", { name: "Формируем итоговое решение" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("Итоговое решение готово")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("heading", { name: "Решение совета" })).toBeVisible();
    await expect(page.getByText(FINAL_SUMMARY).first()).toBeVisible();
    await expect(page.getByText("[STUB]")).toHaveCount(0);
    await page.getByText(FINAL_SUMMARY).first().scrollIntoViewIfNeeded();
    await shot(page, `05-decision-${width}`);

    // 06 history from this browser, opened from the menu (client navigation under the base path)
    await openMenuIfFolded(page);
    await page.getByRole("link", { name: /История/ }).first().click();
    await expect(page).toHaveURL(new RegExp(`${BASE}/history/?$`));
    await expect(page.getByRole("heading", { name: "История решений" })).toBeVisible();
    await expect(page.getByTestId("demo-banner")).toHaveText(DEMO_BANNER_TEXT);
    const caseCard = page.locator("article").filter({ hasText: FINAL_SUMMARY });
    await expect(caseCard).toHaveCount(1);
    await expect(caseCard.getByText("Запусков: 1")).toBeVisible();
    // The demo has no server: the browser-history panel says so, without the byok server sentence.
    const historyPanel = page.getByTestId("byok-history-panel");
    await expect(historyPanel).toContainText("Сервера у демо нет");
    await expect(historyPanel).not.toContainText("На сервере");
    await expectLinksAndImages(page, "history");
    await shot(page, `06-history-${width}`);

    // 07 open the case: the source text (the question) and the decision
    await caseCard.getByRole("button", { name: "Открыть кейс" }).click();
    await caseCard.getByText("Исходные данные").click();
    await expect(caseCard.getByText(DEMO_QUESTION, { exact: true })).toBeVisible();
    await caseCard.getByText("Исходные данные").scrollIntoViewIfNeeded();
    await shot(page, `07-history-case-open-${width}`);

    // 08 a full page load of a deep link keeps the history (browser storage) and the base path
    await page.goto(`${BASE}/history/`);
    await expect(page.locator("article").filter({ hasText: FINAL_SUMMARY })).toHaveCount(1);

    // 09 "Как это работает" (static page)
    await openMenuIfFolded(page);
    await page.getByRole("link", { name: /Как это работает/ }).first().click();
    await expect(page.getByTestId("privacy-page")).toBeVisible();
    await expect(page.getByTestId("demo-banner")).toHaveText(DEMO_BANNER_TEXT);
    await expectLinksAndImages(page, "privacy");
    await shot(page, `09-privacy-${width}`);

    expect(problems, problems.join("\n")).toEqual([]);
  });
}
