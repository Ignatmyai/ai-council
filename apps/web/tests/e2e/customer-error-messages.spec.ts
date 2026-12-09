// What the user reads when a council step fails (fix-ui).
// The brief and the steps before the failure run for real on the stub; the failing API answer is
// replaced in the browser with page.route, so the UI is checked without the engine:
// - answers WITH `errorCode` (contract with fix-engine) -> plain-Russian text by code;
// - a dropped connection (route.abort) -> "связь оборвалась" + retry of that step only.
// Screenshots: .e2e-run/screenshots/fix-ui/3x-*-<width>.png.
import { expect, test, type Page, type Route } from "@playwright/test";

import {
  FIX_UI_SHOTS_DIR,
  STUB_FINAL_SUMMARY,
  WIDTHS,
  countSteps,
  decideButton,
  prepareBrief,
  press,
  seen,
  shot,
  stubRequests,
  stubReset,
  uniqueChallenge,
  viewportFor,
} from "./helpers";

const SECURITY_FAILURE = {
  roleId: "security",
  roleName: "Chief Security and Risk",
  model: "z-ai/glm-5.2",
};

const BUDGET_TEXT = "Достигнут лимит бюджета на заседание ($0.10)";

// Route only the exact API path (so /api/council does not catch /api/council/compare etc.).
// Returns the function that removes this route (unroute needs the same matcher object).
async function routeApi(page: Page, pathname: string, handler: (route: Route) => Promise<void> | void) {
  const matcher = (url: URL) => url.pathname === pathname;
  await page.route(matcher, handler);
  return () => page.unroute(matcher);
}

function json(status: number, body: unknown) {
  return { status, contentType: "application/json", body: JSON.stringify(body) };
}

function roundOneIncomplete(failure: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return json(409, {
    sessionId: "fix-ui-mock-round-one",
    status: "round_one_incomplete",
    error: "Round 1 incomplete.",
    execution: null,
    failures: [{ ...SECURITY_FAILURE, ...failure }],
    ...extra,
  });
}

function roundTwoIncomplete(failure: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return json(409, {
    councilId: "fix-ui-mock-round-two",
    status: "round_two_incomplete",
    error: "Round 2 remains incomplete.",
    execution: null,
    failures: [{ ...SECURITY_FAILURE, ...failure }],
    ...extra,
  });
}

test.beforeEach(async ({ request }) => {
  await stubReset(request);
});

for (const width of WIDTHS) {
  test.describe(`${width}px`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize(viewportFor(width));
    });

    test("Round 1 stopped by the budget (errorCode budget_exhausted): budget message, no paid retry", async ({ page }) => {
      await prepareBrief(page, uniqueChallenge(`msg-r1-budget-${width}`));
      await routeApi(page, "/api/council", (route) =>
        route.fulfill(
          roundOneIncomplete(
            { error: "Council run exceeded budget.", errorCode: "budget_exhausted" },
            { errorCode: "budget_exhausted", budgetLimitUsd: 0.1, budgetSpentUsd: 0.12 },
          ),
        ),
      );
      await decideButton(page).click();

      const form = page.locator("form");
      await seen(page, form.getByText("Анализ приостановлен"), "pause label");
      await seen(page, form.getByText(BUDGET_TEXT, { exact: true }), "budget reason under the expert");
      await seen(page, form.getByText(`${BUDGET_TEXT}. Повтор не предлагается`, { exact: false }), "budget message");
      await expect(form.getByText("Временная ошибка ответа модели")).toHaveCount(0);
      await expect(page.getByRole("button", { name: /Повторить недостающ/ })).toHaveCount(0);
      await expect(form.getByText("Повтор недоступен")).toHaveCount(1);
      await shot(page, `30-round1-budget-${width}`, FIX_UI_SHOTS_DIR);

      // The way out instead of a paid retry: back to the brief.
      await press(page, page.getByRole("button", { name: "Вернуться к брифу" }));
      await expect(page.getByText("Бриф подготовлен")).toBeVisible();
    });

    test("Round 1 expert failed (model_failed), retry fails again (upstream_unavailable): reason and 'retry failed' are shown", async ({ page }) => {
      await prepareBrief(page, uniqueChallenge(`msg-r1-model-${width}`));
      await routeApi(page, "/api/council", (route) =>
        route.fulfill(roundOneIncomplete({ error: "HTTP 500", errorCode: "model_failed" })),
      );
      let retryCalls = 0;
      await routeApi(page, "/api/council/executions/retry", (route) => {
        retryCalls += 1;
        return route.fulfill(roundOneIncomplete({ error: "fetch failed", errorCode: "upstream_unavailable" }));
      });
      await decideButton(page).click();

      const form = page.locator("form");
      await seen(page, form.getByText("Модель эксперта не ответила или вернула ошибку."), "model_failed reason");
      const retry = page.getByRole("button", { name: "Повторить недостающего эксперта →" });
      await expect(retry).toBeEnabled();
      await shot(page, `31-round1-model-failed-${width}`, FIX_UI_SHOTS_DIR);

      await press(page, retry);
      await seen(page, form.getByText("Повтор не удался — не все эксперты ответили.", { exact: false }), "retry failed message");
      await seen(
        page,
        form.getByText("Безопасность и риски: Сервис моделей сейчас недоступен или связь с ним оборвалась.", { exact: false }),
        "retry failure reason",
      );
      expect(retryCalls).toBe(1);
      await expect(retry).toBeEnabled();
      await shot(page, `32-round1-retry-failed-${width}`, FIX_UI_SHOTS_DIR);
    });

    test("Round 2 retry answered 409 (no errorCode, as today): the user is told that the retry failed and why", async ({ page, request }) => {
      // Д2-UI: before fix-ui the same pause came back silently.
      await prepareBrief(page, uniqueChallenge(`msg-r2-409-${width}`));
      await routeApi(page, "/api/council/round-two", (route) =>
        route.fulfill(roundTwoIncomplete({ error: "Round 2 failed." })),
      );
      await routeApi(page, "/api/council/round-two/retry", (route) =>
        route.fulfill(roundTwoIncomplete({ error: "Round 2 requested model does not match the immutable snapshot." })),
      );
      await decideButton(page).click();

      const form = page.locator("form");
      await seen(page, form.getByText("Второй раунд приостановлен"), "round 2 pause");
      await expect(form.getByText("Повтор не удался", { exact: false })).toHaveCount(0);
      const retry = page.getByRole("button", { name: "Повторить недостающего эксперта →" });
      await press(page, retry);
      await seen(page, form.getByText("Повтор не удался — второй раунд всё ещё не завершён.", { exact: false }), "retry failed message");
      await seen(
        page,
        form.getByText("Безопасность и риски: Round 2 requested model does not match the immutable snapshot.", { exact: false }),
        "raw reason without errorCode",
      );
      await expect(retry).toBeEnabled();
      await shot(page, `33-round2-retry-409-${width}`, FIX_UI_SHOTS_DIR);
      // Real round 1 + comparison ran on the stub, Round 2 and the chair were never asked.
      const log = await stubRequests(request);
      expect(countSteps(log, "round2") + countSteps(log, "final")).toBe(0);
    });

    test("Round 2 retry stopped by the budget (errorCode budget_exhausted): budget message, retry button gone", async ({ page }) => {
      await prepareBrief(page, uniqueChallenge(`msg-r2-budget-${width}`));
      await routeApi(page, "/api/council/round-two", (route) =>
        route.fulfill(roundTwoIncomplete({ error: "Round 2 failed.", errorCode: "model_failed" })),
      );
      await routeApi(page, "/api/council/round-two/retry", (route) =>
        route.fulfill(
          roundTwoIncomplete(
            { error: "Council run exceeded budget.", errorCode: "budget_exhausted", budgetLimitUsd: 0.1 },
            { errorCode: "budget_exhausted", budgetLimitUsd: 0.1, budgetSpentUsd: 0.1 },
          ),
        ),
      );
      await decideButton(page).click();

      const form = page.locator("form");
      await seen(page, form.getByText("Второй раунд приостановлен"), "round 2 pause");
      await seen(page, form.getByText("Модель эксперта не ответила или вернула ошибку."), "model_failed reason in Round 2");
      await press(page, page.getByRole("button", { name: "Повторить недостающего эксперта →" }));
      await seen(page, form.getByText(`${BUDGET_TEXT}. Повтор не предлагается`, { exact: false }), "budget message");
      await expect(page.getByRole("button", { name: /Повторить недостающ/ })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Вернуться к брифу" })).toBeEnabled();
      // One budget message, not a second "retry failed" box repeating it.
      await expect(form.getByText("Повтор не удался", { exact: false })).toHaveCount(0);
      await shot(page, `34-round2-budget-${width}`, FIX_UI_SHOTS_DIR);
    });

    test("comparison request dropped (connection reset): 'связь оборвалась' and a retry of the comparison only", async ({ page, request }) => {
      await prepareBrief(page, uniqueChallenge(`msg-compare-drop-${width}`));
      const unrouteCompare = await routeApi(page, "/api/council/compare", (route) => route.abort("connectionreset"));
      await decideButton(page).click();

      const form = page.locator("form");
      await seen(page, form.getByRole("heading", { name: "Не удалось получить итоговое решение" }), "error heading");
      await seen(page, form.getByText("Не удалось сравнить заключения экспертов.", { exact: false }), "comparison lead");
      await seen(page, form.getByText("Причина: Связь с сервисом оборвалась", { exact: false }), "network reason");
      await expect(page.getByRole("heading", { name: "Эксперты независимо исследуют задачу" })).toHaveCount(0);
      await shot(page, `35-compare-dropped-${width}`, FIX_UI_SHOTS_DIR);

      await unrouteCompare();
      await stubReset(request);
      await press(page, page.getByRole("button", { name: "Повторить сравнение →" }));
      await expect(page.getByText("Итоговое решение готово")).toBeVisible({ timeout: 60_000 });
      await seen(page, page.getByText(STUB_FINAL_SUMMARY).first(), "decision after the comparison retry");
      // Round 1 is not asked again: comparison, Round 2 and the chair only.
      const log = await stubRequests(request);
      expect(countSteps(log, "round1")).toBe(0);
      expect(countSteps(log, "compare")).toBe(1);
      expect(countSteps(log, "final")).toBe(1);
    });

    test("final step answered 502 with errorCode upstream_unavailable: plain reason, the retry gives the decision", async ({ page, request }) => {
      await prepareBrief(page, uniqueChallenge(`msg-final-502-${width}`));
      const unrouteFinalize = await routeApi(page, "/api/council/finalize", (route) =>
        route.fulfill(json(502, { error: "Final Decision Card could not be completed.", errorCode: "upstream_unavailable" })),
      );
      await decideButton(page).click();

      const form = page.locator("form");
      await seen(page, form.getByText("Председатель совета не смог подготовить итоговое решение.", { exact: false }), "final lead");
      await seen(
        page,
        form.getByText("Причина: Сервис моделей сейчас недоступен или связь с ним оборвалась.", { exact: true }),
        "reason by errorCode",
      );
      await expect(form.getByText("Final Decision Card could not be completed.", { exact: false })).toHaveCount(0);
      await shot(page, `36-final-upstream-${width}`, FIX_UI_SHOTS_DIR);

      await unrouteFinalize();
      await stubReset(request);
      await press(page, page.getByRole("button", { name: "Повторить итоговое решение →" }));
      await expect(page.getByText("Итоговое решение готово")).toBeVisible({ timeout: 60_000 });
      const log = await stubRequests(request);
      expect(countSteps(log, "final")).toBe(1);
      expect(countSteps(log, "round1") + countSteps(log, "round2")).toBe(0);
    });

    test("Round 1 request failed with errorCode internal_error: plain text instead of the raw API message", async ({ page }) => {
      await prepareBrief(page, uniqueChallenge(`msg-r1-internal-${width}`));
      await routeApi(page, "/api/council", (route) =>
        route.fulfill(json(500, { error: "Council request failed.", errorCode: "internal_error" })),
      );
      await decideButton(page).click();

      const form = page.locator("form");
      await seen(page, form.getByText("Внутренняя ошибка сервиса.", { exact: true }), "internal_error text");
      await expect(form.getByText("Council request failed.")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Вернуться к брифу" })).toBeEnabled();
      await shot(page, `37-round1-internal-${width}`, FIX_UI_SHOTS_DIR);
    });
  });
}
