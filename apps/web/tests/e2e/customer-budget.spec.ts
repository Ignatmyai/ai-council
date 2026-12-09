// Budget limit reached (e2e-path).
//
// lib/council/budget-guard.ts: before every paid expert call (Round 1, Round 2, Round 2 retry) the
// server reserves a flat $0.03 for the council run; if the reserved total is already >= the limit
// COUNCIL_MAX_BUDGET_USD (default $8), the call throws BudgetExceededError. The real cost from
// `usage.cost` replaces the reservation afterwards. With the stub ($ fractions of a cent per call)
// the $8 default is never reached, so this spec starts its OWN second Next server (same build,
// same stub) with COUNCIL_MAX_BUDGET_USD=0.1: the 5 parallel Round 1 calls reserve
// 0 -> 0.03 -> 0.06 -> 0.09 -> 0.12, so the 5th expert is stopped by the budget guard.
// The expert steps are made slow on the stub so that all 5 calls really overlap: with instant
// answers a finished call replaces its $0.03 reservation by the tiny real cost before the next
// call reserves, and the guard never trips.
// The main webServer from playwright.config.ts keeps the default limit; nothing in the config changes.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

import {
  STUB,
  WIDTHS,
  decideButton,
  prepareBrief,
  press,
  seen,
  shot,
  stubConfig,
  stubReset,
  uniqueChallenge,
  viewportFor,
} from "./helpers";

// components/council/lib/error-messages.ts, errorCode "budget_exhausted" with budgetLimitUsd 0.1.
const BUDGET_TEXT = "Достигнут лимит бюджета на заседание ($0.10)";

// cost-fast: a budget stop offers the retry with its price when the remaining limit covers the
// guard's $0.03 per failed expert (API: retryAllowed + retryCostUsd). Screens go to .e2e-run/screenshots/cost-fast.
const COST_FAST_SHOTS = path.resolve(__dirname, "..", "..", "..", "..", ".e2e-run", "screenshots", "cost-fast");
const RETRY_WITH_PRICE = /^Повторить за ≈ \$\d+\.\d{4} →$/;

const OVERLAP = { byStep: { round1: "slow:2000", round2: "slow:2000" } } as const;

const APP_PORT = Number(process.env.E2E_APP_PORT || 3100);
const BUDGET_PORT = Number(process.env.E2E_BUDGET_APP_PORT || APP_PORT + 1);
const BUDGET_URL = `http://127.0.0.1:${BUDGET_PORT}`;
const BUDGET_LIMIT_USD = "0.1";

const webDir = path.resolve(__dirname, "..", "..");
// Inside the git-ignored .e2e-run folder; Next's working directory, so its .data lands here.
const runDir = path.join(webDir, ".e2e-run", "budget");

let server: ChildProcess | undefined;
let serverLog = "";

function stopServer() {
  if (!server?.pid) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(server.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    server.kill("SIGTERM");
  }
  server = undefined;
}

test.describe("budget limit", () => {
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async () => {
    test.setTimeout(90_000);
    fs.rmSync(path.join(runDir, ".data"), { recursive: true, force: true });
    fs.mkdirSync(runDir, { recursive: true });
    const stubApi = `${STUB}/api/v1`;
    server = spawn(
      process.execPath,
      [path.join(webDir, "node_modules", "next", "dist", "bin", "next"), "start", webDir, "-p", String(BUDGET_PORT), "-H", "127.0.0.1"],
      {
        cwd: runDir,
        env: {
          ...process.env,
          OPENROUTER_API_KEY: "stub-key",
          OPENROUTER_BASE_URL: stubApi,
          STUB_OPENROUTER_REDIRECT: stubApi,
          NODE_OPTIONS: `--import=${pathToFileURL(path.join(webDir, "tests", "stub-openrouter", "redirect-openrouter.mjs")).href}`,
          COUNCIL_MAX_BUDGET_USD: BUDGET_LIMIT_USD,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    server.stdout?.on("data", (chunk) => (serverLog += chunk));
    server.stderr?.on("data", (chunk) => (serverLog += chunk));

    await expect
      .poll(
        async () => {
          try {
            return (await fetch(`${BUDGET_URL}/`)).status;
          } catch {
            return 0;
          }
        },
        { timeout: 60_000, message: `second Next server on ${BUDGET_URL} did not start:\n${serverLog}` },
      )
      .toBe(200);
  });

  test.afterAll(() => {
    stopServer();
  });

  test.use({ baseURL: BUDGET_URL });

  // After fix-engine: the guard allows a call only if reserved + $0.03 <= limit, so with $0.10 three of
  // the five parallel Round 1 calls pass and two experts are stopped (errorCode budget_exhausted); the
  // Round 1 retry checks the budget too. After fix-ui the pause screen says so.
  // cost-fast: the 3 finished calls cost ~$0.002 each on the stub, so ~$0.094 of the limit is left —
  // enough for the 2 x $0.03 the retry reserves: the screen now offers "Повторить за ≈ $X" (was: no retry).
  // Without enough limit (Round 2 below) it is "Повтор недоступен" + "Вернуться к брифу" as before.
  async function pausedByBudget(page: Page, request: APIRequestContext, label: string) {
    await stubReset(request);
    await prepareBrief(page, uniqueChallenge(label));
    await stubConfig(request, OVERLAP);
    await decideButton(page).click();

    const form = page.locator("form");
    await expect(form.getByText("Анализ приостановлен")).toBeVisible({ timeout: 90_000 });
    await seen(page, form.getByRole("heading", { name: "3 из 5 экспертов завершили работу" }), "3 of 5 heading");
    expect(await roundOneRequests(request)).toBe(3);
    return form;
  }

  async function roundOneRequests(request: APIRequestContext) {
    const log = (await (await request.get(`${STUB}/__stub/requests`)).json()).requests as Array<{ step: string }>;
    return log.filter((entry) => entry.step === "round1").length;
  }

  for (const width of WIDTHS) {
    test(`budget limit is reached during Round 1 at ${width}px: the user is told, and the retry is offered with its price`, async ({ page, request }) => {
      // Was ДЕФЕКТ Д3 (test.fail until fix-engine + fix-ui): the budget stop looked like
      // "Временная ошибка ответа модели" with a paid retry button without any price.
      test.setTimeout(150_000);
      await page.setViewportSize(viewportFor(width));
      const form = await pausedByBudget(page, request, `budget-${width}`);

      await seen(page, form.getByText(BUDGET_TEXT, { exact: true }).first(), "budget reason under the experts");
      await expect(form.getByText(BUDGET_TEXT, { exact: true })).toHaveCount(2);
      await seen(
        page,
        form.getByText(`${BUDGET_TEXT}. Остатка лимита хватает на повтор недостающих экспертов за ≈ $`, { exact: false }),
        "budget message with the retry price",
      );
      await expect(form.getByText("Временная ошибка ответа модели")).toHaveCount(0);
      await expect(form.getByText("Ожидает повтора")).toHaveCount(2);
      await seen(page, page.getByRole("button", { name: RETRY_WITH_PRICE }), "retry button with the price");
      await expect(page.getByRole("button", { name: "Вернуться к брифу" })).toHaveCount(0);
      await shot(page, `04-round1-budget-retry-offered-${width}`, COST_FAST_SHOTS);
    });
  }

  for (const width of WIDTHS) {
    test(`budget limit at ${width}px: the priced retry finishes Round 1; Round 2 is stopped without enough limit -> back to the brief`, async ({ page, request }) => {
      // Replaces "no paid retry past the limit" (fix-ui): with the real remaining limit the Round 1 retry
      // fits (2 x $0.03 <= ~$0.094) and goes through the budget guard. Round 2 then reserves 2 more slots
      // (~$0.013 spent + 2 x $0.03 <= $0.10, the 3rd does not fit); 3 experts are left and 3 x $0.03 > ~$0.084
      // remaining, so no retry is offered and the user goes back to the brief.
      test.setTimeout(180_000);
      await page.setViewportSize(viewportFor(width));
      const form = await pausedByBudget(page, request, `budget-retry-${width}`);

      await press(page, page.getByRole("button", { name: RETRY_WITH_PRICE }));
      await expect(form.getByText("Второй раунд приостановлен")).toBeVisible({ timeout: 90_000 });
      await seen(page, form.getByRole("heading", { name: "2 из 5 экспертов завершили пересмотр" }), "2 of 5 heading");
      await seen(page, form.getByText(`${BUDGET_TEXT}. Повтор не предлагается`, { exact: false }), "budget message, no retry");
      await expect(form.getByText("Повтор недоступен")).toHaveCount(3);
      await expect(page.getByRole("button", { name: /^Повторить/ })).toHaveCount(0);
      await shot(page, `05-round2-budget-no-retry-${width}`, COST_FAST_SHOTS);

      const log = (await (await request.get(`${STUB}/__stub/requests`)).json()).requests as Array<{ step: string }>;
      expect(log.filter((entry) => entry.step === "round1")).toHaveLength(5);
      expect(log.filter((entry) => entry.step === "round2")).toHaveLength(2);
      expect(log.filter((entry) => entry.step === "final")).toHaveLength(0);

      await press(page, page.getByRole("button", { name: "Вернуться к брифу" }));
      await expect(page.getByText("Бриф подготовлен")).toBeVisible();
    });
  }
});
