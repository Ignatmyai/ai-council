// Fast models where depth is not needed (speed-fast-models).
//
// This spec starts its OWN Next server (same build, same stub) with
//   COUNCIL_BRIEF_MODEL=google/gemini-2.5-flash  -> the brief is ONE model call instead of five;
//   COUNCIL_CHAIR_MODEL=openai/gpt-4.1-mini      -> one chair call with that model.
// The main webServer from playwright.config.ts keeps the defaults (no variables), so every other spec
// still sees five brief calls. Port: E2E_FAST_APP_PORT (default E2E_APP_PORT + 4; +1 budget, +2 byok,
// +3 abuse guard).
//
// 1) 5 different questions through /api/briefs/prepare on both servers (stub briefQuestions on):
//    number of brief calls, status, clarifying questions, brief keys -> table in
//    .e2e-run/screenshots/speed-fast-models/compare-5-questions.json;
// 2) the user path on the fast server at 1440 and 390 px: question -> brief with questions -> answers ->
//    decision; the stub saw 1 brief call (that model) and 1 chair call (that model).
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { expect, test, type APIRequestContext } from "@playwright/test";

import { STUB, STUB_FINAL_SUMMARY, WIDTHS, seen, shot, stubRequests, stubReset, viewportFor } from "./helpers";

const SHOTS = path.resolve(__dirname, "..", "..", "..", "..", ".e2e-run", "screenshots", "speed-fast-models");

const APP_PORT = Number(process.env.E2E_APP_PORT || 3100);
const MAIN_URL = `http://127.0.0.1:${APP_PORT}`;
const FAST_PORT = Number(process.env.E2E_FAST_APP_PORT || APP_PORT + 4);
const FAST_URL = `http://127.0.0.1:${FAST_PORT}`;

const BRIEF_MODEL = "google/gemini-2.5-flash";
const CHAIR_MODEL = "openai/gpt-4.1-mini";

// tests/stub-openrouter/server.mjs, STUB_BRIEF_QUESTIONS.
const STUB_QUESTIONS = [
  "[STUB] What budget is available for this change?",
  "[STUB] Who will own the result after the decision?",
  "[STUB] What is the latest acceptable date for the first step?",
];

const QUESTIONS = [
  "Should our 12-person agency move hosting to a cheaper provider this quarter?",
  "Стоит ли нашей команде из 8 человек переписать мобильное приложение с React Native на нативный Swift/Kotlin?",
  "We have $40k left this year: hire one senior engineer or two juniors?",
  "Открывать ли вторую кофейню в соседнем районе, если первая окупилась за 14 месяцев?",
  "Should we sunset our free plan? 70% of users are free, 3% convert per year, support load is growing.",
];

const webDir = path.resolve(__dirname, "..", "..");
const runDir = path.join(webDir, ".e2e-run", "speed-fast-models");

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

function marker(label: string) {
  return `[speed-fast-models ${label} ${Date.now()}-${Math.floor(Math.random() * 1e6)}]`;
}

async function questionsOn(request: APIRequestContext) {
  await stubReset(request);
  const config = await request.post(`${STUB}/__stub/config`, { data: { briefQuestions: true } });
  expect(config.ok(), await config.text()).toBeTruthy();
}

test.describe("fast brief and chair models", () => {
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async () => {
    test.setTimeout(90_000);
    fs.rmSync(path.join(runDir, ".data"), { recursive: true, force: true });
    fs.mkdirSync(runDir, { recursive: true });
    const stubApi = `${STUB}/api/v1`;
    server = spawn(
      process.execPath,
      [path.join(webDir, "node_modules", "next", "dist", "bin", "next"), "start", webDir, "-p", String(FAST_PORT), "-H", "127.0.0.1"],
      {
        cwd: runDir,
        env: {
          ...process.env,
          OPENROUTER_API_KEY: "stub-key",
          OPENROUTER_BASE_URL: stubApi,
          STUB_OPENROUTER_REDIRECT: stubApi,
          NODE_OPTIONS: `--import=${pathToFileURL(path.join(webDir, "tests", "stub-openrouter", "redirect-openrouter.mjs")).href}`,
          COUNCIL_BRIEF_MODEL: BRIEF_MODEL,
          COUNCIL_CHAIR_MODEL: CHAIR_MODEL,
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
            return (await fetch(`${FAST_URL}/`)).status;
          } catch {
            return 0;
          }
        },
        { timeout: 60_000, message: `speed-fast-models Next server on ${FAST_URL} did not start:\n${serverLog}` },
      )
      .toBe(200);
  });

  test.afterAll(async ({ request }) => {
    stopServer();
    await request.post(`${STUB}/__stub/reset`);
  });

  test("5 different questions: five brief calls (default) vs one call (COUNCIL_BRIEF_MODEL), same brief", async ({ request }) => {
    test.setTimeout(120_000);
    const rows: Record<string, unknown>[] = [];

    for (const [index, question] of QUESTIONS.entries()) {
      const text = `${question} ${marker(`q${index + 1}`)}`;
      const results: Record<string, { calls: number; models: string[]; body: Record<string, unknown> }> = {};

      for (const [mode, base] of [["default", MAIN_URL], ["COUNCIL_BRIEF_MODEL", FAST_URL]] as const) {
        await questionsOn(request);
        const response = await request.post(`${base}/api/briefs/prepare`, { data: { sourceText: text } });
        expect(response.ok(), await response.text()).toBeTruthy();
        const body = (await response.json()) as Record<string, unknown>;
        const log = (await stubRequests(request)).filter((entry) => entry.step === "brief");
        results[mode] = { calls: log.length, models: log.map((entry) => entry.model), body };
      }

      const five = results.default;
      const one = results.COUNCIL_BRIEF_MODEL;
      expect(five.calls).toBe(5);
      expect(one.calls).toBe(1);
      expect(one.models).toEqual([BRIEF_MODEL]);

      for (const { body } of [five, one]) {
        expect(body.status).toBe("needs_clarification");
        expect((body.brief as { clarifyingQuestions: string[] }).clarifyingQuestions).toEqual(STUB_QUESTIONS);
      }
      const briefFive = five.body.brief as Record<string, unknown>;
      const briefOne = one.body.brief as Record<string, unknown>;
      expect(Object.keys(briefOne).sort()).toEqual(Object.keys(briefFive).sort());
      expect(Object.keys(one.body).sort()).toEqual(Object.keys(five.body).sort());
      expect(briefOne.decision).toBe(briefFive.decision);

      rows.push({
        question,
        default: {
          briefCalls: five.calls,
          status: five.body.status,
          clarifyingQuestions: (briefFive.clarifyingQuestions as string[]).length,
          briefKeys: Object.keys(briefFive).length,
          preparedBy: (five.body.preparedBy as unknown[]).length,
        },
        COUNCIL_BRIEF_MODEL: {
          briefCalls: one.calls,
          model: one.models[0],
          status: one.body.status,
          clarifyingQuestions: (briefOne.clarifyingQuestions as string[]).length,
          briefKeys: Object.keys(briefOne).length,
          preparedBy: (one.body.preparedBy as unknown[]).length,
        },
        sameKeys: true,
        sameDecision: briefOne.decision === briefFive.decision,
      });
    }

    fs.mkdirSync(SHOTS, { recursive: true });
    fs.writeFileSync(path.join(SHOTS, "compare-5-questions.json"), JSON.stringify(rows, null, 2) + "\n", "utf8");
  });

  for (const width of WIDTHS) {
    test(`user path with COUNCIL_BRIEF_MODEL + COUNCIL_CHAIR_MODEL at ${width}px: 1 brief call, questions, 1 chair call`, async ({ page, request }) => {
      test.setTimeout(150_000);
      await page.setViewportSize(viewportFor(width));
      await questionsOn(request);
      const challenge =
        "Should our 12-person team move the billing service from a monolith to microservices this quarter? " +
        `Budget is limited, two backend engineers. ${marker(String(width))}`;

      await page.goto(`${FAST_URL}/`);
      await page.locator("#council-challenge").fill(challenge);
      await page.getByRole("button", { name: "Подготовить бриф →" }).click();
      await seen(page, page.getByText("Бриф подготовлен"), "Бриф подготовлен", 60_000);
      await seen(page, page.getByRole("heading", { name: "Уточните важные детали" }), "heading Уточните важные детали");
      for (const question of STUB_QUESTIONS) {
        await seen(page, page.getByText(question, { exact: true }), `question ${question}`);
      }
      const answers = page.getByPlaceholder("Ваш ответ");
      await expect(answers).toHaveCount(STUB_QUESTIONS.length);
      await page.getByRole("heading", { name: "Уточните важные детали" }).scrollIntoViewIfNeeded();
      await shot(page, `01-brief-questions-${width}`, SHOTS);

      const briefLog = (await stubRequests(request)).filter((entry) => entry.step === "brief");
      expect(briefLog.map((entry) => entry.model)).toEqual([BRIEF_MODEL]);

      await answers.nth(0).fill("About $20k this quarter.");
      await answers.nth(1).fill("The billing team lead.");
      await answers.nth(2).fill("End of next month.");
      const decide = page.getByRole("button", { name: "Получить решение →" });
      await expect(decide).toBeEnabled();
      await decide.click();
      await seen(page, page.getByText("Итоговое решение готово"), "Итоговое решение готово", 90_000);
      await seen(page, page.getByText(STUB_FINAL_SUMMARY).first(), "decision summary");
      await page.getByText(STUB_FINAL_SUMMARY).first().scrollIntoViewIfNeeded();
      await shot(page, `02-decision-${width}`, SHOTS);

      const log = await stubRequests(request);
      const count = (step: string) => log.filter((entry) => entry.step === step).length;
      // Brief 1 (was 5), Round 1 and Round 2 unchanged, chair 1 with the set model.
      expect([count("brief"), count("round1"), count("compare"), count("round2"), count("final")]).toEqual([1, 5, 1, 5, 1]);
      expect(log.filter((entry) => entry.step === "final").map((entry) => entry.model)).toEqual([CHAIR_MODEL]);
    });
  }
});
