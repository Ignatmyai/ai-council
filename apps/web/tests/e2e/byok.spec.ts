// byok: "свой ключ OpenRouter" — the server in COUNCIL_MODE=byok (project "byok" in
// playwright.config.ts: own port, data in .e2e-run/byok/.data, log in .e2e-run/byok/server.log,
// OPENROUTER_API_KEY = an owner sentinel that must never reach OpenRouter).
//
// Checked:
//   - without a visitor key: key screen, history from the browser, direct API calls -> 401/404,
//     and NOT ONE request reaches the stub (access log of the stub is empty);
//   - key errors: 401 (bad key), 402 / limit_remaining 0 (no money), service down;
//   - the whole path with a valid key: question -> brief -> council -> decision -> history in the
//     browser -> "Скачать мои решения" -> "Очистить" -> "Сменить ключ";
//   - every stub request carries exactly the visitor's key, the owner's key never;
//   - two visitors with the same question do not share caches;
//   - the new screens speak Russian (same rules as ru-scanner.spec.ts + the OpenRouter words);
//   - LAST: the visitor's key appears neither in the server log nor in any data file.
// Screenshots: .e2e-run/screenshots/byok/<name>-<width>.png.
import fs from "node:fs";
import path from "node:path";

import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

import {
  STUB,
  STUB_FINAL_SUMMARY,
  WIDTHS,
  decideButton,
  expectNoHorizontalScroll,
  stubRequests,
  stubReset,
  uniqueChallenge,
  viewportFor,
} from "./helpers";

const DIR = path.resolve(__dirname, "..", "..", "..", "..", ".e2e-run", "screenshots", "byok");
const BYOK_RUN_DIR = path.resolve(__dirname, "..", "..", ".e2e-run", "byok");
const BYOK_DATA_DIR = path.join(BYOK_RUN_DIR, ".data");
const BYOK_LOG = path.join(BYOK_RUN_DIR, "server.log");

// Unique per run: every visitor key of this file contains it; the final test searches for it.
const MARKER = `TESTMARKER${Date.now()}`;
const OWNER_SENTINEL = "OWNERSENTINEL";
const keyFor = (label: string) => `sk-or-v1-${MARKER}-${label}`;

// components/byok/KeyScreen.tsx
const TEXT = {
  invalid: "Ключ не подошёл: OpenRouter его не принял.",
  noCredits: "На ключе нет денег или исчерпан его лимит.",
  unavailable: "Не удалось проверить ключ: OpenRouter сейчас недоступен.",
  empty: "Вставьте ключ — он начинается с «sk-or-».",
};

type AccessEntry = { at: string; method: string; path: string; auth: string };

async function stubAccess(request: APIRequestContext): Promise<AccessEntry[]> {
  const response = await request.get(`${STUB}/__stub/access`);
  return ((await response.json()) as { requests: AccessEntry[] }).requests;
}

// ---------- Russian-text check of the new screens (rules of ru-scanner.spec.ts) ----------
// A compact copy instead of an import: importing a spec file would register its tests twice.
const FORBIDDEN = [
  "Dashboard", "Welcome back", "Remaining balance", "Usage", "used", "Council", "Brief", "Balance",
  "Confidence", "Provider", "Tokens", "Round", "Decision", "History", "Download", "Clear", "Logout",
  "Settings", "API key", "Submit", "Save", "Remember",
];
// Allowed Latin words: OpenRouter's own names the visitor must find on openrouter.ai
// (site name, "Keys", "Create key"), the key prefix "sk-or-v1-" and ".md".
const LATIN_ALLOWED = new Set(["openrouter", "ai", "keys", "create", "key", "sk", "or", "v1", "md"]);

function ruViolations(lines: string[]): string[] {
  const found = new Set<string>();
  for (const line of lines) {
    for (const word of FORBIDDEN) {
      if (new RegExp(`(?<![\\p{L}\\p{N}_])${word}(?![\\p{L}\\p{N}_])`, "iu").test(line)) {
        found.add(`служебное слово «${word}» в: ${line}`);
      }
    }
    for (const match of line.match(/[A-Za-z][A-Za-z0-9]+/g) ?? []) {
      if (!LATIN_ALLOWED.has(match.toLowerCase())) found.add(`латиница «${match}» в: ${line}`);
    }
  }
  return [...found];
}

async function visibleLines(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    function excluded(start: Element | null): boolean {
      for (let el: Element | null = start; el; el = el.parentElement) {
        if (el.hasAttribute("data-model-content") || el.hasAttribute("data-user-content") || el.hasAttribute("data-brand")) {
          return true;
        }
        if (["SCRIPT", "STYLE", "NOSCRIPT", "TEXTAREA", "TEMPLATE"].includes(el.tagName)) return true;
      }
      return false;
    }
    function visible(el: Element): boolean {
      return el.getClientRects().length > 0 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    }
    const byParent = new Map<Element, string>();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue ?? "";
      const parent = node.parentElement;
      if (!text.trim() || !parent || excluded(parent) || !visible(parent)) continue;
      byParent.set(parent, (byParent.get(parent) ?? "") + text);
    }
    const lines = [...byParent.values()].map((text) => text.replace(/\s+/g, " ").trim());
    document.querySelectorAll("input[placeholder]").forEach((field) => {
      const placeholder = field.getAttribute("placeholder") ?? "";
      if (placeholder.trim() && visible(field)) lines.push(placeholder.trim());
    });
    return lines.filter(Boolean);
  });
}

// Screenshot of the current screen + Russian-text check (soft) + no horizontal scroll on the phone.
async function screen(page: Page, name: string) {
  const width = page.viewportSize()?.width ?? 1440;
  if (width < 760) await expectNoHorizontalScroll(page, `${name}-${width}`);
  fs.mkdirSync(DIR, { recursive: true });
  await page.screenshot({ path: path.join(DIR, `${name}-${width}.png`), fullPage: true });
  const lines = await visibleLines(page);
  expect(lines.length, `${name}: visible lines`).toBeGreaterThan(3);
  expect.soft(ruViolations(lines), `${name}-${width}: English / service words on screen`).toEqual([]);
}

// Russian question (the screens with it are scanned for Latin words; the question itself is user text).
function ruChallenge(label: string) {
  return (
    "Стоит ли нашей команде из 12 человек переводить сервис оплаты на микросервисы в этом квартале? " +
    `Бюджет ограничен. [свой ключ ${label} ${Date.now()}-${Math.floor(Math.random() * 1e6)}]`
  );
}

async function openKeyScreen(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("byok-key-screen")).toBeVisible({ timeout: 30_000 });
}

async function submitKey(page: Page, key: string, remember = false) {
  await page.locator("#byok-key").fill(key);
  if (remember) await page.getByLabel("Запомнить на этом устройстве").check();
  await page.getByRole("button", { name: "Проверить ключ и продолжить →" }).click();
}

async function storedKeys(page: Page) {
  return page.evaluate(() => ({
    session: window.sessionStorage.getItem("my-ai-council.openrouter-key"),
    local: window.localStorage.getItem("my-ai-council.openrouter-key"),
  }));
}

async function openMenuIfPhone(page: Page) {
  if ((page.viewportSize()?.width ?? 1440) < 760) {
    await page.getByRole("button", { name: "Меню", exact: true }).click();
    await expect(page.locator("#app-menu")).toBeVisible();
  }
}

function filesUnder(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? filesUnder(full) : [full];
  });
}

// The owner's key never reaches the stub — checked after every test of this file.
test.afterEach(async ({ request }) => {
  const access = await stubAccess(request);
  expect(access.filter((entry) => entry.auth.includes(OWNER_SENTINEL)), "owner key at the stub").toEqual([]);
  await stubReset(request);
});

test.beforeEach(async ({ request }) => {
  await stubReset(request);
});

for (const width of WIDTHS) {
  test(`byok: without a key — key screen, history, start attempt; no request to OpenRouter at ${width}px`, async ({ page, request }) => {
    await page.setViewportSize(viewportFor(width));

    await openKeyScreen(page);
    await expect(page.getByRole("heading", { name: "Вставьте свой ключ OpenRouter" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Открыть страницу ключей OpenRouter/ })).toHaveAttribute(
      "href",
      "https://openrouter.ai/keys",
    );
    await expect(page.locator("#byok-key")).toHaveAttribute("type", "password");
    // No owner balance, no question form.
    await expect(page.locator("header").first()).not.toContainText("Баланс");
    await expect(page.locator("header").first()).not.toContainText("Остаток");
    await expect(page.locator("#council-challenge")).toHaveCount(0);
    await screen(page, "01-key-screen");

    await page.locator("#byok-key").fill("sk-or-v1-показать");
    await page.getByRole("button", { name: "Показать" }).click();
    await expect(page.locator("#byok-key")).toHaveAttribute("type", "text");
    await page.getByRole("button", { name: "Скрыть" }).click();
    await expect(page.locator("#byok-key")).toHaveAttribute("type", "password");

    await page.goto("/history");
    await expect(page.getByTestId("byok-history-panel")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("history-empty")).toBeVisible();
    await screen(page, "02-history-empty");

    // Start attempts straight at the API (no key header): refused before any model call.
    const prepare = await request.post("/api/briefs/prepare", { data: { sourceText: uniqueChallenge("no-key") } });
    expect(prepare.status()).toBe(401);
    expect((await prepare.json()).errorCode).toBe("key_required");
    for (const [method, url] of [
      ["post", "/api/council"],
      ["post", "/api/council/compare"],
      ["post", "/api/council/round-two"],
      ["post", "/api/council/finalize"],
      ["post", "/api/cases/from-brief"],
      ["post", "/api/key/check"],
      ["get", "/api/billing/balance"],
      ["get", "/api/council/estimate"],
    ] as const) {
      const response = method === "post" ? await request.post(url, { data: {} }) : await request.get(url);
      expect(response.status(), `${method} ${url}`).toBe(401);
      expect((await response.json()).errorCode, url).toBe("key_required");
    }
    // Shared server history does not exist in byok (with or without a key).
    expect((await request.get("/api/cases")).status()).toBe(404);
    expect((await request.get("/api/cases", { headers: { "x-openrouter-key": keyFor("list") } })).status()).toBe(404);

    expect(await stubAccess(request), "requests that reached the stub").toEqual([]);
    expect(await stubRequests(request)).toEqual([]);
  });

  test(`byok: key errors — 401, 402, limit used up, service down at ${width}px`, async ({ page, request }) => {
    await page.setViewportSize(viewportFor(width));
    await openKeyScreen(page);
    const error = page.getByTestId("byok-key-error");

    await page.getByRole("button", { name: "Проверить ключ и продолжить →" }).click();
    await expect(error).toContainText(TEXT.empty);

    await submitKey(page, keyFor(`BADKEY-${width}`));
    await expect(error).toContainText(TEXT.invalid);
    await screen(page, "03-key-invalid");

    await submitKey(page, keyFor(`PAY402-${width}`));
    await expect(error).toContainText(TEXT.noCredits);
    await screen(page, "04-key-no-credits");

    await submitKey(page, keyFor(`NOCREDIT-${width}`));
    await expect(error).toContainText(TEXT.noCredits);

    await submitKey(page, keyFor(`KEYDOWN-${width}`));
    await expect(error).toContainText(TEXT.unavailable);
    await screen(page, "05-key-service-down");

    // Nothing was saved and the form is still there.
    expect(await storedKeys(page)).toEqual({ session: null, local: null });
    await expect(page.locator("#council-challenge")).toHaveCount(0);

    // Exactly one free GET /key per check, each with the key that was typed.
    const access = await stubAccess(request);
    expect(access.map((entry) => `${entry.method} ${entry.path.replace(/^.*\/key$/, "/key")}`)).toEqual(
      Array(4).fill("GET /key"),
    );
    expect(access.map((entry) => entry.auth)).toEqual(
      ["BADKEY", "PAY402", "NOCREDIT", "KEYDOWN"].map((label) => `Bearer ${keyFor(`${label}-${width}`)}`),
    );
    expect(await stubRequests(request), "no model call").toEqual([]);
  });

  test(`byok: whole path with the visitor's key, history in the browser, download, clear, change key at ${width}px`, async ({ page, request }) => {
    test.setTimeout(240_000);
    await page.setViewportSize(viewportFor(width));
    const key = keyFor(`good-${width}`);
    // 1440: default (this tab only); 390: "Запомнить на этом устройстве".
    const remember = width < 760;

    await openKeyScreen(page);
    await submitKey(page, key, remember);
    await expect(page.locator("#council-challenge")).toBeVisible({ timeout: 30_000 });
    expect(await storedKeys(page)).toEqual(remember ? { session: null, local: key } : { session: key, local: null });
    // Remaining limit of the VISITOR's key (stub GET /key: limit_remaining 98.75).
    await expect(page.locator("header").first()).toContainText("Остаток ключа: $98.75", { timeout: 15_000 });
    await screen(page, "06-home-with-key");

    const challenge = ruChallenge(`путь-${width}`);
    await page.locator("#council-challenge").fill(challenge);
    await page.getByRole("button", { name: "Подготовить бриф →" }).click();
    await expect(page.getByText("Бриф подготовлен")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("council-estimate")).toBeVisible();
    await screen(page, "07-brief-ready");

    await decideButton(page).click();
    await expect(page.getByText("Итоговое решение готово")).toBeVisible({ timeout: 120_000 });
    await expect(page.getByText(STUB_FINAL_SUMMARY).first()).toBeVisible();
    await screen(page, "08-decision");

    // Every request at the stub carries exactly the visitor's key; full engine path ran.
    const access = await stubAccess(request);
    expect(access.length).toBeGreaterThanOrEqual(18);
    expect([...new Set(access.map((entry) => entry.auth))]).toEqual([`Bearer ${key}`]);
    const steps = (await stubRequests(request)).map((entry) => entry.step);
    for (const [step, count] of [["brief", 5], ["round1", 5], ["compare", 1], ["round2", 5], ["final", 1]] as const) {
      expect(steps.filter((value) => value === step).length, step).toBe(count);
    }

    // History lives in the browser.
    await openMenuIfPhone(page);
    await page.getByRole("link", { name: /История/ }).first().click();
    await expect(page).toHaveURL(/\/history$/);
    await expect(page.getByTestId("byok-history-panel")).toBeVisible();
    await expect(page.getByRole("button", { name: "Открыть кейс" }).first()).toBeVisible({ timeout: 30_000 });
    const stored = await page.evaluate(() => window.localStorage.getItem("my-ai-council.history.v1"));
    expect(stored).toContain(challenge);
    await screen(page, "09-history-browser");

    await page.getByRole("button", { name: "Открыть кейс" }).first().click();
    await expect(page.getByTestId("history-decision")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("history-decision")).toContainText(STUB_FINAL_SUMMARY);
    await page.getByTestId("history-decision").scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(DIR, `10-history-decision-${width}.png`) });

    // "Скачать мои решения": one JSON file with the case and the full decision.
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Скачать мои решения" }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^moi-resheniya-\d{4}-\d{2}-\d{2}\.json$/);
    const file = path.join(test.info().outputDir, download.suggestedFilename());
    await download.saveAs(file);
    const exported = JSON.parse(fs.readFileSync(file, "utf8")) as {
      cases: Array<{ briefVersions: Array<{ sourceText: string }> }>;
      decisions: Record<string, { recommendation?: { summary?: string } }>;
    };
    expect(exported.cases.some((item) => item.briefVersions.some((brief) => brief.sourceText === challenge))).toBe(true);
    expect(JSON.stringify(exported.decisions)).toContain(STUB_FINAL_SUMMARY);
    expect(JSON.stringify(exported)).not.toContain(MARKER);

    // "Очистить" asks first.
    await page.getByRole("button", { name: "Очистить" }).click();
    await expect(page.getByText("Удалить все решения из этого браузера?")).toBeVisible();
    await screen(page, "11-history-clear-confirm");
    await page.getByRole("button", { name: "Да, удалить" }).click();
    await expect(page.getByTestId("history-empty")).toBeVisible();
    expect(await page.evaluate(() => window.localStorage.getItem("my-ai-council.history.v1"))).toBeNull();
    await page.reload();
    await expect(page.getByTestId("history-empty")).toBeVisible({ timeout: 30_000 });

    // "Сменить ключ": the key is erased from the browser, the key screen is back.
    await openMenuIfPhone(page);
    if (width < 760) await screen(page, "12-menu-change-key");
    await page.getByRole("button", { name: "Сменить ключ" }).click();
    await expect(page.getByTestId("byok-key-screen")).toBeVisible({ timeout: 30_000 });
    expect(await storedKeys(page)).toEqual({ session: null, local: null });
    await page.reload();
    await expect(page.getByTestId("byok-key-screen")).toBeVisible({ timeout: 30_000 });
  });
}

// Error paths write to the server log (console.error of failed roles / chair) — the final scan
// then has real error lines to look through, not only the start banner.
test("byok: error paths with the visitor's key (expert failed, chair failed, key refused by the models)", async ({ page, request }) => {
  test.setTimeout(240_000);
  await page.setViewportSize(viewportFor(1440));
  const key = keyFor("errors");
  await openKeyScreen(page);
  await submitKey(page, key);
  await expect(page.locator("#council-challenge")).toBeVisible({ timeout: 30_000 });

  // Expert failed: the security expert and its fallback answer HTTP 500.
  await page.locator("#council-challenge").fill(ruChallenge("ошибка-эксперта"));
  await page.getByRole("button", { name: "Подготовить бриф →" }).click();
  await expect(page.getByText("Бриф подготовлен")).toBeVisible({ timeout: 60_000 });
  await request.post(`${STUB}/__stub/config`, {
    data: { byModel: { "z-ai/glm-5.2": "error500", "google/gemini-2.5-flash": "error500" } },
  });
  await decideButton(page).click();
  await expect(page.locator("form").getByText("Анализ приостановлен")).toBeVisible({ timeout: 90_000 });
  await screen(page, "13-error-expert");

  // Chair failed: the connection drops.
  await stubReset(request);
  await page.goto("/");
  await page.locator("#council-challenge").fill(ruChallenge("ошибка-председателя"));
  await page.getByRole("button", { name: "Подготовить бриф →" }).click();
  await expect(page.getByText("Бриф подготовлен")).toBeVisible({ timeout: 60_000 });
  await request.post(`${STUB}/__stub/config`, { data: { byStep: { final: "drop" } } });
  await decideButton(page).click();
  await expect(page.locator("form").getByRole("heading", { name: "Не удалось получить итоговое решение" })).toBeVisible({
    timeout: 90_000,
  });

  // A key that the models refuse (HTTP 401 at every model call): the brief fails, the answer
  // does not echo the key.
  await stubReset(request);
  const refused = keyFor("BADKEY-models");
  const response = await request.post("/api/briefs/prepare", {
    data: { sourceText: ruChallenge("ключ-отклонён") },
    headers: { "x-openrouter-key": refused },
    timeout: 90_000,
  });
  expect(response.ok()).toBe(false);
  expect(await response.text()).not.toContain(MARKER);
  expect((await stubAccess(request)).every((entry) => entry.auth === `Bearer ${refused}`)).toBe(true);

  expect(fs.readFileSync(BYOK_LOG, "utf8").length, "error lines in the server log").toBeGreaterThan(500);
});

test("byok: two visitors with the same question do not share the brief cache", async ({ request }) => {
  const sourceText = uniqueChallenge("byok-two-visitors");
  const prepare = (key: string) =>
    request.post("/api/briefs/prepare", { data: { sourceText }, headers: { "x-openrouter-key": key }, timeout: 90_000 });
  const briefCalls = async () => (await stubRequests(request)).filter((entry) => entry.step === "brief").length;

  expect((await prepare(keyFor("visitor-a"))).ok()).toBeTruthy();
  expect(await briefCalls()).toBe(5);
  // Visitor B, same text: own space, own 5 model calls (no result from A's cache).
  expect((await prepare(keyFor("visitor-b"))).ok()).toBeTruthy();
  expect(await briefCalls()).toBe(10);
  // Visitor A again: served from A's own cache.
  expect((await prepare(keyFor("visitor-a"))).ok()).toBeTruthy();
  expect(await briefCalls()).toBe(10);

  const auths = (await stubAccess(request)).map((entry) => entry.auth);
  expect(auths.filter((auth) => auth === `Bearer ${keyFor("visitor-a")}`).length).toBe(5);
  expect(auths.filter((auth) => auth === `Bearer ${keyFor("visitor-b")}`).length).toBe(5);
});

// Must stay the LAST test of this file: it scans what all tests above left behind.
test("byok: the visitor's key is in neither the server log nor any data file", async () => {
  expect(fs.existsSync(BYOK_LOG), "server log exists").toBe(true);
  const log = fs.readFileSync(BYOK_LOG, "utf8");
  expect(log.length, "server log is not empty").toBeGreaterThan(0);
  expect(log.includes(MARKER), "visitor key in the server log").toBe(false);
  expect(log.includes(OWNER_SENTINEL), "owner key in the server log").toBe(false);
  // The safety net of lib/byok/visitor-context.ts never had to cut a key out.
  expect(log.includes("[ключ скрыт]"), "a key had to be redacted from the log").toBe(false);

  const files = filesUnder(BYOK_DATA_DIR);
  expect(files.length, "data files written by the byok tests").toBeGreaterThan(10);
  const leaks = files.filter((file) => {
    const text = fs.readFileSync(file, "utf8");
    return text.includes(MARKER) || text.includes(OWNER_SENTINEL);
  });
  expect(leaks, "files that contain a key").toEqual([]);
  // File and folder NAMES do not carry the key either.
  expect(files.filter((file) => file.includes(MARKER))).toEqual([]);

  // Data lives only in per-visitor spaces .data/byok/<32 hex>/ (+ the salt), nothing shared at the top.
  const top = fs.readdirSync(BYOK_DATA_DIR);
  expect(top).toEqual(["byok"]);
  const spaces = fs.readdirSync(path.join(BYOK_DATA_DIR, "byok")).filter((name) => name !== ".salt");
  expect(spaces.length).toBeGreaterThanOrEqual(3);
  for (const name of spaces) expect(name).toMatch(/^[a-f0-9]{32}$/);

  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(
    path.join(DIR, "key-scan.txt"),
    `marker=${MARKER}\nserver.log bytes=${log.length}\ndata files scanned=${files.length}\nvisitor spaces=${spaces.length}\nleaks=${leaks.length}\n`,
  );
});
