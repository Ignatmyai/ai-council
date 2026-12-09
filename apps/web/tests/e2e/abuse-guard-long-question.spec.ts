// abuse-guard, defect found while adding the question limit: a question near the 30 000 limit of
// the input field passed the brief, then /api/council refused the prepared text (question + brief +
// answers > 30 000) with an English 413. Now /api/council allows question limit + 20 000
// (ABUSE_MAX_CHALLENGE_CHARS) and answers in Russian with errorCode too_large above that.
// Runs on the main e2e server with the default limits.
import path from "node:path";

import { expect, test } from "@playwright/test";

import { WIDTHS, decideButton, prepareBrief, seen, shot, stubReset, uniqueChallenge, viewportFor } from "./helpers";

const SHOTS = path.resolve(__dirname, "..", "..", "..", "..", ".e2e-run", "screenshots", "abuse-guard");
const QUESTION_CHARS = 29_500;

for (const width of WIDTHS) {
  test(`a ${QUESTION_CHARS}-character question goes through the brief AND the council at ${width}px`, async ({ page, request }) => {
    test.setTimeout(150_000);
    await page.setViewportSize(viewportFor(width));
    await stubReset(request);

    const base = uniqueChallenge(`long-council-${width}`) + " Подробности: ";
    const question = (base + "у нас монолит, команда из двух бэкендеров, сроки жёсткие. ".repeat(600)).slice(0, QUESTION_CHARS);
    await prepareBrief(page, question);

    const council = page.waitForResponse((res) => res.url().endsWith("/api/council") && res.request().method() === "POST");
    await decideButton(page).click();
    const response = await council;
    expect(response.status(), "the prepared text (question + brief) is accepted").toBe(200);

    await seen(page, page.getByText("Итоговое решение готово"), "decision ready", 120_000);
    await expect(page.getByText(/слишком длинный|too large/i)).toHaveCount(0);
    await shot(page, `05-long-question-decision-${width}`, SHOTS);
  });
}
