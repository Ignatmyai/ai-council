// Abuse guard on screen (abuse-guard): too frequent starts -> 429 with a plain-Russian message,
// too long question, too large request, a second council from the same address at the same time.
//
// Like customer-budget.spec.ts, this spec starts its OWN Next server (same build, same stub) with small
// limits; the main webServer from playwright.config.ts keeps the defaults (lib/abuse/config.ts), which
// the whole e2e run from 127.0.0.1 stays inside. Nothing in the config changes.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { expect, test, type Page } from "@playwright/test";

import { STUB, WIDTHS, decideButton, prepareBrief, seen, shot, stubConfig, stubReset, uniqueChallenge, viewportFor } from "./helpers";

const SHOTS = path.resolve(__dirname, "..", "..", "..", "..", ".e2e-run", "screenshots", "abuse-guard");

const APP_PORT = Number(process.env.E2E_APP_PORT || 3100);
// APP_PORT + 1: budget spec, APP_PORT + 2: byok server (playwright.config.ts), so + 3.
const GUARD_PORT = Number(process.env.E2E_ABUSE_APP_PORT || APP_PORT + 3);
const GUARD_URL = `http://127.0.0.1:${GUARD_PORT}`;

// Small limits for this server only.
const EXPENSIVE_LIMIT = 4;
const WINDOW_SEC = 15;
const MAX_QUESTION_CHARS = 400;
const MAX_BODY_BYTES = 16_384;
const ROUND1_DELAY_MS = 10_000;

const webDir = path.resolve(__dirname, "..", "..");
const runDir = path.join(webDir, ".e2e-run", "abuse-guard");

let server: ChildProcess | undefined;
let serverLog = "";
// Expensive calls of one test must not spill into the next: wait for the window (and a slow Round 1) to pass.
let quietAt = 0;

function stopServer() {
  if (!server?.pid) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(server.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    server.kill("SIGTERM");
  }
  server = undefined;
}

async function settle(page: Page) {
  const wait = quietAt - Date.now();
  if (wait > 0) await page.waitForTimeout(wait);
}

function markBusy(extraMs = 0) {
  quietAt = Math.max(quietAt, Date.now() + WINDOW_SEC * 1000 + 500 + extraMs);
}

function questionOf(length: number, label: string) {
  const base = uniqueChallenge(label);
  return (base + " Подробности: " + "у нас монолит, команда из двух бэкендеров, сроки жёсткие. ".repeat(Math.ceil(length / 50))).slice(0, length);
}

async function askBrief(page: Page, question: string) {
  await page.goto("/");
  await page.locator("#council-challenge").fill(question);
  await page.getByRole("button", { name: "Подготовить бриф →" }).click();
}

test.describe("abuse guard", () => {
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async () => {
    test.setTimeout(90_000);
    fs.rmSync(path.join(runDir, ".data"), { recursive: true, force: true });
    fs.mkdirSync(runDir, { recursive: true });
    const stubApi = `${STUB}/api/v1`;
    server = spawn(
      process.execPath,
      [path.join(webDir, "node_modules", "next", "dist", "bin", "next"), "start", webDir, "-p", String(GUARD_PORT), "-H", "127.0.0.1"],
      {
        cwd: runDir,
        env: {
          ...process.env,
          OPENROUTER_API_KEY: "stub-key",
          OPENROUTER_BASE_URL: stubApi,
          STUB_OPENROUTER_REDIRECT: stubApi,
          NODE_OPTIONS: `--import=${pathToFileURL(path.join(webDir, "tests", "stub-openrouter", "redirect-openrouter.mjs")).href}`,
          TRUST_PROXY: "0",
          ABUSE_EXPENSIVE_LIMIT: String(EXPENSIVE_LIMIT),
          ABUSE_EXPENSIVE_WINDOW_SEC: String(WINDOW_SEC),
          ABUSE_MAX_CONCURRENT: "1",
          ABUSE_MAX_QUESTION_CHARS: String(MAX_QUESTION_CHARS),
          ABUSE_MAX_BODY_BYTES: String(MAX_BODY_BYTES),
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
            return (await fetch(`${GUARD_URL}/`)).status;
          } catch {
            return 0;
          }
        },
        { timeout: 60_000, message: `abuse-guard Next server on ${GUARD_URL} did not start:\n${serverLog}` },
      )
      .toBe(200);
  });

  test.afterAll(() => {
    stopServer();
  });

  test.use({ baseURL: GUARD_URL });

  for (const width of WIDTHS) {
    test(`too frequent brief requests at ${width}px: 429 + Retry-After, plain message, forged X-Forwarded-For does not help`, async ({ page, request }) => {
      test.setTimeout(90_000);
      await page.setViewportSize(viewportFor(width));
      await settle(page);
      await stubReset(request);

      // Use up the limit of expensive calls (an empty body is refused by the route, but counted by the proxy).
      for (let i = 0; i < EXPENSIVE_LIMIT; i += 1) {
        expect((await request.post("/api/briefs/prepare", { data: {} })).status()).toBe(400);
      }
      markBusy();

      const forged = await request.post("/api/briefs/prepare", {
        data: {},
        headers: { "x-forwarded-for": "198.51.100.77", "x-real-ip": "198.51.100.78" },
      });
      expect(forged.status()).toBe(429);
      expect(Number(forged.headers()["retry-after"])).toBeGreaterThan(0);
      expect(await forged.json()).toMatchObject({ errorCode: "rate_limited", limitScope: "expensive" });

      await askBrief(page, uniqueChallenge(`rate-${width}`));
      await seen(page, page.getByText(/^Слишком частые запуски с вашего адреса\. Подождите \d+ с и повторите\.$/), "rate limit message");
      await expect(page.getByText("Бриф подготовлен")).toHaveCount(0);
      await shot(page, `01-rate-limited-${width}`, SHOTS);

      const log = (await (await request.get(`${STUB}/__stub/requests`)).json()).requests as unknown[];
      expect(log, "no model was called").toHaveLength(0);
    });
  }

  for (const width of WIDTHS) {
    test(`too long question at ${width}px: plain message, no model called`, async ({ page, request }) => {
      test.setTimeout(90_000);
      await page.setViewportSize(viewportFor(width));
      await settle(page);
      await stubReset(request);

      await askBrief(page, questionOf(MAX_QUESTION_CHARS + 120, `long-${width}`));
      markBusy();
      await seen(
        page,
        page.getByText(`Вопрос слишком длинный: ${MAX_QUESTION_CHARS + 120} символов, можно до ${MAX_QUESTION_CHARS}. Сократите текст и повторите.`),
        "question too long message",
      );
      await shot(page, `02-question-too-long-${width}`, SHOTS);
      const log = (await (await request.get(`${STUB}/__stub/requests`)).json()).requests as unknown[];
      expect(log).toHaveLength(0);
    });
  }

  for (const width of WIDTHS) {
    test(`too large request at ${width}px: refused by size before any work`, async ({ page, request }) => {
      test.setTimeout(90_000);
      await page.setViewportSize(viewportFor(width));
      await settle(page);
      await stubReset(request);

      await askBrief(page, questionOf(MAX_BODY_BYTES + 2000, `big-${width}`));
      await seen(page, page.getByText("Запрос слишком большой (больше 16 КБ). Сократите текст и повторите."), "request too large message");
      await shot(page, `03-request-too-large-${width}`, SHOTS);
      const log = (await (await request.get(`${STUB}/__stub/requests`)).json()).requests as unknown[];
      expect(log).toHaveLength(0);
    });
  }

  for (const width of WIDTHS) {
    test(`second council from the same address while one runs at ${width}px: refused with a plain message`, async ({ page, request, context }) => {
      test.setTimeout(120_000);
      await page.setViewportSize(viewportFor(width));
      await settle(page);
      await stubReset(request);

      // Tab 1: brief, then a council with a slow Round 1 (holds the only slot of this address).
      await prepareBrief(page, uniqueChallenge(`busy-${width}`));
      await stubConfig(request, { byStep: { round1: `slow:${ROUND1_DELAY_MS}` } });
      const councilStarted = page.waitForRequest((req) => req.url().endsWith("/api/council") && req.method() === "POST");
      await decideButton(page).click();
      await councilStarted;
      markBusy(ROUND1_DELAY_MS);

      // Tab 2, same browser = same address: a new brief is refused while the council runs.
      const second = await context.newPage();
      await second.setViewportSize(viewportFor(width));
      await askBrief(second, uniqueChallenge(`busy-second-${width}`));
      await seen(
        second,
        second.getByText(
          "С вашего адреса уже идёт предельное число решений одновременно (1). Дождитесь, пока одно из них закончится, и повторите.",
        ),
        "concurrency message",
      );
      await expect(second.getByText("Бриф подготовлен")).toHaveCount(0);
      await shot(second, `04-second-council-refused-${width}`, SHOTS);

      const log = (await (await request.get(`${STUB}/__stub/requests`)).json()).requests as Array<{ step: string }>;
      expect(log.filter((entry) => entry.step === "brief"), "only tab 1 prepared a brief").toHaveLength(5);
      await second.close();
      await page.close();
    });
  }
});
