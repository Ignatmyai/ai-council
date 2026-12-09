// speed-skip in byok mode (project "byok"): with the visitor's key and comparator agreement
// 90 % (no "critical" disagreement) Round 2 is skipped — no Round 2 request at the stub, every
// request carries the visitor's key — and the decision says "Эксперты согласились, спор не понадобился."
import path from "node:path";

import { expect, test } from "@playwright/test";

import {
  STUB,
  STUB_FINAL_SUMMARY,
  countSteps,
  decideButton,
  stubRequests,
  stubReset,
  uniqueChallenge,
  viewportFor,
} from "./helpers";

const SHOTS = path.resolve(__dirname, "..", "..", "..", "..", ".e2e-run", "screenshots", "speed-skip");
const KEY = `sk-or-v1-SPEEDSKIP${Date.now()}-visitor`;

test.beforeEach(async ({ request }) => {
  await stubReset(request);
});

test.afterEach(async ({ request }) => {
  await stubReset(request);
});

test("byok: agreement 90 %, nobody against -> Round 2 skipped, no request, phrase in the decision", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize(viewportFor(1440));
  const config = await request.post(`${STUB}/__stub/config`, {
    data: { compareAgreement: 0.9, compareCriticality: "important" },
  });
  expect(config.ok()).toBeTruthy();

  await page.goto("/");
  await expect(page.getByTestId("byok-key-screen")).toBeVisible({ timeout: 30_000 });
  await page.locator("#byok-key").fill(KEY);
  await page.getByRole("button", { name: "Проверить ключ и продолжить →" }).click();
  await expect(page.locator("#council-challenge")).toBeVisible({ timeout: 30_000 });

  await page.locator("#council-challenge").fill(uniqueChallenge("speed-skip-byok"));
  await page.getByRole("button", { name: "Подготовить бриф →" }).click();
  await expect(page.getByText("Бриф подготовлен")).toBeVisible({ timeout: 60_000 });
  await decideButton(page).click();

  await expect(page.getByText("Итоговое решение готово")).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText(STUB_FINAL_SUMMARY).first()).toBeVisible();
  await expect(page.getByTestId("round-two-skipped-note").first()).toHaveText(
    "Эксперты согласились, спор не понадобился.",
  );
  await expect(page.getByText("1 раунд", { exact: true })).toBeVisible();

  const log = await stubRequests(request);
  expect(countSteps(log, "round2")).toBe(0);
  expect(countSteps(log, "round1")).toBe(5);
  expect(countSteps(log, "final")).toBe(1);

  const access = (await (await request.get(`${STUB}/__stub/access`)).json()) as {
    requests: Array<{ auth: string }>;
  };
  expect([...new Set(access.requests.map((entry) => entry.auth))]).toEqual([`Bearer ${KEY}`]);

  await page.screenshot({ path: path.join(SHOTS, "04-byok-decision-skipped-1440.png"), fullPage: true });
});
