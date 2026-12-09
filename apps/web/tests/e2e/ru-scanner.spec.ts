// Russian-text scanner (ru-texts): every screen at 1440 and 390 px must speak plain Russian,
// with no service words (Dashboard, Brief, Confidence, partially_revise, ...) and no model ids
// (anthropic/claude-..., openai/gpt-...) in the main interface.
//
// What is scanned: the visible text of every visible element (text nodes grouped by their parent
// element) plus visible placeholders. Not scanned:
//   - model answers: containers marked data-model-content ([STUB] texts of the stub are model answers);
//   - the user's own text: containers marked data-user-content (question, history summary);
//   - the product name "MY AI Council" in the menu (data-brand);
//   - text marked lang="en" (legal-min: the English part of /privacy, Latin names in its Russian part);
//   - the content of a collapsed <details> (the "Подробнее" blocks; their <summary> IS scanned).
// Checks: (1) no word from FORBIDDEN (case-insensitive, whole words); (2) no model id
// (`letters/letters...`, e.g. "z-ai/glm-5.2"; digits-only "5/5" is a counter, not a model);
// (3) no other Latin word at all (allowed: "md" of "Скачать .md").
// Screenshots: .e2e-run/screenshots/ru-texts/<screen>-<width>.png.
import fs from "node:fs";
import path from "node:path";

import { expect, test, type Page, type Route } from "@playwright/test";

import {
  SECURITY_MODELS,
  SHOTS_DIR,
  STUB_FINAL_SUMMARY,
  WIDTHS,
  decideButton,
  expectNoHorizontalScroll,
  stubConfig,
  stubReset,
  viewportFor,
} from "./helpers";

const DIR = path.resolve(SHOTS_DIR, "..", "ru-texts");
const STUB = `http://127.0.0.1:${process.env.E2E_STUB_PORT || 4100}`;

const FORBIDDEN = [
  "Dashboard",
  "Welcome back",
  "Remaining balance",
  "Usage",
  "used",
  "New Council",
  "Core Council",
  "Council",
  "Decision workspace",
  "Brief",
  "Confidence",
  "Roles completed",
  "Provider cost",
  "Provider",
  "Total tokens",
  "Tokens",
  "Duration",
  "Semantic comparison",
  "Semantic Comparator",
  "Comparator",
  "Challenge round",
  "Round",
  "Final decision card",
  "Decision Card",
  "Decision ready",
  "Human review required",
  "Recommendation",
  "Rationale",
  "Critical risks",
  "Risks",
  "Mitigation",
  "Remaining dissent",
  "Next actions",
  "Agreement",
  "Agreed points",
  "Disagreements",
  "Full role analysis",
  "Reasoning",
  "Assumptions",
  "Zero Data Retention",
  "No collection",
  "Alpha",
  "1.0-alpha",
  "partially_revise",
  "maintain",
  "revise",
  "strong",
  "moderate",
  "critical",
  "important",
  "optional",
  "sec",
  "min",
  "n/a",
  "History",
  "Synthesis",
  "Synthesizer",
] as const;

const LATIN_ALLOWED = new Set(["md"]);

const MODEL_ID = /[A-Za-z][\w-]*\/[A-Za-z][\w.-]*/g;

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const FORBIDDEN_RE = FORBIDDEN.map(
  (word) => [word, new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(word)}(?![\\p{L}\\p{N}_])`, "iu")] as const,
);

function findViolations(lines: string[]): string[] {
  const found = new Set<string>();
  for (const line of lines) {
    for (const [word, re] of FORBIDDEN_RE) {
      if (re.test(line)) found.add(`служебное слово «${word}» в: ${line}`);
    }
    for (const match of line.match(MODEL_ID) ?? []) {
      found.add(`имя модели «${match}» в: ${line}`);
    }
    for (const match of line.match(/[A-Za-z]{2,}/g) ?? []) {
      if (!LATIN_ALLOWED.has(match.toLowerCase())) found.add(`латиница «${match}» в: ${line}`);
    }
  }
  return [...found];
}

// Visible text of the page, grouped by the parent element of each text node.
async function visibleLines(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    function excluded(start: Element | null): boolean {
      for (let el: Element | null = start; el; el = el.parentElement) {
        if (
          el.hasAttribute("data-model-content") ||
          el.hasAttribute("data-user-content") ||
          el.hasAttribute("data-brand") ||
          // legal-min: the English part of /privacy and Latin names inside its Russian part.
          (el.getAttribute("lang") ?? "").toLowerCase().startsWith("en")
        ) {
          return true;
        }
        if (["SCRIPT", "STYLE", "NOSCRIPT", "TEXTAREA", "TEMPLATE"].includes(el.tagName)) return true;
        const parent = el.parentElement;
        if (parent && parent.tagName === "DETAILS" && !(parent as HTMLDetailsElement).open && el.tagName !== "SUMMARY") {
          return true;
        }
      }
      return false;
    }

    function visible(el: Element): boolean {
      if (el.getClientRects().length === 0) return false;
      return el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    }

    const byParent = new Map<Element, string>();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue ?? "";
      if (!text.trim()) continue;
      const parent = node.parentElement;
      if (!parent || excluded(parent) || !visible(parent)) continue;
      byParent.set(parent, (byParent.get(parent) ?? "") + text);
    }

    const lines = [...byParent.values()].map((text) => text.replace(/\s+/g, " ").trim());

    document.querySelectorAll("input[placeholder], textarea[placeholder]").forEach((field) => {
      const placeholder = field.getAttribute("placeholder") ?? "";
      if (placeholder.trim() && visible(field) && !excluded(field.parentElement)) {
        lines.push(placeholder.trim());
      }
    });

    return lines.filter(Boolean);
  });
}

// Scan the current screen, save its screenshot and record what was found (soft: every screen is checked).
async function scan(page: Page, screen: string) {
  const width = page.viewportSize()?.width ?? 1440;
  const name = `${screen}-${width}`;
  if (width < 760) {
    await expectNoHorizontalScroll(page, name);
  }
  fs.mkdirSync(DIR, { recursive: true });
  await page.screenshot({ path: path.join(DIR, `${name}.png`) });
  const lines = await visibleLines(page);
  // The collector really sees the screen (guards against excluding everything by mistake).
  expect(lines.length, `${name}: visible lines collected`).toBeGreaterThan(5);
  const violations = findViolations(lines);
  if (violations.length > 0) {
    console.log(`\n[ru-scanner] ${name}: ${violations.length}\n  ${violations.join("\n  ")}`);
  }
  expect.soft(violations, `${name}: English / service words on screen`).toEqual([]);
}

function challengeText(label: string) {
  return (
    "Стоит ли нашей команде из 12 человек переводить сервис оплаты на микросервисы в этом квартале? " +
    `Бюджет ограничен, двое разработчиков. [проверка текстов ${label} ${Date.now()}-${Math.floor(Math.random() * 1e6)}]`
  );
}

async function askQuestion(page: Page, label: string) {
  await page.goto("/");
  await page.locator("#council-challenge").fill(challengeText(label));
  await page.getByRole("button", { name: "Подготовить бриф →" }).click();
}

async function briefReady(page: Page, label: string) {
  await askQuestion(page, label);
  await expect(page.getByText("Бриф подготовлен")).toBeVisible({ timeout: 60_000 });
}

test("ru scanner: the checks catch service words and model ids, and let Russian text through", () => {
  expect(findViolations(["Remaining balance: $98.75"]).length).toBeGreaterThan(0);
  expect(findViolations(["anthropic/claude-opus-5"]).some((line) => line.startsWith("имя модели"))).toBe(true);
  expect(findViolations(["partially_revise · 70%"]).length).toBeGreaterThan(0);
  expect(findViolations(["Эксперты ответили 5/5", "Скачать .md", "Баланс: $98.75", "0/30 000"])).toEqual([]);
});

test.beforeEach(async ({ request }) => {
  await stubReset(request);
});

test.afterEach(async ({ request }) => {
  await stubReset(request);
});

for (const width of WIDTHS) {
  test(`ru scanner: main path, decision, experts, history at ${width}px`, async ({ page, request }) => {
    test.setTimeout(240_000);
    await page.setViewportSize(viewportFor(width));
    await stubConfig(request, {
      byStep: { brief: "slow:2500", round1: "slow:2500", compare: "slow:2500", round2: "slow:2500", final: "slow:2500" },
    });

    await page.goto("/");
    await expect(page.locator("#council-challenge")).toBeVisible();
    // The balance in the top bar has loaded.
    await expect(page.locator("header").first()).not.toContainText("...", { timeout: 15_000 });
    await scan(page, "01-home");

    await page.locator("#council-challenge").fill(challengeText(`path-${width}`));
    await scan(page, "02-question");

    await page.getByRole("button", { name: "Подготовить бриф →" }).click();
    await expect(page.getByRole("heading", { name: "Готовим бриф" })).toBeVisible();
    await scan(page, "03-brief-loading");

    await expect(page.getByText("Бриф подготовлен")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("council-estimate")).toBeVisible();
    await scan(page, "04-brief-ready");

    await decideButton(page).click();
    await expect(page.getByRole("heading", { name: "Эксперты независимо исследуют задачу" })).toBeVisible();
    await scan(page, "05-round1");
    await expect(page.getByRole("heading", { name: "Сравниваем заключения экспертов" })).toBeVisible({ timeout: 60_000 });
    await scan(page, "06-compare");
    await expect(page.getByRole("heading", { name: "Эксперты пересматривают выводы" })).toBeVisible({ timeout: 60_000 });
    await scan(page, "07-round2");
    await expect(page.getByRole("heading", { name: "Формируем итоговое решение" })).toBeVisible({ timeout: 60_000 });
    await scan(page, "08-final-running");

    await expect(page.getByText("Итоговое решение готово")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(STUB_FINAL_SUMMARY).first()).toBeVisible();
    await scan(page, "09-decision");

    await page.getByRole("button", { name: "Открыть заключения экспертов" }).click();
    await expect(page.getByTestId("final-decision-card")).toBeVisible();
    await scan(page, "10-experts");
    await page.locator("article").nth(1).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(DIR, `10-experts-card-${width}.png`) });
    await page.getByRole("heading", { name: "Карта согласия экспертов" }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(DIR, `10-experts-comparison-${width}.png`) });
    await page.getByText("Раунд возражений").scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(DIR, `10-experts-round2-${width}.png`) });
    await page.getByTestId("final-decision-card").scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(DIR, `10-experts-final-card-${width}.png`) });

    if (width < 760) {
      await page.getByRole("button", { name: "Меню", exact: true }).click();
      await expect(page.locator("#app-menu")).toBeVisible();
      await scan(page, "11-menu-open");
    }
    await page.getByRole("link", { name: /История/ }).first().click();
    await expect(page).toHaveURL(/\/history$/);
    await expect(page.getByRole("button", { name: "Открыть кейс" }).first()).toBeVisible({ timeout: 30_000 });
    await scan(page, "12-history");

    await page.getByRole("button", { name: "Открыть кейс" }).first().click();
    await expect(page.getByTestId("history-decision")).toBeVisible({ timeout: 30_000 });
    await scan(page, "13-history-case-open");
    await page.getByTestId("history-decision").scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(DIR, `13-history-case-decision-${width}.png`) });
  });

  test(`ru scanner: clarifying questions at ${width}px`, async ({ page, request }) => {
    await page.setViewportSize(viewportFor(width));
    expect((await request.post(`${STUB}/__stub/config`, { data: { briefQuestions: true } })).ok()).toBeTruthy();
    await briefReady(page, `questions-${width}`);
    await page.getByRole("heading", { name: "Уточните важные детали" }).scrollIntoViewIfNeeded();
    await scan(page, "14-brief-questions");
  });

  test(`ru scanner: errors (expert failed, budget, final failed) at ${width}px`, async ({ page, request }) => {
    test.setTimeout(240_000);
    await page.setViewportSize(viewportFor(width));
    const form = page.locator("form");

    // Expert failed: the security expert and its fallback answer HTTP 500 on the stub.
    await briefReady(page, `expert-${width}`);
    await stubConfig(request, {
      byModel: Object.fromEntries(SECURITY_MODELS.map((model) => [model, "error500" as const])),
    });
    await decideButton(page).click();
    await expect(form.getByText("Анализ приостановлен")).toBeVisible({ timeout: 90_000 });
    await scan(page, "15-error-expert");

    // Final step failed: the chair's connection drops.
    await stubReset(request);
    await briefReady(page, `final-${width}`);
    await stubConfig(request, { byStep: { final: "drop" } });
    await decideButton(page).click();
    await expect(form.getByRole("heading", { name: "Не удалось получить итоговое решение" })).toBeVisible({ timeout: 90_000 });
    await scan(page, "16-error-final");

    // Budget stop: the same answer the API gives when the guard stops two experts (errorCode
    // budget_exhausted, see customer-budget.spec.ts for the real run on a second server).
    await stubReset(request);
    await briefReady(page, `budget-${width}`);
    const budgetStop = (route: Route) =>
      route.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({
          sessionId: "ru-scanner-budget",
          status: "round_one_incomplete",
          error: "Round 1 incomplete.",
          errorCode: "budget_exhausted",
          budgetLimitUsd: 0.1,
          execution: { rolesCompleted: 3, rolesRequested: 5 },
          failures: [
            { roleId: "chief_security", roleName: "Chief Security and Risk", model: "z-ai/glm-5.2", error: "Council budget exceeded.", errorCode: "budget_exhausted", budgetLimitUsd: 0.1 },
            { roleId: "chief_critic", roleName: "Chief Critic", model: "x-ai/grok-4", error: "Council budget exceeded.", errorCode: "budget_exhausted", budgetLimitUsd: 0.1 },
          ],
        }),
      });
    await page.route((url) => url.pathname === "/api/council", budgetStop);
    await decideButton(page).click();
    await expect(form.getByText("Анализ приостановлен")).toBeVisible({ timeout: 60_000 });
    await expect(form.getByText("Достигнут лимит бюджета", { exact: false }).first()).toBeVisible();
    await scan(page, "17-error-budget");
  });

  test(`ru scanner: empty history and empty search at ${width}px`, async ({ page }) => {
    await page.setViewportSize(viewportFor(width));
    await page.route("**/api/cases", (route) =>
      route.request().method() === "GET" ? route.fulfill({ json: { cases: [], total: 0 } }) : route.continue(),
    );
    await page.goto("/history");
    await expect(page.getByTestId("history-empty")).toBeVisible({ timeout: 30_000 });
    await scan(page, "18-history-empty");
  });

  // legal-min: "Как это работает и конфиденциальность" — the Russian part (lang="en" is skipped).
  test(`ru scanner: privacy page at ${width}px`, async ({ page }) => {
    await page.setViewportSize(viewportFor(width));
    await page.goto("/privacy");
    await expect(page.getByTestId("privacy-ru")).toBeVisible();
    await scan(page, "20-privacy");
  });

  test(`ru scanner: history search finds nothing at ${width}px`, async ({ page }) => {
    await page.setViewportSize(viewportFor(width));
    const oldCase = {
      id: "ru-scanner-case",
      title: "Старая запись",
      summary: "Запись в старом формате",
      starred: false,
      status: "needs_human_review",
      tags: [],
      createdAt: "2026-11-01T10:00:00.000Z",
      updatedAt: "2026-11-01T10:05:00.000Z",
      briefVersions: [],
      runs: [],
    };
    await page.route("**/api/cases", (route) =>
      route.request().method() === "GET" ? route.fulfill({ json: { cases: [oldCase], total: 1 } }) : route.continue(),
    );
    await page.goto("/history");
    await page.getByPlaceholder(/^Поиск/).fill("такого точно нет");
    await expect(page.getByTestId("history-search-empty")).toBeVisible({ timeout: 30_000 });
    await scan(page, "19-history-search-empty");
  });
}
