#!/usr/bin/env node
/**
 * Honest benchmark: Council vs. one strong model on the same questions.
 *
 * For each question in scripts/bench-questions.json it:
 *   1. runs the Council through the local API (npm run dev must be running),
 *   2. asks a single model the same question directly,
 *   3. asks a blind judge (answers shuffled as "Answer 1/2") which one is more
 *      useful for making the decision, and why.
 * It writes bench-results.json and prints cost, time and win rate.
 *
 * Research says debate does not always beat one good model, so this script is
 * here to measure, not to advertise. Publish whatever it shows.
 *
 * Usage: OPENROUTER_API_KEY=... node scripts/bench.mjs [--mode consultation|consilium] [--limit 5]
 */
import { readFile, writeFile } from "node:fs/promises";

const KEY = process.env.OPENROUTER_API_KEY;
const BASE = process.env.COUNCIL_URL ?? "http://localhost:3000";
const SINGLE = process.env.BENCH_SINGLE_MODEL ?? "anthropic/claude-opus-5";
const JUDGE = process.env.BENCH_JUDGE_MODEL ?? "openai/gpt-4.1";
const args = process.argv.slice(2);
const mode = args.includes("--mode") ? args[args.indexOf("--mode") + 1] : "consultation";
const limit = args.includes("--limit") ? Number(args[args.indexOf("--limit") + 1]) : 5;

if (!KEY) {
  console.error("Set OPENROUTER_API_KEY first.");
  process.exit(1);
}

async function chat(model, messages, maxTokens = 2000) {
  const started = Date.now();
  const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model, messages, max_tokens: maxTokens, usage: { include: true } }),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message ?? response.status);
  return { text: body.choices[0].message.content, cost: body.usage?.cost ?? 0, ms: Date.now() - started };
}

async function council(question) {
  const response = await fetch(`${BASE}/api/council`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-openrouter-key": KEY },
    body: JSON.stringify({ question, mode, budgetUsd: 2, lang: "en" }),
  });
  const text = await response.text();
  const events = text.split("\n\n").filter((c) => c.startsWith("data:")).map((c) => JSON.parse(c.slice(5)));
  const card = events.find((e) => e.type === "decision")?.card;
  const done = events.find((e) => e.type === "done")?.totals ?? { costUsd: 0, durationMs: 0 };
  return { card, cost: done.costUsd, ms: done.durationMs };
}

const questions = JSON.parse(await readFile(new URL("./bench-questions.json", import.meta.url), "utf8")).slice(0, limit);
const results = [];
for (const question of questions) {
  process.stdout.write(`• ${question.slice(0, 70)}… `);
  const [c, s] = await Promise.all([
    council(question),
    chat(SINGLE, [{ role: "user", content: `${question}\n\nGive a decision, reasons, risks, next steps and when to stop.` }]),
  ]);
  const councilText = c.card ? JSON.stringify(c.card) : "(no decision)";
  const councilFirst = Math.random() < 0.5;
  const [one, two] = councilFirst ? [councilText, s.text] : [s.text, councilText];
  const verdict = await chat(JUDGE, [
    {
      role: "user",
      content: `Question: ${question}\n\nAnswer 1:\n${one}\n\nAnswer 2:\n${two}\n\nWhich answer is more useful for actually making this decision (correctness, risks noticed, honesty about unknowns, actionability)? Reply as JSON {"winner": 1 or 2 or 0 for tie, "why": "..."}`,
    },
  ], 400);
  let winner = 0;
  try {
    winner = JSON.parse(verdict.text.slice(verdict.text.indexOf("{"), verdict.text.lastIndexOf("}") + 1)).winner;
  } catch {}
  const councilWon = winner === 0 ? "tie" : (winner === 1) === councilFirst ? "council" : "single";
  console.log(councilWon);
  results.push({ question, councilWon, council: { cost: c.cost, ms: c.ms }, single: { model: SINGLE, cost: s.cost, ms: s.ms }, judge: verdict.text });
}

const sum = (f) => results.reduce((a, r) => a + f(r), 0);
const summary = {
  mode,
  singleModel: SINGLE,
  judge: JUDGE,
  questions: results.length,
  councilWins: results.filter((r) => r.councilWon === "council").length,
  singleWins: results.filter((r) => r.councilWon === "single").length,
  ties: results.filter((r) => r.councilWon === "tie").length,
  councilAvgCostUsd: +(sum((r) => r.council.cost) / results.length).toFixed(4),
  singleAvgCostUsd: +(sum((r) => r.single.cost) / results.length).toFixed(4),
  councilAvgSec: Math.round(sum((r) => r.council.ms) / results.length / 1000),
  singleAvgSec: Math.round(sum((r) => r.single.ms) / results.length / 1000),
};
await writeFile("bench-results.json", JSON.stringify({ summary, results }, null, 2));
console.table(summary);
