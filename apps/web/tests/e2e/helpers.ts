// Shared helpers for the customer-path e2e specs (e2e-path).
import fs from "node:fs";
import path from "node:path";

import { expect, type APIRequestContext, type Locator, type Page } from "@playwright/test";

export const STUB = `http://127.0.0.1:${process.env.E2E_STUB_PORT || 4100}`;

// .e2e-run/screenshots/e2e-path.
export const SHOTS_DIR = path.resolve(__dirname, "..", "..", "..", "..", ".e2e-run", "screenshots", "e2e-path");

export const WIDTHS = [1440, 390] as const;

export function viewportFor(width: number) {
  return { width, height: width === 390 ? 844 : 900 };
}

export type StubMode =
  | "ok"
  | `slow:${number}`
  | "error429"
  | "error500"
  | "drop"
  | "badjson"
  | "badcontent";

export type StubConfig = {
  default?: StubMode;
  byModel?: Record<string, StubMode | null>;
  byStep?: Partial<Record<"brief" | "round1" | "compare" | "round2" | "final" | "unknown", StubMode | null>>;
};

export async function stubReset(request: APIRequestContext) {
  const response = await request.post(`${STUB}/__stub/reset`);
  expect(response.ok()).toBeTruthy();
}

export async function stubConfig(request: APIRequestContext, config: StubConfig) {
  const response = await request.post(`${STUB}/__stub/config`, { data: config });
  expect(response.ok(), await response.text()).toBeTruthy();
}

export type StubLogEntry = { at: string; path: string; api: string; model: string; step: string; mode: string };

export async function stubRequests(request: APIRequestContext): Promise<StubLogEntry[]> {
  const response = await request.get(`${STUB}/__stub/requests`);
  const body = (await response.json()) as { requests: StubLogEntry[] };
  return body.requests;
}

export function countSteps(log: StubLogEntry[], step: string, mode?: string) {
  return log.filter((entry) => entry.step === step && (mode === undefined || entry.mode === mode)).length;
}

// Unique challenge text: identical input is de-duplicated and served from .data.
export function uniqueChallenge(label: string) {
  return (
    `Should our 12-person team move the billing service from a monolith to microservices this quarter? ` +
    `Budget is limited, two backend engineers. [${label} ${Date.now()}-${Math.floor(Math.random() * 1e6)}]`
  );
}

export async function shot(page: Page, name: string, dir: string = SHOTS_DIR) {
  if ((page.viewportSize()?.width ?? 1440) < 760) {
    await expectNoHorizontalScroll(page, name);
  }
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`), fullPage: true });
}

// .e2e-run/screenshots/fix-ui: what the user sees on failed steps after fix-ui.
export const FIX_UI_SHOTS_DIR = path.resolve(SHOTS_DIR, "..", "fix-ui");

// .e2e-run/screenshots/fix-ui/merged: the same error screens on the merged code (fix-engine + fix-ui).
export const MERGED_SHOTS_DIR = path.resolve(FIX_UI_SHOTS_DIR, "merged");

// components/council/lib/error-messages.ts, errorCode "model_failed".
export const MODEL_FAILED_TEXT = "Модель эксперта не ответила или вернула ошибку.";

// Home -> question -> brief ready. Returns after "Бриф подготовлен" is visible.
export async function prepareBrief(page: Page, challenge: string) {
  await page.goto("/");
  await page.locator("#council-challenge").fill(challenge);
  await page.getByRole("button", { name: "Подготовить бриф →" }).click();
  await expect(page.getByText("Бриф подготовлен")).toBeVisible({ timeout: 60_000 });
}

export const decideButton = (page: Page) => page.getByRole("button", { name: "Получить решение →" });

// Stub texts (tests/stub-openrouter/server.mjs).
export const STUB_FINAL_SUMMARY = "[STUB] Run a one-week pilot with fixed success metrics, then decide.";

// Russian role names on screen (ru-texts, components/council/lib/role-labels.ts); the engine keeps
// the English names (lib/council/registry.ts) for prompts and data.
export const ROLE_NAMES = [
  "Архитектор",
  "Критик",
  "Исследователь",
  "Продукт и бизнес",
  "Безопасность и риски",
] as const;

// Chief Security and Risk: z-ai/glm-5.2, its fallback google/gemini-2.5-flash
// (lib/council/registry.ts, lib/council/model-capabilities.ts).
export const SECURITY_MODELS = ["z-ai/glm-5.2", "google/gemini-2.5-flash"] as const;

// The user sees the element (at every width; the 390 px layout is fixed by phone-usable).
export async function seen(page: Page, locator: Locator, label: string, timeout = 15_000) {
  await expect(locator, label).toBeVisible({ timeout });
}

// Click as the user would: a normal Playwright click at every width (no workarounds at 390 px).
export async function press(_page: Page, locator: Locator) {
  await locator.click();
}

// Phone layout (< 760 px, phone-usable): no horizontal scrolling, neither of the page nor
// of the scrolling work column <main>.
export async function expectNoHorizontalScroll(page: Page, label = "page") {
  const sizes = await page.evaluate(() => {
    const main = document.querySelector("main");
    return {
      innerWidth: window.innerWidth,
      docScrollWidth: document.documentElement.scrollWidth,
      mainScrollWidth: main?.scrollWidth ?? 0,
      mainClientWidth: main?.clientWidth ?? 0,
    };
  });
  expect(sizes.docScrollWidth, `${label}: document scrollWidth <= innerWidth`).toBeLessThanOrEqual(sizes.innerWidth);
  expect(sizes.mainScrollWidth, `${label}: <main> scrollWidth <= clientWidth`).toBeLessThanOrEqual(sizes.mainClientWidth);
}
