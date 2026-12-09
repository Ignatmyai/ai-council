// Customer path with failures, on the local OpenRouter stub (e2e-path).
// What does the user see when one expert fails, when a step is retried, when the chair's answer
// is cut off or broken? Screenshots: .e2e-run/screenshots/e2e-path/2x-*.png.
//
// Rule for these tests: adequate behaviour -> normal green test; confusing / hanging / nothing
// shown -> test.fail(...) with a comment "ДЕФЕКТ: ...".
import { expect, test, type Page } from "@playwright/test";

import {
  FIX_UI_SHOTS_DIR,
  MERGED_SHOTS_DIR,
  MODEL_FAILED_TEXT,
  SECURITY_MODELS,
  STUB_FINAL_SUMMARY,
  countSteps,
  decideButton,
  prepareBrief,
  press,
  shot,
  stubConfig,
  stubRequests,
  stubReset,
  uniqueChallenge,
  seen,
  viewportFor,
  WIDTHS,
} from "./helpers";

// Reason of a failed chair call by stub mode (errorCode from fix-engine -> text from error-messages.ts).
const FINAL_REASON = {
  drop: "Причина: Сервис моделей сейчас недоступен или связь с ним оборвалась.",
  // A body that is not JSON at all is classified by the engine as an upstream failure
  // (lib/council/error-codes.ts), not as invalid_model_response.
  badjson: "Причина: Сервис моделей сейчас недоступен или связь с ним оборвалась.",
} as const;

const failSecurityExpert = {
  byModel: Object.fromEntries(SECURITY_MODELS.map((model) => [model, "error500" as const])),
};

test.beforeEach(async ({ page, request }) => {
  await stubReset(request);
  await page.setViewportSize(viewportFor(1440));
});

async function expectDecision(page: Page, timeout = 90_000) {
  await expect(page.getByText("Итоговое решение готово")).toBeVisible({ timeout });
  await expect(page.getByText(STUB_FINAL_SUMMARY).first()).toBeVisible();
}

async function expectRoundOnePaused(page: Page) {
  await expect(page.getByText("Анализ приостановлен")).toBeVisible({ timeout: 90_000 });
  await expect(page.getByRole("heading", { name: "4 из 5 экспертов завершили работу" })).toBeVisible();
  await expect(page.locator("form").getByText("Безопасность и риски", { exact: true })).toBeVisible();
  await expect(page.getByText("Ожидает повтора")).toHaveCount(1);
}

test("one expert fails in Round 1 (model and its fallback answer 500): the council pauses and names the expert", async ({ page, request }) => {
  await prepareBrief(page, uniqueChallenge("expert-fails"));
  // Fail only the council calls: the brief is already prepared with all 5 brief models.
  await stubConfig(request, failSecurityExpert);
  await decideButton(page).click();

  await expectRoundOnePaused(page);
  // After fix-engine the failed role carries errorCode model_failed -> plain Russian reason.
  await expect(page.locator("form").getByText(MODEL_FAILED_TEXT, { exact: true })).toBeVisible();
  await expect(page.getByText("Временная ошибка ответа модели")).toHaveCount(0);
  await expect(page.getByText("Готовые заключения сохранены.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Повторить недостающего эксперта →" })).toBeEnabled();
  await shot(page, "20-round1-expert-failed-1440");
  await shot(page, "20-round1-expert-failed-1440", MERGED_SHOTS_DIR);

  // HTTP 500 is not "transient" for Round 1 (lib/council/round-one.ts isTransientError: only
  // 429/502/503/504/network), so the fallback model is not tried: one failed call, no final decision.
  const log = await stubRequests(request);
  expect(log.filter((entry) => entry.step === "round1" && entry.mode === "error500").map((entry) => entry.model)).toEqual([
    SECURITY_MODELS[0],
  ]);
  expect(countSteps(log, "round1", "ok")).toBe(4);
  expect(countSteps(log, "final")).toBe(0);
});

test("one expert fails at 390px: the pause screen and the retry button are reachable", async ({ page, request }) => {
  await page.setViewportSize(viewportFor(390));
  await prepareBrief(page, uniqueChallenge("expert-fails-390"));
  await stubConfig(request, failSecurityExpert);
  await decideButton(page).click();

  await expect(page.getByText("Анализ приостановлен")).toBeVisible({ timeout: 90_000 });
  const retry = page.getByRole("button", { name: "Повторить недостающего эксперта →" });
  await expect(retry).toBeVisible();
  await page.getByText("Анализ приостановлен").scrollIntoViewIfNeeded();
  await expect(page.locator("form").getByText(MODEL_FAILED_TEXT, { exact: true })).toBeVisible();
  await shot(page, "20-round1-expert-failed-390");
  await shot(page, "20-round1-expert-failed-390", MERGED_SHOTS_DIR);

  // phone-usable: the retry button is pressed with a normal click at 390 px and finishes the council.
  await stubReset(request);
  await retry.click();
  await expectDecision(page);
  await shot(page, "21-round1-retry-done-390");
});

test("retry of the failed Round 1 expert via the UI button finishes the council", async ({ page, request }) => {
  await prepareBrief(page, uniqueChallenge("retry-round1"));
  await stubConfig(request, failSecurityExpert);
  await decideButton(page).click();
  await expectRoundOnePaused(page);

  // The provider is healthy again; the user presses the retry button.
  await stubReset(request);
  await page.getByRole("button", { name: "Повторить недостающего эксперта →" }).click();
  await expectDecision(page);
  await expect(page.getByText("5 экспертов", { exact: true })).toBeVisible();
  await shot(page, "21-round1-retry-done-1440");

  // Only the missing expert was asked again in Round 1; then Round 2 (5), comparison (1), chair (1).
  const log = await stubRequests(request);
  expect(log.filter((entry) => entry.step === "round1").map((entry) => entry.model)).toEqual([SECURITY_MODELS[0]]);
  expect(countSteps(log, "compare")).toBe(1);
  expect(countSteps(log, "round2")).toBe(5);
  expect(countSteps(log, "final")).toBe(1);
});

test("one expert fails in Round 2: the council pauses and names the expert", async ({ page, request }) => {
  await prepareBrief(page, uniqueChallenge("fail-round2"));
  // Hold the comparison step so the expert can be failed only for Round 2.
  await stubConfig(request, { byStep: { compare: "slow:4000" } });
  await decideButton(page).click();
  await expect(page.getByRole("heading", { name: "Сравниваем заключения экспертов" })).toBeVisible({ timeout: 60_000 });
  await stubConfig(request, failSecurityExpert);

  await expect(page.getByText("Второй раунд приостановлен")).toBeVisible({ timeout: 90_000 });
  await expect(page.getByRole("heading", { name: "4 из 5 экспертов завершили пересмотр" })).toBeVisible();
  await expect(page.locator("form").getByText("Безопасность и риски", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Повторить недостающего эксперта →" })).toBeEnabled();
  await shot(page, "22-round2-expert-failed-1440");
  expect(countSteps(await stubRequests(request), "final")).toBe(0);
});

test("retry of the failed Round 2 expert via the UI button finishes the council", async ({ page, request }) => {
  // Was ДЕФЕКТ Д2 (test.fail until fix-engine): the retry answer of the fallback model was
  // rejected by the snapshot model check. Now the store accepts exactly fallbackModelFor(snapshot model).
  await prepareBrief(page, uniqueChallenge("retry-round2"));
  await stubConfig(request, { byStep: { compare: "slow:4000" } });
  await decideButton(page).click();
  await expect(page.getByRole("heading", { name: "Сравниваем заключения экспертов" })).toBeVisible({ timeout: 60_000 });
  await stubConfig(request, failSecurityExpert);
  await expect(page.getByText("Второй раунд приостановлен")).toBeVisible({ timeout: 90_000 });
  await expect(page.locator("form").getByText(MODEL_FAILED_TEXT, { exact: true })).toBeVisible();

  // The provider is healthy again; the user presses the retry button.
  await stubReset(request);
  const retryResponse = page.waitForResponse((response) => response.url().includes("/api/council/round-two/retry"));
  await page.getByRole("button", { name: "Повторить недостающего эксперта →" }).click();
  const response = await retryResponse;
  test.info().annotations.push({ type: "round-two-retry", description: `${response.status()} ${(await response.text()).slice(0, 300)}` });
  expect(response.ok()).toBe(true);
  await expectDecision(page, 30_000);
  await shot(page, "23-round2-retry-done-1440", MERGED_SHOTS_DIR);

  // Only the missing expert was asked again in Round 2 (on its fallback model), then the chair once.
  const log = await stubRequests(request);
  expect(log.filter((entry) => entry.step === "round2").map((entry) => `${entry.model}:${entry.mode}`)).toEqual([
    `${SECURITY_MODELS[1]}:ok`,
  ]);
  expect(countSteps(log, "round1") + countSteps(log, "compare")).toBe(0);
  expect(countSteps(log, "final")).toBe(1);
});

for (const mode of ["drop", "badjson"] as const) {
  for (const width of WIDTHS) {
    test(`chair answer is broken (${mode}) at ${width}px: the user gets a clear error and a way to get the decision`, async ({ page, request }) => {
      // Was ДЕФЕКТ Д1 (test.fail until fix-ui): the final-step error was invisible and step 3
      // kept the spinner "Эксперты независимо исследуют задачу" forever. Now step 3 says that the
      // final decision could not be made, gives the reason and a retry of the final step only
      // (both rounds are kept: the retry asks the chair again and nothing else).
      await page.setViewportSize(viewportFor(width));
      await prepareBrief(page, uniqueChallenge(`final-${mode}-${width}`));
      await stubConfig(request, { byStep: { final: mode } });
      const finalize = page.waitForResponse((response) => response.url().includes("/api/council/finalize"), {
        timeout: 120_000,
      });
      await decideButton(page).click();
      const finalizeResponse = await finalize;
      test.info().annotations.push({ type: "finalize-status", description: String(finalizeResponse.status()) });
      expect(countSteps(await stubRequests(request), "final", mode)).toBeGreaterThanOrEqual(1);
      expect(finalizeResponse.ok()).toBe(false);
      await expect(page.getByText("Итоговое решение готово")).toHaveCount(0);

      const form = page.locator("form");
      await seen(page, form.getByRole("heading", { name: "Не удалось получить итоговое решение" }), "final error heading");
      await seen(page, form.getByText("Председатель совета не смог подготовить итоговое решение.", { exact: false }), "final error lead");
      await seen(page, form.getByText(/^Причина: /), "final error reason");
      // After fix-engine the API sends errorCode -> the reason is plain Russian, not the raw server text.
      await seen(page, form.getByText(FINAL_REASON[mode], { exact: true }), "final error reason by errorCode");
      await expect(form.getByText("Final Decision Card could not be completed.", { exact: false })).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "Эксперты независимо исследуют задачу" })).toHaveCount(0);
      const retry = page.getByRole("button", { name: "Повторить итоговое решение →" });
      await expect(retry).toBeEnabled();
      await expect(page.getByRole("button", { name: "Вернуться к брифу" })).toBeEnabled();
      await shot(page, `24-final-${mode}-error-${width}`, FIX_UI_SHOTS_DIR);
      await shot(page, `24-final-${mode}-error-${width}`, MERGED_SHOTS_DIR);

      // The chair is healthy again; the retry asks only the chair (no Round 1 / comparison / Round 2 calls).
      await stubReset(request);
      await press(page, retry);
      await expect(page.getByText("Итоговое решение готово")).toBeVisible({ timeout: 60_000 });
      await seen(page, page.getByText(STUB_FINAL_SUMMARY).first(), "decision text after the final retry");
      const log = await stubRequests(request);
      expect(countSteps(log, "final")).toBe(1);
      expect(countSteps(log, "round1") + countSteps(log, "compare") + countSteps(log, "round2")).toBe(0);
      await shot(page, `25-final-${mode}-retry-done-${width}`, FIX_UI_SHOTS_DIR);
      await shot(page, `25-final-${mode}-retry-done-${width}`, MERGED_SHOTS_DIR);
    });
  }
}
