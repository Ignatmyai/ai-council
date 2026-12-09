// legal-min: page "Как это работает и конфиденциальность" on the byok server (project "byok").
//   - opens from the key screen ("Как мы обращаемся с ключом") and from the menu; RU and EN visible;
//     the page says the site runs in "свой ключ" mode; at 390 px no horizontal scrolling;
//   - fact check of "тексты вопросов и ответов приложение в журнал не пишет": a whole council and an
//     expert error with the visitor's key, then the question marker and the model answers are NOT
//     in the byok server log (stdout+stderr), while the question IS in the visitor's temporary
//     folder on the server (the page says so too).
// Runs before byok.spec.ts (file order); byok.spec.ts scans the same log for keys at its end.
// Screenshots: .e2e-run/screenshots/legal-min/byok-<name>-<width>.png.
import fs from "node:fs";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { privacyFacts } from "../../lib/privacy/facts";
import {
  STUB,
  STUB_FINAL_SUMMARY,
  WIDTHS,
  decideButton,
  expectNoHorizontalScroll,
  stubReset,
  viewportFor,
} from "./helpers";

const LEGAL_DIR = path.resolve(__dirname, "..", "..", "..", "..", ".e2e-run", "screenshots", "legal-min");
const BYOK_RUN_DIR = path.resolve(__dirname, "..", "..", ".e2e-run", "byok");
const BYOK_DATA_DIR = path.join(BYOK_RUN_DIR, ".data");
const BYOK_LOG = path.join(BYOK_RUN_DIR, "server.log");

const RUN = `${Date.now()}`;
const keyFor = (label: string) => `sk-or-v1-LEGALMIN${RUN}-${label}`;

function filesUnder(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? filesUnder(full) : [full];
  });
}

async function shot(page: Page, name: string) {
  const width = page.viewportSize()?.width ?? 1440;
  fs.mkdirSync(LEGAL_DIR, { recursive: true });
  await page.screenshot({ path: path.join(LEGAL_DIR, `byok-${name}-${width}.png`), animations: "disabled" });
}

async function enterKey(page: Page, key: string) {
  await page.goto("/");
  await expect(page.getByTestId("byok-key-screen")).toBeVisible({ timeout: 30_000 });
  await page.locator("#byok-key").fill(key);
  await page.getByRole("button", { name: "Проверить ключ и продолжить →" }).click();
  await expect(page.locator("#council-challenge")).toBeVisible({ timeout: 30_000 });
}

test.beforeEach(async ({ request }) => {
  await stubReset(request);
});

test.afterEach(async ({ request }) => {
  await stubReset(request);
});

for (const width of WIDTHS) {
  test(`byok privacy: from the key screen and the menu, RU and EN at ${width}px`, async ({ page }) => {
    await page.setViewportSize(viewportFor(width));
    await page.goto("/");
    await expect(page.getByTestId("byok-key-screen")).toBeVisible({ timeout: 30_000 });
    const keyLink = page.getByRole("link", { name: "Как мы обращаемся с ключом →" });
    await expect(keyLink).toBeVisible();
    expect((await keyLink.boundingBox())?.height ?? 0, "tap area of the key-screen link").toBeGreaterThanOrEqual(44);
    await shot(page, "01-key-screen-link");

    await keyLink.click();
    await expect(page).toHaveURL(/\/privacy#key$/);
    await expect(page.getByRole("heading", { level: 1, name: "Как это работает и конфиденциальность" })).toBeVisible();
    await expect(page.getByTestId("privacy-mode")).toContainText("режиме «свой ключ»");
    // The key section is where the link leads.
    await expect(page.locator("#key")).toBeInViewport();
    await expect(page.locator("#key")).toContainText("Хранится только в вашем браузере");
    await expect(page.locator("#key")).toContainText("Сменить ключ");
    await expectNoHorizontalScroll(page, `byok-privacy-key-${width}`);
    await shot(page, "02-privacy-key-section");

    const facts = privacyFacts();
    await expect(page.getByTestId("privacy-ttl-ru")).toContainText(`${facts.ttlHours} часа`);

    // English part.
    await page.getByRole("link", { name: "English version ↓" }).click();
    await expect(page.getByRole("heading", { name: "How it works and privacy" })).toBeInViewport();
    await expect(page.getByTestId("privacy-en")).toContainText("“your own key” mode");
    await expectNoHorizontalScroll(page, `byok-privacy-en-${width}`);
    await shot(page, "03-privacy-en");

    // The menu item works in byok too (without a key).
    await page.goto("/history");
    if (width < 760) {
      await page.getByRole("button", { name: "Меню", exact: true }).click();
      await expect(page.locator("#app-menu")).toBeVisible();
    }
    await page.locator("#app-menu").getByRole("link", { name: "Как это работает" }).click();
    await expect(page).toHaveURL(/\/privacy$/);
    await expect(page.getByTestId("privacy-ru")).toBeVisible();
  });
}

test("byok privacy: question and answers are not in the server log, the question is in the visitor's folder", async ({ page, request }) => {
  test.setTimeout(240_000);
  await page.setViewportSize(viewportFor(1440));
  const marker = `ВОПРОСМАРКЕР${RUN}`;
  await enterKey(page, keyFor("log"));

  // Whole council.
  await page.locator("#council-challenge").fill(
    `Стоит ли нам переносить сервис оплаты на микросервисы в этом квартале? [${marker}-путь]`,
  );
  await page.getByRole("button", { name: "Подготовить бриф →" }).click();
  await expect(page.getByText("Бриф подготовлен")).toBeVisible({ timeout: 60_000 });
  await decideButton(page).click();
  await expect(page.getByText("Итоговое решение готово")).toBeVisible({ timeout: 120_000 });

  // Expert failed: an error line is written to the log for this question.
  await page.goto("/");
  await page.locator("#council-challenge").fill(
    `Стоит ли нам переносить сервис оплаты на микросервисы в этом квартале? [${marker}-ошибка]`,
  );
  await page.getByRole("button", { name: "Подготовить бриф →" }).click();
  await expect(page.getByText("Бриф подготовлен")).toBeVisible({ timeout: 60_000 });
  await request.post(`${STUB}/__stub/config`, {
    data: { byModel: { "z-ai/glm-5.2": "error500", "google/gemini-2.5-flash": "error500" } },
  });
  await decideButton(page).click();
  await expect(page.locator("form").getByText("Анализ приостановлен")).toBeVisible({ timeout: 90_000 });

  const log = fs.readFileSync(BYOK_LOG, "utf8");
  expect(log.length, "the server log has lines (start + errors)").toBeGreaterThan(200);
  expect(log.includes(marker), "question text in the server log").toBe(false);
  expect(log.includes(STUB_FINAL_SUMMARY), "model answer in the server log").toBe(false);
  // What IS there: technical error lines, incl. the error text OpenRouter returned (the page says so).
  expect(log, "the expert error line").toContain("Required Council roles failed");
  expect(log.includes(`LEGALMIN${RUN}`), "visitor key in the server log").toBe(false);

  // The page says: temporary working data (incl. the question) is kept in the visitor's folder.
  const withQuestion = filesUnder(path.join(BYOK_DATA_DIR, "byok")).filter((file) =>
    fs.readFileSync(file, "utf8").includes(marker),
  );
  expect(withQuestion.length, "files with the question in the visitor's folder").toBeGreaterThan(0);
  for (const file of withQuestion) {
    expect(path.relative(path.join(BYOK_DATA_DIR, "byok"), file)).toMatch(/^[a-f0-9]{32}[\\/]/);
  }
});
