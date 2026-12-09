// Phone layout (phone-usable): below 760 px the sidebar is hidden, the "Меню" button in the
// topbar opens it over the page; it closes on a menu item, on the cross, on the backdrop and on Esc.
// At 1440 px the sidebar stays as it was and there is no "Меню" button.
// Screenshots: .e2e-run/screenshots/phone-usable/menu-*.png.
import path from "node:path";

import { expect, test, type Page, type Route } from "@playwright/test";

import {
  decideButton,
  expectNoHorizontalScroll,
  prepareBrief,
  shot,
  stubReset,
  uniqueChallenge,
  viewportFor,
} from "./helpers";

const PHONE_SHOTS_DIR = path.resolve(__dirname, "..", "..", "..", "..", ".e2e-run", "screenshots", "phone-usable");

const menuButton = (page: Page) => page.getByRole("button", { name: "Меню", exact: true });
const closeButton = (page: Page) => page.getByRole("button", { name: "Закрыть меню", exact: true });
const menu = (page: Page) => page.locator("#app-menu");
const historyLink = (page: Page) => menu(page).getByRole("link", { name: /История/ });

async function openMenu(page: Page) {
  await menuButton(page).click();
  await expect(menuButton(page)).toHaveAttribute("aria-expanded", "true");
  await expect(historyLink(page)).toBeVisible();
}

async function expectMenuClosed(page: Page) {
  await expect(historyLink(page)).toBeHidden();
  await expect(menuButton(page)).toHaveAttribute("aria-expanded", "false");
}

test.beforeEach(async ({ request }) => {
  await stubReset(request);
});

test("390px: the sidebar is folded, the 'Меню' button opens it and every way of closing works", async ({ page }) => {
  await page.setViewportSize(viewportFor(390));
  await page.goto("/");

  // Folded: the work column takes the whole width with 16 px side padding, no horizontal scroll.
  await expectMenuClosed(page);
  const main = await page.locator("main").boundingBox();
  expect(main?.x).toBe(0);
  expect(main?.width).toBe(390);
  expect(await page.locator("main").evaluate((el) => getComputedStyle(el).paddingLeft)).toBe("16px");
  expect(await page.locator("main").evaluate((el) => getComputedStyle(el).paddingRight)).toBe("16px");
  await expectNoHorizontalScroll(page, "home");

  // The tap zone of the menu button is at least 44 x 44 px.
  const box = await menuButton(page).boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);

  // Open -> Esc.
  await openMenu(page);
  await shot(page, "menu-open-390", PHONE_SHOTS_DIR);
  await page.keyboard.press("Escape");
  await expectMenuClosed(page);

  // Open -> the cross.
  await openMenu(page);
  await closeButton(page).click();
  await expectMenuClosed(page);

  // Open -> tap on the backdrop (right of the 256 px menu).
  await openMenu(page);
  await page.getByTestId("menu-backdrop").click({ position: { x: 340, y: 400 } });
  await expectMenuClosed(page);

  // Open -> choose a menu item: the page changes and the menu closes.
  await openMenu(page);
  await historyLink(page).click();
  await expect(page).toHaveURL(/\/history$/);
  await expectMenuClosed(page);
  await expect(page.getByRole("heading", { name: "История решений" })).toBeVisible();
  await expectNoHorizontalScroll(page, "history");
  await shot(page, "menu-closed-history-390", PHONE_SHOTS_DIR);

  // ... and back to "Новое решение".
  await openMenu(page);
  await menu(page).getByRole("link", { name: /Новое решение/ }).click();
  await expect(page).toHaveURL(/\/$/);
  await expectMenuClosed(page);
  await expect(page.locator("#council-challenge")).toBeVisible();
});

test("1440px: the sidebar is shown as before and there is no 'Меню' button", async ({ page }) => {
  await page.setViewportSize(viewportFor(1440));
  await page.goto("/");
  await expect(menuButton(page)).toBeHidden();
  await expect(closeButton(page)).toBeHidden();
  await expect(historyLink(page)).toBeVisible();
  const aside = await page.locator("aside").boundingBox();
  expect(aside?.x).toBe(0);
  expect(aside?.width).toBe(256);
  expect(await page.locator("main").evaluate((el) => getComputedStyle(el).paddingLeft)).toBe("32px");
});

test("390px: two experts missing -> 'Повторить недостающих экспертов →' is visible and a normal click retries", async ({ page }) => {
  await page.setViewportSize(viewportFor(390));
  await prepareBrief(page, uniqueChallenge("phone-plural-retry"));

  const failures = [
    { roleId: "security", roleName: "Chief Security and Risk", model: "z-ai/glm-5.2", error: "HTTP 500", errorCode: "model_failed" },
    { roleId: "critic", roleName: "Chief Critic", model: "x-ai/grok-4", error: "HTTP 500", errorCode: "model_failed" },
  ];
  const incomplete = (route: Route) =>
    route.fulfill({
      status: 409,
      contentType: "application/json",
      body: JSON.stringify({
        sessionId: "phone-usable-mock",
        status: "round_one_incomplete",
        error: "Round 1 incomplete.",
        execution: null,
        failures,
      }),
    });
  let retryCalls = 0;
  await page.route((url) => url.pathname === "/api/council", incomplete);
  await page.route(
    (url) => url.pathname === "/api/council/executions/retry",
    (route) => {
      retryCalls += 1;
      return incomplete(route);
    },
  );
  await decideButton(page).click();

  const retry = page.getByRole("button", { name: "Повторить недостающих экспертов →" });
  await expect(page.locator("form").getByText("Анализ приостановлен")).toBeVisible({ timeout: 60_000 });
  await expect(retry).toBeVisible();
  await retry.scrollIntoViewIfNeeded();
  await shot(page, "plural-retry-390", PHONE_SHOTS_DIR);
  await retry.click();
  await expect(page.locator("form").getByText("Повтор не удался", { exact: false })).toBeVisible();
  expect(retryCalls).toBe(1);
  await expect(retry).toBeEnabled();
});
