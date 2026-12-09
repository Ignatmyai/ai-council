// speed-skip: Round 2 only when it is needed (owner mode).
//   - comparator agreement 85 % (>= default COUNCIL_ROUND2_SKIP_AGREEMENT 80), no "critical"
//     disagreement -> no Round 2 request at the stub, $0 for Round 2, the decision says
//     "Эксперты согласились, спор не понадобился." and "1 раунд"; the history card says it too;
//   - 95 % but a "critical" disagreement (someone is against) -> Round 2 runs (5 requests), no phrase.
// Screenshots: .e2e-run/screenshots/speed-skip/<name>-<width>.png.
import path from "node:path";

import { expect, test, type APIRequestContext } from "@playwright/test";

import {
  STUB,
  STUB_FINAL_SUMMARY,
  WIDTHS,
  countSteps,
  decideButton,
  prepareBrief,
  seen,
  shot,
  stubRequests,
  stubReset,
  uniqueChallenge,
  viewportFor,
} from "./helpers";

const SHOTS = path.resolve(__dirname, "..", "..", "..", "..", ".e2e-run", "screenshots", "speed-skip");

const NOTE = "Эксперты согласились, спор не понадобился.";

async function compareAnswer(
  request: APIRequestContext,
  compareAgreement: number,
  compareCriticality: "critical" | "important" | "optional",
) {
  const response = await request.post(`${STUB}/__stub/config`, { data: { compareAgreement, compareCriticality } });
  expect(response.ok(), await response.text()).toBeTruthy();
}

test.beforeEach(async ({ request }) => {
  await stubReset(request);
});

test.afterEach(async ({ request }) => {
  await stubReset(request);
});

for (const width of WIDTHS) {
  test(`agreement 85 %, nobody against: Round 2 skipped, $0, no request, phrase in the decision at ${width}px`, async ({
    page,
    request,
  }) => {
    test.setTimeout(180_000);
    await page.setViewportSize(viewportFor(width));
    await compareAnswer(request, 0.85, "important");

    const challenge = uniqueChallenge(`speed-skip-${width}`);
    await prepareBrief(page, challenge);

    // The Round 2 API answer of this council: skipped, free.
    const roundTwoAnswer = page.waitForResponse(
      (response) => response.url().endsWith("/api/council/round-two") && response.request().method() === "POST",
    );
    await decideButton(page).click();
    const roundTwo = await (await roundTwoAnswer).json();
    expect(roundTwo).toMatchObject({ status: "round_two_completed", incrementalCostUsd: 0 });
    expect(roundTwo.roundTwo.skipped).toBe(true);
    expect(roundTwo.roundTwo.totals.costUsd).toBe(0);

    await expect(page.getByText("Итоговое решение готово")).toBeVisible({ timeout: 90_000 });
    await expect(page.getByText(STUB_FINAL_SUMMARY).first()).toBeVisible();
    await seen(page, page.getByTestId("round-two-skipped-note").first(), "skip phrase");
    await expect(page.getByTestId("round-two-skipped-note").first()).toHaveText(NOTE);
    await expect(page.getByText("1 раунд", { exact: true })).toBeVisible();
    await expect(page.getByText("2 раунда", { exact: true })).toHaveCount(0);

    // Stub log: no Round 2 request at all; brief, Round 1, comparison and the chair as usual.
    const log = await stubRequests(request);
    expect(countSteps(log, "round2")).toBe(0);
    expect(countSteps(log, "brief")).toBe(5);
    expect(countSteps(log, "round1")).toBe(5);
    expect(countSteps(log, "compare")).toBe(1);
    expect(countSteps(log, "final")).toBe(1);
    await shot(page, `01-decision-skipped-${width}`, SHOTS);

    // Expert details: the chair's card says the same.
    await page.getByRole("button", { name: "Открыть заключения экспертов" }).click();
    await expect(page.getByTestId("round-two-skipped-note")).toHaveCount(2);
    await expect(page.getByText("Раундов: 1")).toBeVisible();
    // speed-visible: the threshold skip goes through the same skippedRoundTwo path, so the step
    // times under "Подробнее" say "раунд 2 пропущен".
    const card = page.getByTestId("final-decision-card");
    await card.locator("summary", { hasText: "Подробнее" }).click();
    await expect(card.getByTestId("decision-step-times")).toContainText("раунд 2 пропущен");

    // History: the saved decision keeps the flag (the history card shows the phrase from it).
    type ApiCase = { id: string; briefVersions: Array<{ sourceText: string }>; runs: Array<{ id: string }> };
    let found: ApiCase | undefined;
    await expect
      .poll(
        async () => {
          const payload = (await (await request.get("/api/cases")).json()) as { cases: ApiCase[] };
          found = payload.cases.find(
            (item) => item.briefVersions.some((brief) => brief.sourceText === challenge) && item.runs.length > 0,
          );
          return Boolean(found);
        },
        { timeout: 30_000 },
      )
      .toBe(true);
    const saved = await (await request.get(`/api/cases/${found!.id}/runs/${found!.runs[0].id}`)).json();
    expect(saved.decisionCard.roundTwoSkipped).toBe(true);
    expect(saved.decisionCard.execution.roundsUsed).toBe(1);

    await page.goto("/history");
    const marker = challenge.slice(challenge.lastIndexOf("[") + 1, -1);
    await page.getByPlaceholder("Поиск по решениям, тегам и исходным данным…").fill(marker);
    const caseCard = page.locator("article").filter({ hasText: STUB_FINAL_SUMMARY });
    await expect(caseCard).toHaveCount(1, { timeout: 30_000 });
    await caseCard.getByRole("button", { name: "Открыть кейс" }).click();
    const historyNote = caseCard.getByTestId("history-decision").getByTestId("round-two-skipped-note");
    await seen(page, historyNote, "History: skip phrase", 30_000);
    await expect(historyNote).toHaveText(NOTE);
    await historyNote.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(SHOTS, `03-history-skipped-${width}.png`) });
  });
}

test("agreement 95 % but someone is against (critical disagreement): Round 2 runs, no phrase", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize(viewportFor(1440));
  await compareAnswer(request, 0.95, "critical");

  await prepareBrief(page, uniqueChallenge("speed-skip-against"));
  await decideButton(page).click();
  await expect(page.getByText("Итоговое решение готово")).toBeVisible({ timeout: 90_000 });

  const log = await stubRequests(request);
  expect(countSteps(log, "round2")).toBe(5);
  await expect(page.getByTestId("round-two-skipped-note")).toHaveCount(0);
  await expect(page.getByText("2 раунда", { exact: true })).toBeVisible();
  await shot(page, "02-decision-against-1440", SHOTS);
});
