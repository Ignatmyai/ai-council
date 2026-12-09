// pages-demo: records the demo example from the normal app on the local OpenRouter stub.
// Run: `npm run demo:record` (playwright.demo-record.config.ts). Walks question -> brief -> council ->
// decision with the demo question, keeps every /api/* answer the browser got, translates the stub
// texts to Russian (stub-ru.ts) and writes lib/demo/recorded-example.json. The demo build replays it
// (components/demo/demo-api.ts). Nothing of the owner: invented question, stub answers, no keys.
import fs from "node:fs";
import path from "node:path";

import { expect, test, type Response } from "@playwright/test";

import { DEMO_QUESTION } from "../../lib/demo/mode";
import { translateDeep } from "./stub-ru";

const STUB = `http://127.0.0.1:${process.env.E2E_STUB_PORT || 4100}`;
const OUT_FILE = path.resolve(__dirname, "..", "..", "lib", "demo", "recorded-example.json");

// Answered by the demo itself (components/demo/demo-api.ts) or not shown in the demo (balance).
const SKIP = new Set(["/api/config", "/api/billing/balance"]);

type Exchange = { method: string; path: string; status: number; body: unknown };

test("record the demo example on the stub", async ({ page, request }) => {
  expect((await request.post(`${STUB}/__stub/reset`)).ok()).toBeTruthy();

  const pending: Array<Promise<Exchange | null>> = [];
  page.on("response", (response: Response) => {
    const url = new URL(response.url());
    if (!url.pathname.startsWith("/api/") || SKIP.has(url.pathname)) return;
    const method = response.request().method();
    pending.push(
      response
        .json()
        .then((body) => ({ method, path: url.pathname, status: response.status(), body }))
        .catch(() => null),
    );
  });

  await page.goto("/");
  await page.locator("#council-challenge").fill(DEMO_QUESTION);
  await page.getByRole("button", { name: "Подготовить бриф →" }).click();
  await expect(page.getByText("Бриф подготовлен")).toBeVisible({ timeout: 60_000 });

  const saved = page.waitForResponse(
    (response) => response.request().method() === "POST" && /\/api\/cases\/[^/]+\/runs$/.test(new URL(response.url()).pathname),
    { timeout: 120_000 },
  );
  await page.getByRole("button", { name: "Получить решение →" }).click();
  await expect(page.getByText("Итоговое решение готово")).toBeVisible({ timeout: 120_000 });
  expect((await saved).ok()).toBeTruthy();

  const exchanges = (await Promise.all(pending)).filter((item): item is Exchange => item !== null);
  for (const item of exchanges) {
    expect(item.status, `${item.method} ${item.path}`).toBeLessThan(400);
  }

  const example = translateDeep(
    {
      version: 1,
      note: "Recorded by tests/demo/record-demo.spec.ts from the local OpenRouter stub; stub texts translated by tests/demo/stub-ru.ts. Not a real model run.",
      question: DEMO_QUESTION,
      exchanges,
    },
    DEMO_QUESTION,
  );
  const text = JSON.stringify(example, null, 2) + "\n";

  // Nothing of the stub, the machine or a key may reach the public demo.
  expect(text, "untranslated stub text").not.toContain("[STUB]");
  expect(text).not.toMatch(/127\.0\.0\.1|localhost|sk-or-|stub-key|OWNERSENTINEL/i);

  fs.writeFileSync(OUT_FILE, text, "utf8");
  console.log(`demo example: ${exchanges.length} answers -> ${OUT_FILE}`);
});
