// Clarifying questions of the brief (release-prep):
// question -> the brief asks clarifying questions -> the user answers all of them -> brief ready
// -> council -> final decision; the answers reach the council input saved with the case.
// The stub asks questions only in this spec: POST /__stub/config {"briefQuestions": true} (docs/STUB.md).
// Screenshots: .e2e-run/screenshots/release-prep/<NN>-<step>-<width>.png.
import fs from "node:fs";
import path from "node:path";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { expectNoHorizontalScroll } from "./helpers";

const STUB = `http://127.0.0.1:${process.env.E2E_STUB_PORT || 4100}`;
const SHOTS_DIR = path.resolve(__dirname, "..", "..", "..", "..", ".e2e-run", "screenshots", "release-prep");
const WIDTHS = [1440, 390] as const;

// tests/stub-openrouter/server.mjs, STUB_BRIEF_QUESTIONS (same texts).
const QUESTIONS = [
  "[STUB] What budget is available for this change?",
  "[STUB] Who will own the result after the decision?",
  "[STUB] What is the latest acceptable date for the first step?",
];
const ANSWERS = ["About $20k this quarter.", "The billing team lead.", "End of next month."];
const STUB_FINAL_SUMMARY = "[STUB] Run a one-week pilot with fixed success metrics, then decide.";

async function shot(page: Page, name: string) {
  if ((page.viewportSize()?.width ?? 1440) < 760) {
    await expectNoHorizontalScroll(page, name);
  }
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS_DIR, `${name}.png`), fullPage: true });
}

// The user sees the element at every width (the 390 px layout is fixed by phone-usable).
async function seen(page: Page, locator: Locator, label: string, timeout = 15_000) {
  await expect(locator, label).toBeVisible({ timeout });
}

test.beforeEach(async ({ request }) => {
  expect((await request.post(`${STUB}/__stub/reset`)).ok()).toBeTruthy();
  const config = await request.post(`${STUB}/__stub/config`, { data: { briefQuestions: true } });
  expect(config.ok(), await config.text()).toBeTruthy();
});

test.afterEach(async ({ request }) => {
  // Back to the default (no questions) for the other specs.
  await request.post(`${STUB}/__stub/reset`);
});

for (const width of WIDTHS) {
  test(`brief questions: brief asks -> user answers -> decision at ${width}px`, async ({ page, request }) => {
    test.setTimeout(150_000);
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    const marker = `brief-questions-${width} ${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    const challenge =
      "Should our 12-person team move the billing service from a monolith to microservices this quarter? " +
      `Budget is limited, two backend engineers. [${marker}]`;

    // 01 question -> the brief comes back with three clarifying questions
    await page.goto("/");
    await page.locator("#council-challenge").fill(challenge);
    await page.getByRole("button", { name: "Подготовить бриф →" }).click();
    await seen(page, page.getByText("Бриф подготовлен"), "Бриф подготовлен", 60_000);
    await seen(page, page.getByRole("heading", { name: "Уточните важные детали" }), "heading Уточните важные детали");
    for (const question of QUESTIONS) {
      await seen(page, page.getByText(question, { exact: true }), `question ${question}`);
    }
    const answers = page.getByPlaceholder("Ваш ответ");
    await expect(answers).toHaveCount(QUESTIONS.length);
    const decide = page.getByRole("button", { name: "Получить решение →" });
    // Nothing answered yet: the council cannot start.
    await expect(decide).toBeDisabled();
    await page.getByRole("heading", { name: "Уточните важные детали" }).scrollIntoViewIfNeeded();
    await shot(page, `01-questions-${width}`);

    // 02 partial / blank answers keep the button disabled
    await answers.nth(0).fill(ANSWERS[0]);
    await answers.nth(1).fill(ANSWERS[1]);
    await answers.nth(2).fill("   ");
    await expect(decide).toBeDisabled();
    await shot(page, `02-partly-answered-${width}`);

    // 03 all answered -> the brief is ready to go
    await answers.nth(2).fill(ANSWERS[2]);
    await expect(decide).toBeEnabled();
    await decide.scrollIntoViewIfNeeded();
    await shot(page, `03-all-answered-${width}`);

    // 04 council -> final decision
    await decide.click();
    await seen(page, page.getByText("Итоговое решение готово"), "Итоговое решение готово", 90_000);
    await seen(page, page.getByText(STUB_FINAL_SUMMARY).first(), "decision summary");
    await page.getByText(STUB_FINAL_SUMMARY).first().scrollIntoViewIfNeeded();
    await shot(page, `04-decision-${width}`);

    // The stub saw the whole path once.
    const log = ((await (await request.get(`${STUB}/__stub/requests`)).json()) as { requests: { step: string }[] })
      .requests;
    const count = (step: string) => log.filter((entry) => entry.step === step).length;
    expect([count("brief"), count("round1"), count("compare"), count("round2"), count("final")]).toEqual([5, 5, 1, 5, 1]);

    // The answers went into the council input: the case's brief version holds every question with its answer
    // (components/council/lib/brief.ts, buildCouncilChallenge).
    const listed = await request.get(`/api/cases?q=${encodeURIComponent(marker)}`);
    expect(listed.ok()).toBeTruthy();
    const { cases } = (await listed.json()) as { cases: { briefVersions: { preparedBrief: string | null }[] }[] };
    expect(cases).toHaveLength(1);
    const prepared = cases[0].briefVersions.map((version) => version.preparedBrief || "").join("\n");
    QUESTIONS.forEach((question, index) => {
      expect(prepared).toContain(`Вопрос ${index + 1}: ${question}`);
      expect(prepared).toContain(`Ответ ${index + 1}: ${ANSWERS[index]}`);
    });
  });
}
