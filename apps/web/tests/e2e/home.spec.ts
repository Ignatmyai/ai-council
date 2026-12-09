import path from "node:path";

import { expect, test } from "@playwright/test";

const STUB = `http://127.0.0.1:${process.env.E2E_STUB_PORT || 4100}`;
const shotsDir = path.resolve(__dirname, "..", "..", "..", "..", ".e2e-run", "screenshots", "foundation");

test.beforeEach(async ({ request }) => {
  await request.post(`${STUB}/__stub/reset`);
});

for (const width of [1440, 390]) {
  test(`home page shows the main input at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.goto("/");

    const input = page.locator("#council-challenge");
    await expect(input).toBeVisible();
    await expect(input).toBeEditable();
    await expect(page.getByRole("button", { name: "Подготовить бриф →" })).toBeVisible();

    await page.screenshot({ path: path.join(shotsDir, `home-${width}.png`), fullPage: true });
  });
}

test("full path on the stub: brief -> round 1 -> compare -> round 2 -> final decision", async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");

  // Unique text: identical challenges are de-duplicated and served from the .data caches.
  await page.locator("#council-challenge").fill(
    `Should our small team move from a monolith to microservices this quarter? e2e ${Date.now()}`,
  );
  await page.getByRole("button", { name: "Подготовить бриф →" }).click();

  const decide = page.getByRole("button", { name: "Получить решение →" });
  await expect(decide).toBeEnabled({ timeout: 60_000 });
  await decide.click();

  await expect(page.getByText("[STUB] Run a one-week pilot with fixed success metrics, then decide.").first()).toBeVisible({
    timeout: 90_000,
  });
  await page.screenshot({ path: path.join(shotsDir, "full-path-final-1440.png"), fullPage: true });

  const log = await (await request.get(`${STUB}/__stub/requests`)).json();
  const steps = (log.requests as Array<{ step: string }>).map((entry) => entry.step);
  expect(steps.filter((step) => step === "brief")).toHaveLength(5);
  expect(steps.filter((step) => step === "round1")).toHaveLength(5);
  expect(steps.filter((step) => step === "compare")).toHaveLength(1);
  expect(steps.filter((step) => step === "round2")).toHaveLength(5);
  expect(steps.filter((step) => step === "final")).toHaveLength(1);
});
