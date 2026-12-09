// legal-min: page "Как это работает и конфиденциальность" in owner mode (the default server).
//   - opens from the menu (at 390 px through the "Меню" button);
//   - the Russian and the English parts are both visible; at 390 px no horizontal scrolling;
//   - every link on the page has a tap area of at least 44 px;
//   - fact check: the numbers and names on the page equal the code (lib/privacy/facts.ts reads the
//     engine: lifetime of working data, spending caps, number of calls, model companies).
// Screenshots: .e2e-run/screenshots/legal-min/owner-<width>.png (full page).
import fs from "node:fs";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { privacyFacts } from "../../lib/privacy/facts";
import { WIDTHS, expectNoHorizontalScroll, viewportFor } from "./helpers";

const LEGAL_DIR = path.resolve(__dirname, "..", "..", "..", "..", ".e2e-run", "screenshots", "legal-min");

// Every link of the page body is at least 44 px high (tap area).
async function expectTapAreas(page: Page) {
  const small = await page.getByTestId("privacy-page").evaluate((root) =>
    [...root.querySelectorAll("a")]
      .map((a) => ({ text: a.textContent?.trim() ?? "", height: a.getBoundingClientRect().height }))
      .filter((link) => link.height < 44),
  );
  expect(small, "links lower than 44 px").toEqual([]);
}

// No text sticks out of its block (a long word in a heading would be cut at the screen edge).
async function expectNoOverflowingText(page: Page) {
  const wide = await page.getByTestId("privacy-page").evaluate((root) =>
    [...root.querySelectorAll("h1, h2, h3, p, li")]
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.textContent?.trim().slice(0, 60) ?? ""),
  );
  expect(wide, "text wider than its block").toEqual([]);
}

for (const width of WIDTHS) {
  test(`privacy: opens from the menu, RU and EN, facts equal the code at ${width}px`, async ({ page }) => {
    await page.setViewportSize(viewportFor(width));
    await page.goto("/");
    await expect(page.locator("#council-challenge")).toBeVisible();

    if (width < 760) {
      await page.getByRole("button", { name: "Меню", exact: true }).click();
      await expect(page.locator("#app-menu")).toBeVisible();
    }
    await page.locator("#app-menu").getByRole("link", { name: "Как это работает" }).click();
    await expect(page).toHaveURL(/\/privacy$/);

    await expect(page.getByRole("heading", { level: 1, name: "Как это работает и конфиденциальность" })).toBeVisible();
    await expect(page.getByTestId("privacy-mode")).toContainText("закрытом режиме владельца");

    // Facts: what the code says (env of this test process = env of the server: defaults).
    const facts = privacyFacts();
    expect(facts.ttlHours).toBe(24);
    await expect(page.getByTestId("privacy-page")).toHaveAttribute("data-ttl-hours", String(facts.ttlHours));
    await expect(page.getByTestId("privacy-ttl-ru")).toContainText(`не было запросов ${facts.ttlHours} часа`);
    await expect(page.getByTestId("privacy-ttl-en")).toContainText(`no requests for ${facts.ttlHours} hours`);
    const ru = page.getByTestId("privacy-ru");
    await expect(ru).toContainText(`около ${facts.modelCalls} запросов к моделям`);
    await expect(ru).toContainText(`Предел трат на одно решение — $${facts.councilBudgetUsd}, на бриф — $${facts.briefBudgetUsd}`);
    await expect(ru).toContainText(`Сейчас это ${facts.companies.join(", ")}.`);
    await expect(ru).toContainText(`${facts.expertCount} ИИ-экспертов`);
    await expect(ru).toContainText("sessionStorage");
    await expect(ru).toContainText("localStorage");
    await expect(ru.getByRole("link", { name: /политика конфиденциальности/ })).toHaveAttribute("href", "https://openrouter.ai/privacy");
    await expect(ru.getByRole("link", { name: /условия использования/ })).toHaveAttribute("href", "https://openrouter.ai/terms");

    // English part.
    const en = page.getByTestId("privacy-en");
    await expect(en).toHaveAttribute("lang", "en");
    await page.getByRole("link", { name: "English version ↓" }).click();
    await expect(page.getByRole("heading", { name: "How it works and privacy" })).toBeInViewport();
    await expect(en).toContainText(`Currently: ${facts.companies.join(", ")}.`);
    await expect(en.getByRole("link", { name: /privacy policy/ })).toHaveAttribute("href", "https://openrouter.ai/privacy");

    await expectTapAreas(page);
    await expectNoOverflowingText(page);
    await expectNoHorizontalScroll(page, `privacy-${width}`);

    fs.mkdirSync(LEGAL_DIR, { recursive: true });
    await page.evaluate(() => document.querySelector("main")?.scrollTo(0, 0));
    await page.screenshot({ path: path.join(LEGAL_DIR, `owner-top-${width}.png`), animations: "disabled" });
    // The page scrolls inside <main>: a full-page shot of the whole text needs main un-clipped.
    await page.addStyleTag({ content: "html,body,body>div,main{height:auto!important;overflow:visible!important}" });
    await page.screenshot({ path: path.join(LEGAL_DIR, `owner-full-${width}.png`), fullPage: true, animations: "disabled" });
  });
}
