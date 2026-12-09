#!/usr/bin/env node
// Bench: N questions through the app's API, prints time per step and cost (cost-speed).
//
// Default target: the local app on the local OpenRouter stub. Nothing goes to the real
// OpenRouter unless --real is given. See docs/COST-SPEED.md, section "Bench".
//
//   node scripts/bench.mjs                 # app http://127.0.0.1:3300 + stub http://127.0.0.1:4300 already running
//   node scripts/bench.mjs --start         # the script starts the stub and `next start` itself (needs `npm run build` first)
//   node scripts/bench.mjs --start --build # ... and builds first
//   node scripts/bench.mjs -n 5 --app http://127.0.0.1:3300 --stub http://127.0.0.1:4300
//   node scripts/bench.mjs --json          # also print the raw results as JSON
//   node scripts/bench.mjs --start --stub-mode slow:1000   # every model call takes 1 s (shows the sequential steps)
//   node scripts/bench.mjs --start --long 20000   # long questions (~20 000 chars): shows prompt-size effects
// On the stub every step also prints the number of model calls and the prompt size from the stub log
// (promptChars / promptTokens, cost-fast).
//
// REAL OpenRouter (owner only, costs money):
//   OPENROUTER_API_KEY=... node scripts/bench.mjs --real --start -n 1
//   or start the app yourself with the real key and run: node scripts/bench.mjs --real -n 1
// The key is read only from the environment and only passed to the Next process the script starts;
// it is never printed, logged or written anywhere. Without --real the script refuses to run unless
// the stub answers, and after every question it checks the stub log: if the app's model calls did
// not reach the stub (app not on the stub / no redirect preload), it stops with an error.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// ---------- arguments ----------

function parseArgs(argv) {
  const options = {
    n: 3,
    app: process.env.BENCH_APP_URL || "http://127.0.0.1:3300",
    stub: process.env.BENCH_STUB_URL || "http://127.0.0.1:4300",
    start: false,
    build: false,
    real: false,
    json: false,
    stubMode: "ok",
    longChars: 0,
    timeoutMs: 15 * 60 * 1000,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      const value = argv[i + 1];
      if (value === undefined) throw new Error(`${arg} needs a value`);
      i += 1;
      return value;
    };

    if (arg === "-n" || arg === "--n") options.n = Number(next());
    else if (arg === "--app") options.app = next();
    else if (arg === "--stub") options.stub = next();
    else if (arg === "--start") options.start = true;
    else if (arg === "--build") options.build = true;
    else if (arg === "--real") options.real = true;
    else if (arg === "--json") options.json = true;
    else if (arg === "--stub-mode") options.stubMode = next();
    else if (arg === "--timeout") options.timeoutMs = Number(next()) * 1000;
    else if (arg === "--long") options.longChars = Number(next());
    else if (arg === "-h" || arg === "--help") {
      console.log(
        "usage: node scripts/bench.mjs [-n 3] [--app URL] [--stub URL] [--start [--build]] [--stub-mode ok|slow:<ms>] [--long chars] [--real] [--json] [--timeout sec]",
      );
      process.exit(0);
    } else throw new Error(`unknown argument: ${arg}`);
  }

  if (!Number.isInteger(options.n) || options.n < 1 || options.n > 50) {
    throw new Error("-n must be an integer 1..50");
  }

  if (!Number.isInteger(options.longChars) || options.longChars < 0 || options.longChars > 25000) {
    throw new Error("--long must be an integer 0..25000 (the council accepts a challenge up to 30 000 chars)");
  }

  options.app = options.app.replace(/\/$/, "");
  options.stub = options.stub.replace(/\/$/, "");
  return options;
}

// ---------- small helpers ----------

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function fmtMs(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return "—";
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

function fmtUsd(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return `$${value.toFixed(4)}`;
}

function sourceLabel(source) {
  if (source === "openrouter") return "OpenRouter";
  if (source === "openrouter_partial") return "OpenRouter, partial";
  if (source === "none") return "no data";
  return "—";
}

function average(values) {
  const known = values.filter((value) => typeof value === "number" && Number.isFinite(value));
  return known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : null;
}

async function waitFor(url, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  let lastError = "";
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await sleep(500);
  }
  throw new Error(`${label} did not answer at ${url} (${lastError})`);
}

async function postJson(baseUrl, route, body, timeoutMs) {
  const response = await fetch(`${baseUrl}${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error(`${route}: HTTP ${response.status}, not JSON: ${text.slice(0, 200)}`);
  }
  return { status: response.status, ok: response.ok, payload };
}

// Some council routes answer "<step>_running" while the same input is still in progress; wait and ask again.
async function postUntilDone(baseUrl, route, body, doneKey, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const { ok, status, payload } = await postJson(baseUrl, route, body, timeoutMs);
    if (ok && payload && payload[doneKey]) return payload;
    const running = typeof payload?.status === "string" && payload.status.endsWith("_running");
    if (!running || Date.now() > deadline) {
      throw new Error(`${route}: HTTP ${status}: ${payload?.error || payload?.status || "no result"}`);
    }
    await sleep(2000);
  }
}

// Same text the main page builds (app/page.tsx buildCouncilChallenge), so prompt sizes match.
function listSection(title, values) {
  return Array.isArray(values) && values.length ? [title, ...values.map((value) => `- ${value}`)].join("\n") : "";
}

function buildCouncilChallenge(sourceText, brief) {
  const questions = Array.isArray(brief.clarifyingQuestions) ? brief.clarifyingQuestions : [];
  const clarification = questions.length
    ? [
        "УТОЧНЯЮЩИЕ ВОПРОСЫ И ОТВЕТЫ",
        ...questions.flatMap((question, index) => [
          `Вопрос ${index + 1}: ${question}`,
          `Ответ ${index + 1}: Ответ не предоставлен`,
        ]),
      ].join("\n")
    : "";

  return [
    "ИСХОДНЫЙ ЗАПРОС ПОЛЬЗОВАТЕЛЯ",
    sourceText.trim(),
    "ПОДГОТОВЛЕННЫЙ COUNCIL BRIEF",
    `Решение, которое требуется принять: ${brief.decision}`,
    listSection("Контекст:", brief.context),
    listSection("Цели:", brief.objectives),
    listSection("Ограничения:", brief.constraints),
    listSection("Критерии успеха:", brief.successCriteria),
    listSection("Подтверждённые факты:", brief.knownFacts),
    listSection("Предположения:", brief.assumptions),
    listSection("Неизвестные факторы:", brief.unknowns),
    listSection("Области анализа:", brief.domains),
    `Уровень риска: ${brief.riskLevel}`,
    clarification,
    [
      "ТРЕБОВАНИЯ К АНАЛИЗУ",
      "- Не смешивать подтверждённые факты и предположения.",
      "- Явно указывать, где требуется дополнительная проверка.",
      "- Учитывать бюджет, ограничения, риски и критерии успеха.",
      "- Дать практическую рекомендацию и следующие действия.",
    ].join("\n"),
  ]
    .filter(Boolean)
    .join("\n\n");
}

const QUESTIONS = [
  "Стоит ли нашей команде из пяти человек переходить с монолита на микросервисы в этом квартале?",
  "Запускать ли платную подписку в нашем приложении сейчас или сначала набрать 10 000 активных пользователей?",
  "Переносить ли хранение персональных данных клиентов в облако или оставить собственный сервер?",
  "Нанимать ли второго бэкенд-разработчика или отдать интеграции на аутсорс на полгода?",
  "Открывать ли офлайн-точку продаж в другом городе или вложить те же деньги в онлайн-рекламу?",
];

// --long: the question is padded with plain context sentences up to about `chars` characters.
const FILLER =
  "Дополнительный контекст: команда работает по двухнедельным спринтам, бюджет квартала утверждён, " +
  "ключевые клиенты ждут стабильной работы сервиса, а любые изменения проходят ревью двух инженеров. ";

function longQuestion(question, chars) {
  if (!chars || question.length >= chars) return question;
  const padding = FILLER.repeat(Math.ceil((chars - question.length) / FILLER.length));
  return `${question}\n\n${padding}`.slice(0, chars).trim();
}

// ---------- servers (--start) ----------

const children = [];

function startProcess(command, args, options, label) {
  const child = spawn(command, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
  let tail = "";
  const keep = (chunk) => {
    tail = (tail + chunk.toString()).slice(-4000);
  };
  child.stdout.on("data", keep);
  child.stderr.on("data", keep);
  child.on("exit", (code) => {
    if (code && code !== 0 && !child.killedByBench) {
      console.error(`[bench] ${label} exited with code ${code}. Last output:\n${tail}`);
    }
  });
  children.push(child);
  return child;
}

function stopChildren() {
  for (const child of children) {
    if (child.exitCode === null) {
      child.killedByBench = true;
      if (process.platform === "win32") {
        spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
      } else {
        child.kill("SIGTERM");
      }
    }
  }
}

function portOf(url) {
  return new URL(url).port || "80";
}

async function startServers(options) {
  const env = { ...process.env };
  // Never inherit the outer NODE_OPTIONS / redirect blindly; set them explicitly below.
  delete env.NODE_OPTIONS;
  delete env.STUB_OPENROUTER_REDIRECT;

  if (options.real) {
    if (!env.OPENROUTER_API_KEY || env.OPENROUTER_API_KEY === "stub-key") {
      throw new Error("--real --start needs OPENROUTER_API_KEY in the environment (it is never printed).");
    }
    delete env.OPENROUTER_BASE_URL;
  } else {
    const stubApi = `${options.stub}/api/v1`;
    startProcess(
      process.execPath,
      [path.join(webDir, "tests", "stub-openrouter", "server.mjs")],
      { cwd: webDir, env: { ...env, STUB_PORT: portOf(options.stub), STUB_MODE: options.stubMode } },
      "stub",
    );
    await waitFor(`${options.stub}/__stub/health`, 30_000, "stub");

    // Same as playwright.config.ts: fake key, base URL + preload for the hard-coded openrouter.ai calls.
    env.OPENROUTER_API_KEY = "stub-key";
    env.OPENROUTER_BASE_URL = stubApi;
    env.STUB_OPENROUTER_REDIRECT = stubApi;
    env.NODE_OPTIONS = `--import=${pathToFileURL(path.join(webDir, "tests", "stub-openrouter", "redirect-openrouter.mjs")).href}`;
  }

  if (options.build) {
    console.log("[bench] npm run build ...");
    await new Promise((resolve, reject) => {
      const build = spawn("npm run build", { cwd: webDir, shell: true, stdio: "inherit" });
      build.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`build failed (${code})`))));
    });
  }

  if (!existsSync(path.join(webDir, ".next", "BUILD_ID"))) {
    throw new Error("No production build in apps/web/.next. Run `npm run build` first or add --build.");
  }

  // Own working directory -> own data folder apps/web/.bench-run/.data (git-ignored), apps/web/.data is not touched.
  const runDir = path.join(webDir, ".bench-run");
  mkdirSync(runDir, { recursive: true });
  const appUrl = new URL(options.app);
  startProcess(
    process.execPath,
    [path.join(webDir, "node_modules", "next", "dist", "bin", "next"), "start", webDir, "-p", portOf(options.app), "-H", appUrl.hostname],
    { cwd: runDir, env },
    "next",
  );
  await waitFor(`${options.app}/`, 120_000, "app");
}

// ---------- one question ----------

async function stubLog(options) {
  const response = await fetch(`${options.stub}/__stub/requests`);
  const payload = await response.json();
  return Array.isArray(payload.requests) ? payload.requests : [];
}

async function runQuestion(options, question) {
  const timings = {};
  const timed = async (name, fn) => {
    const started = Date.now();
    try {
      return await fn();
    } finally {
      timings[name] = Date.now() - started;
    }
  };

  const started = Date.now();
  const t = options.timeoutMs;

  const brief = await timed("brief", async () => {
    const { ok, payload, status } = await postJson(options.app, "/api/briefs/prepare", { sourceText: question }, t);
    if (!ok || !payload.brief) throw new Error(`/api/briefs/prepare: HTTP ${status}: ${payload.error || "no brief"}`);
    return payload;
  });

  const challenge = buildCouncilChallenge(question, brief.brief);

  const created = await timed("case", async () => {
    const { ok, payload, status } = await postJson(
      options.app,
      "/api/cases/from-brief",
      {
        sourceText: question,
        title: brief.brief.decision,
        summary: question,
        tags: (brief.brief.domains || []).slice(0, 8),
        preparedBrief: challenge,
        domains: brief.brief.domains || [],
        riskLevel: brief.brief.riskLevel,
      },
      t,
    );
    if (!ok || !payload.case) throw new Error(`/api/cases/from-brief: HTTP ${status}: ${payload.error}`);
    return payload.case;
  });

  const r1 = await timed("roundOne", () =>
    postUntilDone(options.app, "/api/council", { challenge, councilType: "business" }, "roundOne", t),
  );
  const cmp = await timed("comparison", () =>
    postUntilDone(options.app, "/api/council/compare", { roundOne: r1.roundOne }, "comparison", t),
  );
  const r2 = await timed("roundTwo", () =>
    postUntilDone(
      options.app,
      "/api/council/round-two",
      { roundOne: r1.roundOne, comparison: cmp.comparison },
      "roundTwo",
      t,
    ),
  );
  const fin = await timed("final", () =>
    postUntilDone(
      options.app,
      "/api/council/finalize",
      { roundOne: r1.roundOne, comparison: cmp.comparison, roundTwo: r2.roundTwo },
      "decisionCard",
      t,
    ),
  );

  const saved = await timed("save", async () => {
    const { ok, payload, status } = await postJson(
      options.app,
      `/api/cases/${created.id}/runs`,
      {
        briefVersionId: created.briefVersions[0].id,
        roundOne: r1.roundOne,
        comparison: cmp.comparison,
        roundTwo: r2.roundTwo,
        decisionCard: fin.decisionCard,
      },
      t,
    );
    if (!ok || !payload.run) throw new Error(`/api/cases/:id/runs: HTTP ${status}: ${payload.error}`);
    return payload.run;
  });

  return {
    question,
    caseId: created.id,
    wallMs: Date.now() - started,
    httpMs: timings,
    metrics: saved.metrics || null,
    providerCostUsd: saved.providerCostUsd,
  };
}

// ---------- report ----------

// [metrics step id, label, stub log step]
const STEPS = [
  ["brief", "brief", "brief"],
  ["roundOne", "round 1", "round1"],
  ["comparison", "compare", "compare"],
  ["roundTwo", "round 2", "round2"],
  ["final", "final", "final"],
];

function fmtInt(value) {
  return typeof value === "number" && Number.isFinite(value) ? String(Math.round(value)) : "—";
}

function printResult(index, result) {
  console.log(`\n#${index + 1} ${result.question.slice(0, 90)}`);
  console.log("  step        server(model)   http(wall)   cost        calls  prompt tok  source");
  for (const [id, label, stubStep] of STEPS) {
    const step = result.metrics?.steps?.[id];
    console.log(
      `  ${label.padEnd(10)}  ${fmtMs(step?.durationMs).padStart(12)}  ${fmtMs(result.httpMs[id]).padStart(11)}   ${fmtUsd(step?.costUsd).padEnd(10)}  ${fmtInt(result.stubCalls?.counts?.[stubStep]).padStart(5)}  ${fmtInt(result.stubCalls?.promptTokens?.[stubStep]).padStart(10)}  ${sourceLabel(step?.costSource)}`,
    );
  }
  console.log(
    `  total       ${fmtMs(result.metrics?.totalDurationMs).padStart(12)}  ${fmtMs(result.wallMs).padStart(11)}   ${fmtUsd(result.metrics?.totalCostUsd).padEnd(10)}  ${fmtInt(result.stubCalls?.total).padStart(5)}  ${fmtInt(result.stubCalls?.promptTokensTotal).padStart(10)}  ${sourceLabel(result.metrics?.costSource)}`,
  );
  if (result.stubCalls) {
    console.log(`  stub log: ${result.stubCalls.total} model calls (${result.stubCalls.byStep})`);
  }
}

function printAverage(results) {
  console.log(`\nAVERAGE over ${results.length} question(s)`);
  console.log("  step        server(model)   http(wall)   cost       calls  prompt tok  prompt chars");
  for (const [id, label, stubStep] of STEPS) {
    console.log(
      `  ${label.padEnd(10)}  ${fmtMs(average(results.map((r) => r.metrics?.steps?.[id]?.durationMs))).padStart(12)}  ${fmtMs(
        average(results.map((r) => r.httpMs[id])),
      ).padStart(11)}   ${fmtUsd(average(results.map((r) => r.metrics?.steps?.[id]?.costUsd))).padEnd(9)}  ${fmtInt(
        average(results.map((r) => r.stubCalls?.counts?.[stubStep])),
      ).padStart(5)}  ${fmtInt(average(results.map((r) => r.stubCalls?.promptTokens?.[stubStep]))).padStart(10)}  ${fmtInt(
        average(results.map((r) => r.stubCalls?.promptChars?.[stubStep])),
      ).padStart(12)}`,
    );
  }
  console.log(
    `  total       ${fmtMs(average(results.map((r) => r.metrics?.totalDurationMs))).padStart(12)}  ${fmtMs(
      average(results.map((r) => r.wallMs)),
    ).padStart(11)}   ${fmtUsd(average(results.map((r) => r.metrics?.totalCostUsd))).padEnd(9)}  ${fmtInt(
      average(results.map((r) => r.stubCalls?.total)),
    ).padStart(5)}  ${fmtInt(average(results.map((r) => r.stubCalls?.promptTokensTotal))).padStart(10)}  ${fmtInt(
      average(results.map((r) => r.stubCalls?.promptCharsTotal)),
    ).padStart(12)}`,
  );
}

// ---------- main ----------

async function main() {
  const options = parseArgs(process.argv.slice(2));

  console.log(
    `[bench] target app ${options.app}; ${options.real ? "REAL OpenRouter (costs money)" : `stub ${options.stub}`}; N=${options.n}${options.start ? "; servers started by the script" : ""}`,
  );

  if (options.start) {
    await startServers(options);
  } else {
    if (!options.real) await waitFor(`${options.stub}/__stub/health`, 10_000, "stub");
    await waitFor(`${options.app}/`, 10_000, "app");
  }

  if (!options.real) {
    // Free preflight before any model call: the balance route calls the hard-coded
    // https://openrouter.ai/api/v1/auth/key. The stub answers usage 1.25 / limit 100; anything else
    // means the redirect preload is not active and paid calls could leave the machine.
    const balance = await (await fetch(`${options.app}/api/billing/balance`, { cache: "no-store" })).json().catch(() => ({}));
    if (balance.usageUsd !== 1.25 || balance.limitUsd !== 100) {
      throw new Error(
        "the app does not answer from the stub (/api/billing/balance is not the stub's 1.25/100). " +
          "Start Next with the redirect preload (docs/STUB.md) or use --start. Nothing was sent to models.",
      );
    }
  }

  const results = [];
  for (let i = 0; i < options.n; i += 1) {
    // Unique text: identical input is de-duplicated and served from the .data caches (time/cost ~0).
    const question = longQuestion(
      `${QUESTIONS[i % QUESTIONS.length]} (bench ${new Date().toISOString()} #${i + 1})`,
      options.longChars,
    );

    // Clears the stub log (and, for a stub started by --start, keeps its STUB_MODE).
    if (!options.real) await fetch(`${options.stub}/__stub/reset`, { method: "POST" });

    const result = await runQuestion(options, question);

    if (!options.real) {
      const log = await stubLog(options);
      const byStep = {};
      const promptTokens = {};
      const promptChars = {};
      for (const entry of log) {
        byStep[entry.step] = (byStep[entry.step] || 0) + 1;
        promptTokens[entry.step] = (promptTokens[entry.step] || 0) + (Number(entry.promptTokens) || 0);
        promptChars[entry.step] = (promptChars[entry.step] || 0) + (Number(entry.promptChars) || 0);
      }
      result.stubCalls = {
        total: log.length,
        byStep: Object.entries(byStep)
          .map(([step, count]) => `${step} ${count}`)
          .join(", "),
        counts: byStep,
        promptTokens,
        promptChars,
        promptTokensTotal: Object.values(promptTokens).reduce((sum, value) => sum + value, 0),
        promptCharsTotal: Object.values(promptChars).reduce((sum, value) => sum + value, 0),
      };
      // Safety: every step must have reached the stub. If brief/round2/final are missing, the app
      // was started without the redirect preload and those calls went to the real openrouter.ai.
      const missing = ["brief", "round1", "compare", "round2", "final"].filter((step) => !byStep[step]);
      if (missing.length) {
        printResult(i, result);
        throw new Error(
          `stub log has no calls for: ${missing.join(", ")}. The app is NOT fully on the stub ` +
            "(start Next with the redirect preload, see docs/STUB.md, or use --start). Stopping.",
        );
      }
    }

    results.push(result);
    printResult(i, result);
  }

  printAverage(results);
  if (options.json) console.log(`\nJSON\n${JSON.stringify(results, null, 2)}`);
}

main()
  .catch((error) => {
    console.error(`[bench] ERROR: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  })
  .finally(() => {
    stopChildren();
  });
