// Customer path in the browser on the local OpenRouter stub (e2e-path):
// home -> question -> brief -> council (Round 1 -> comparison -> Round 2 -> chair) -> decision
// -> /history shows the case -> open it again.
// Every step is screenshotted to .e2e-run/screenshots/e2e-path/<NN>-<step>-<width>.png.
//
// Each stage is made slow on the stub (byStep slow:<ms>) only so that the in-progress screen of
// that stage stays on screen long enough to be checked and photographed; the answers themselves
// are the normal "ok" stub answers.
import { expect, test } from "@playwright/test";

import {
  ROLE_NAMES,
  STUB_FINAL_SUMMARY,
  countSteps,
  decideButton,
  press,
  seen,
  shot,
  stubConfig,
  stubRequests,
  stubReset,
  uniqueChallenge,
  viewportFor,
  WIDTHS,
} from "./helpers";

const STAGE_DELAY = "slow:2500" as const;

test.beforeEach(async ({ request }) => {
  await stubReset(request);
});

for (const width of WIDTHS) {
  test(`customer path: question -> brief -> council -> decision -> history at ${width}px`, async ({ page, request }) => {
    test.setTimeout(180_000);
    await page.setViewportSize(viewportFor(width));
    await stubConfig(request, {
      byStep: { brief: STAGE_DELAY, round1: STAGE_DELAY, compare: STAGE_DELAY, round2: STAGE_DELAY, final: STAGE_DELAY },
    });
    const challenge = uniqueChallenge(`path-${width}`);

    // 01 home
    await page.goto("/");
    const input = page.locator("#council-challenge");
    await seen(page, page.getByRole("heading", { name: "Новое решение" }), "heading Новое решение");
    await expect(input).toBeEditable();
    await shot(page, `01-home-${width}`);

    // 02 question typed
    await input.fill(challenge);
    const prepare = page.getByRole("button", { name: "Подготовить бриф →" });
    await expect(prepare).toBeEnabled();
    await shot(page, `02-question-${width}`);

    // 03 brief is being prepared
    await prepare.click();
    await seen(page, page.getByRole("heading", { name: "Готовим бриф" }), "heading Готовим бриф");
    await shot(page, `03-brief-loading-${width}`);

    // 04 brief ready (the stub asks no clarifying questions; if the UI showed any, answer them)
    await seen(page, page.getByText("Бриф подготовлен"), "Бриф подготовлен", 60_000);
    await seen(page, page.getByText("Что нужно решить"), "Что нужно решить");
    const questions = page.getByPlaceholder("Ваш ответ");
    for (let index = 0; index < (await questions.count()); index += 1) {
      await questions.nth(index).fill("Two backend engineers, 3 months, no new hires.");
    }
    await expect(decideButton(page)).toBeEnabled();
    await shot(page, `04-brief-ready-${width}`);

    // 05 Round 1: experts work independently
    await decideButton(page).click();
    await seen(page, page.getByRole("heading", { name: "Эксперты независимо исследуют задачу" }), "stage Round 1");
    await shot(page, `05-round1-running-${width}`);

    // 06 comparison of the Round 1 answers (= Round 1 is done)
    await seen(page, page.getByRole("heading", { name: "Сравниваем заключения экспертов" }), "stage compare", 60_000);
    await shot(page, `06-compare-running-${width}`);

    // 07 Round 2: experts revise their answers
    await seen(page, page.getByRole("heading", { name: "Эксперты пересматривают выводы" }), "stage Round 2", 60_000);
    await shot(page, `07-round2-running-${width}`);

    // 08 the chair writes the final decision
    await seen(page, page.getByRole("heading", { name: "Формируем итоговое решение" }), "stage final", 60_000);
    await shot(page, `08-final-running-${width}`);

    // 09 final decision: text, number of experts / rounds
    await seen(page, page.getByText("Итоговое решение готово"), "Итоговое решение готово", 60_000);
    await seen(page, page.getByRole("heading", { name: "Решение совета" }), "heading Решение совета");
    await seen(page, page.getByText(STUB_FINAL_SUMMARY).first(), "decision summary");
    await seen(page, page.getByText("5 экспертов", { exact: true }), "chip 5 экспертов");
    await seen(page, page.getByText("2 раунда", { exact: true }), "chip 2 раунда");
    await page.getByText(STUB_FINAL_SUMMARY).first().scrollIntoViewIfNeeded();
    await shot(page, `09-decision-${width}`);

    // 10 expert conclusions: Round 1 5/5, Round 2 5/5, every role is named
    await page.getByRole("button", { name: "Открыть заключения экспертов" }).click();
    await seen(page, page.getByText("Эксперты ответили"), "Эксперты ответили");
    await expect(page.getByText("Эксперты ответили").locator("xpath=..")).toContainText("5/5");
    await seen(page, page.getByText("Второй раунд завершён: 5/5"), "Второй раунд завершён: 5/5");
    for (const role of ROLE_NAMES) {
      await seen(page, page.getByText(role).first(), `role ${role}`);
    }
    await page.getByText("Эксперты ответили").scrollIntoViewIfNeeded();
    await shot(page, `10-expert-details-${width}`);

    // The stub saw the whole council: 5 brief, 5 Round 1, 1 comparison, 5 Round 2, 1 chair.
    const log = await stubRequests(request);
    expect(countSteps(log, "brief")).toBe(5);
    expect(countSteps(log, "round1")).toBe(5);
    expect(countSteps(log, "compare")).toBe(1);
    expect(countSteps(log, "round2")).toBe(5);
    expect(countSteps(log, "final")).toBe(1);

    // 11 /history shows this case with the same decision.
    // Below 760 px the sidebar is folded: the user opens it with the "Меню" button (phone-usable).
    if (width < 760) {
      await page.getByRole("button", { name: "Меню", exact: true }).click();
    }
    await page.getByRole("link", { name: /История/ }).first().click();
    await expect(page).toHaveURL(/\/history$/);
    await seen(page, page.getByRole("heading", { name: "История решений" }), "heading История решений");
    // Search by the unique marker of this test's question (source text is searchable).
    const marker = challenge.slice(challenge.lastIndexOf("[") + 1, -1);
    await page.getByPlaceholder("Поиск по решениям, тегам и исходным данным…").fill(marker);
    const caseCard = page.locator("article").filter({ hasText: STUB_FINAL_SUMMARY });
    await expect(caseCard).toHaveCount(1, { timeout: 30_000 });
    // Status chip: the stub chair always sets humanReviewReason, so the case is "Требует проверки".
    await seen(page, caseCard.getByText(/^(Решение готово|Требует проверки)$/), "history status chip");
    await seen(page, caseCard.getByText("Запусков: 1"), "history Запусков: 1");
    await caseCard.scrollIntoViewIfNeeded();
    await shot(page, `11-history-${width}`);

    // 12 open the case again: the source text and the brief are shown, the decision stays on the card
    await caseCard.getByRole("button", { name: "Открыть кейс" }).click();
    await seen(page, caseCard.getByText("Исходные данные"), "history Исходные данные");
    // history-decision: the source text is collapsed below the full decision; expand it first.
    await press(page, caseCard.getByText("Исходные данные"));
    await seen(page, caseCard.getByText(challenge, { exact: true }), "history source text");
    await seen(page, caseCard.getByText(STUB_FINAL_SUMMARY), "history decision summary");
    await caseCard.getByText("Исходные данные").scrollIntoViewIfNeeded();
    await shot(page, `12-history-case-open-${width}`);
  });
}
