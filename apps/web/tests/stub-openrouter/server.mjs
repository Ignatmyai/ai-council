#!/usr/bin/env node
// Local OpenRouter stub for MY AI Council tests. No dependencies (node:http only).
//
// Answers the endpoints the app really calls:
//   POST <prefix>/chat/completions   OpenAI-compatible (brief, round 1, comparator, round 2, chair)
//   POST <prefix>/messages           Anthropic Messages shape with a tool_use block (Claude roles)
//   GET  <prefix>/auth/key           key/balance info (used by /api/billing/balance)
//   GET  <prefix>/models, /credits, /generation   minimal shapes
// <prefix> is anything (normally /api/v1), so OPENROUTER_BASE_URL=http://127.0.0.1:4100/api/v1.
//
// Control endpoints:
//   POST /__stub/config    {"default":"ok","byModel":{"z-ai/glm-5.2":"error500"},"byStep":{"final":"slow:5000"}}
//                          {"briefQuestions":true}  brief answers carry clarifying questions (default false)
//                          {"compareAgreement":0.85,"compareCriticality":"critical"}  comparator answer (speed-skip;
//                          default 0.7 / "important"; null = back to default)
//   POST /__stub/reset     back to STUB_MODE, clears the request log
//   GET  /__stub/requests  request log
//   GET  /__stub/health
//
// Modes: ok | slow[:ms] | error429 | error500 | drop | badjson | badcontent
// Mode priority: x-stub-mode header > byModel > byStep > config default > STUB_MODE env > ok.
// See DOCS/STUB.md.

import http from "node:http";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";

const PORT = Number.parseInt(process.env.STUB_PORT || "4100", 10);
const HOST = process.env.STUB_HOST || "127.0.0.1";
const DEFAULT_SLOW_MS = Number.parseInt(process.env.STUB_SLOW_MS || "3000", 10);
const MODES = new Set(["ok", "slow", "error429", "error500", "drop", "badjson", "badcontent"]);
const STEPS = ["brief", "round1", "compare", "round2", "final", "unknown"];

// Fake price per token so cost is never zero and is easy to check: $1 / 1M prompt, $4 / 1M completion.
const PROMPT_PRICE = 1 / 1_000_000;
const COMPLETION_PRICE = 4 / 1_000_000;

function envDefaultMode() {
  return (process.env.STUB_MODE || "ok").trim() || "ok";
}

// Off by default: the existing tests expect a brief without questions.
function envBriefQuestions() {
  return ["1", "true"].includes((process.env.STUB_BRIEF_QUESTIONS || "").trim().toLowerCase());
}

function initialConfig() {
  return {
    default: envDefaultMode(),
    byModel: {},
    byStep: {},
    briefQuestions: envBriefQuestions(),
    compareAgreement: null,
    compareCriticality: null,
  };
}

// Clarifying questions returned by every brief call when briefQuestions is on. All five roles send the
// same three, the app de-duplicates them (lib/briefs/brief-builder.ts, mergeContributions, max 3).
export const STUB_BRIEF_QUESTIONS = [
  "[STUB] What budget is available for this change?",
  "[STUB] Who will own the result after the decision?",
  "[STUB] What is the latest acceptable date for the first step?",
];

let config = initialConfig();
let requestLog = [];
// byok: every non-control request with its Authorization header ({at, method, path, auth}),
// GET /__stub/access. Separate from requestLog so the model-call counts of older tests stay as they are.
let accessLog = [];

function logAccess(req, pathname) {
  accessLog.push({ at: new Date().toISOString(), method: req.method, path: pathname, auth: String(req.headers.authorization || "") });
  if (accessLog.length > 2000) accessLog = accessLog.slice(-2000);
}

// byok: test keys that change the answer of GET /key (and of model calls).
//   ...BADKEY...   -> HTTP 401 everywhere (OpenRouter did not accept the key)
//   ...NOCREDIT... -> GET /key: 200 with limit_remaining 0; model calls: HTTP 402
//   ...PAY402...   -> HTTP 402 everywhere
//   ...KEYDOWN...  -> GET /key: HTTP 503 (service unavailable)
function keyBehaviour(req) {
  const auth = String(req.headers.authorization || "");
  if (auth.includes("BADKEY")) return "bad";
  if (auth.includes("PAY402")) return "pay402";
  if (auth.includes("NOCREDIT")) return "nocredit";
  if (auth.includes("KEYDOWN")) return "down";
  return "ok";
}

function sendKeyError(res, behaviour) {
  if (behaviour === "bad") return sendJson(res, 401, { error: { code: 401, message: "[STUB] No auth credentials found" } }), true;
  if (behaviour === "pay402" || behaviour === "nocredit") {
    return sendJson(res, 402, { error: { code: 402, message: "[STUB] Insufficient credits" } }), true;
  }
  return false;
}

function validMode(mode) {
  if (typeof mode !== "string") return false;
  const [name, ms] = mode.split(":");
  if (!MODES.has(name)) return false;
  if (ms !== undefined && !(name === "slow" && /^\d+$/.test(ms))) return false;
  return true;
}

function resolveMode(headerMode, model, step) {
  if (validMode(headerMode)) return headerMode;
  if (model && validMode(config.byModel[model])) return config.byModel[model];
  if (step && validMode(config.byStep[step])) return config.byStep[step];
  if (validMode(config.default)) return config.default;
  return "ok";
}

// ---------- step detection ----------

function detectStep(systemText, toolName, schemaName) {
  const text = systemText || "";
  if (toolName === "submit_brief" || schemaName === "my_ai_brief_contribution" || text.includes("Fast Brief Council")) return "brief";
  if (toolName === "submit_role_decision" || schemaName === "my_ai_council_role_decision" || text.includes("This is Round 1.")) return "round1";
  if (schemaName === "my_ai_semantic_comparison" || text.includes("Semantic Comparator")) return "compare";
  if (toolName === "submit_round_two" || schemaName === "my_ai_round_two_role" || text.includes("in Round 2 of MY AI Council")) return "round2";
  if (schemaName === "my_ai_final_decision_card" || text.includes("Chair Synthesizer")) return "final";
  return "unknown";
}

function roleNameFromSystem(systemText) {
  const match = /You are (.+?)(?:,| in )/.exec(systemText || "");
  return match ? match[1].trim() : "Council role";
}

function tryParseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function shorten(text, max = 120) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

// ---------- plausible payloads per step (shapes match the parsers in lib/) ----------

function briefPayload(userText) {
  return {
    decision: `[STUB] ${shorten(userText, 200)}`,
    context: ["[STUB] Context restated from the user's message."],
    objectives: ["[STUB] Reach a clear, reversible decision."],
    constraints: ["[STUB] Limited budget and a small team."],
    successCriteria: ["[STUB] The decision is accepted and a first step is taken within two weeks."],
    knownFacts: ["[STUB] The user described the situation in their own words."],
    assumptions: ["[STUB] The current setup keeps working while the change is prepared."],
    unknowns: ["[STUB] Exact cost of the alternative option."],
    domains: ["architecture", "business"],
    riskLevel: "medium",
    clarifyingQuestions: config.briefQuestions ? [...STUB_BRIEF_QUESTIONS] : [],
  };
}

function roundOnePayload(roleName, userText) {
  const challenge = shorten(userText.replace(/^Council type:.*$/m, "").replace("Challenge:", ""), 160);
  return {
    summary: `[STUB] ${roleName}: independent view on "${challenge}".`,
    recommendation: `[STUB] ${roleName} recommends a staged rollout with a review after the first step.`,
    reasoning: [
      "[STUB] A staged rollout keeps the decision reversible.",
      "[STUB] The first step gives real data instead of guesses.",
    ],
    assumptions: ["[STUB] The team can spend a few days on a pilot."],
    alternatives: [
      { option: "[STUB] Do everything at once", rejectedBecause: "[STUB] Too risky without data." },
    ],
    evidence: [
      { claim: "[STUB] Pilots reduce rework", support: "[STUB] General engineering practice", status: "assumption" },
    ],
    risks: [
      { risk: "[STUB] The pilot is too small to be representative", severity: "medium", mitigation: "[STUB] Define success metrics before starting." },
    ],
    confidence: { value: 0.72, rationale: "[STUB] Reasonable, but key numbers are unknown." },
    dissent: ["[STUB] Someone may argue the pilot only delays the decision."],
    nextActions: ["[STUB] Write down success metrics.", "[STUB] Run a one-week pilot."],
  };
}

function comparePayload(userText) {
  const input = tryParseJson(userText) || {};
  const roles = Array.isArray(input.roles) ? input.roles : [];
  const ids = roles.map((role) => role.roleId).filter(Boolean);
  const positions = roles.slice(0, 2).map((role, index) => ({
    roleId: role.roleId,
    roleName: role.roleName,
    position: index === 0 ? "[STUB] Start with a small pilot." : "[STUB] Decide now, the pilot only delays.",
  }));
  return {
    summary: "[STUB] The roles mostly agree on a staged approach; timing is disputed.",
    overallAgreement: config.compareAgreement ?? 0.7,
    agreedPoints: [
      {
        topic: "[STUB] Reversibility",
        conclusion: "[STUB] Keep the first step reversible.",
        supportingRoleIds: ids,
        strength: "strong",
      },
    ],
    disagreements: [
      {
        topic: "[STUB] Timing",
        criticality: config.compareCriticality ?? "important",
        positions,
        whyItMatters: "[STUB] Timing changes cost and risk.",
        roundTwoQuestion: "[STUB] Is a one-week pilot worth the delay?",
      },
    ],
    sharedRisks: [
      {
        risk: "[STUB] Unclear success metrics",
        severity: "medium",
        supportingRoleIds: ids,
        mitigationDirection: "[STUB] Agree on metrics before the pilot.",
      },
    ],
    unresolvedQuestions: ["[STUB] What exact budget is available?"],
    roundTwoRequired: true,
  };
}

function roundTwoPayload(userText, systemText) {
  const input = tryParseJson(userText) || {};
  const roleName = input.role?.name || roleNameFromSystem(systemText);
  return {
    stance: "partially_revise",
    answer: `[STUB] ${roleName}: accepts a short pilot with a fixed deadline.`,
    responsesToOthers: ["[STUB] The delay concern is valid; a fixed deadline answers it."],
    resolvedPoints: ["[STUB] Timing: one-week pilot with a hard stop."],
    remainingDisagreements: ["[STUB] Budget size is still open."],
    proposedResolution: "[STUB] Run a one-week pilot, then decide with the measured data.",
    confidence: 0.75,
  };
}

function finalPayload() {
  return {
    recommendation: {
      summary: "[STUB] Run a one-week pilot with fixed success metrics, then decide.",
      rationale: [
        "[STUB] All roles agreed the first step must be reversible.",
        "[STUB] Round 2 settled the timing dispute with a hard deadline.",
      ],
    },
    alternatives: [{ option: "[STUB] Decide immediately", rejectedBecause: "[STUB] Not enough data." }],
    assumptions: ["[STUB] The team can run the pilot within a week."],
    evidence: [{ claim: "[STUB] A pilot gives measurable data", basis: "[STUB] Round 1 and Round 2 positions", status: "assumption" }],
    remainingDissent: [
      {
        topic: "[STUB] Budget",
        positions: ["[STUB] Spend the minimum.", "[STUB] Reserve budget for a full rollout."],
        impact: "[STUB] Affects how fast the rollout can follow the pilot.",
      },
    ],
    risks: [{ risk: "[STUB] Pilot results are ambiguous", severity: "medium", mitigation: "[STUB] Define metrics in advance." }],
    nextActions: ["[STUB] Write success metrics.", "[STUB] Start the pilot.", "[STUB] Review results in one week."],
    confidenceRationale: "[STUB] Broad agreement, open budget question.",
    humanReviewRequired: true,
    humanReviewReason: "[STUB] The budget decision needs a human owner.",
  };
}

// Fallback: build a minimal object from a JSON schema (used for unknown requests that carry a schema).
function fromSchema(schema, key = "value") {
  if (!schema || typeof schema !== "object") return "[STUB]";
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum[0];
  switch (schema.type) {
    case "object": {
      const out = {};
      for (const [name, child] of Object.entries(schema.properties || {})) out[name] = fromSchema(child, name);
      return out;
    }
    case "array":
      return [fromSchema(schema.items, key)];
    case "number":
    case "integer":
      return typeof schema.minimum === "number" && typeof schema.maximum === "number"
        ? (schema.minimum + schema.maximum) / 2
        : 1;
    case "boolean":
      return true;
    default:
      return `[STUB] ${key}`;
  }
}

function payloadFor(step, { systemText, userText, schema }) {
  switch (step) {
    case "brief":
      return briefPayload(userText);
    case "round1":
      return roundOnePayload(roleNameFromSystem(systemText), userText);
    case "compare":
      return comparePayload(userText);
    case "round2":
      return roundTwoPayload(userText, systemText);
    case "final":
      return finalPayload();
    default:
      return schema ? fromSchema(schema) : null;
  }
}

// ---------- helpers ----------

function textOf(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((part) => (typeof part === "string" ? part : part?.text || "")).join("\n");
  return "";
}

function estimateTokens(text) {
  return Math.max(1, Math.ceil(String(text || "").length / 4));
}

function usageFor(promptText, completionText) {
  const prompt = estimateTokens(promptText);
  const completion = estimateTokens(completionText);
  const cost = Number((prompt * PROMPT_PRICE + completion * COMPLETION_PRICE).toFixed(8));
  return { prompt, completion, cost };
}

function sendJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(text) });
  res.end(text);
}

function sendRaw(res, status, text) {
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(text) });
  res.end(text);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Applies error-type modes. Returns true when the response was already handled.
async function applyFailureMode(mode, req, res) {
  const [name, msText] = mode.split(":");
  if (name === "slow") {
    await sleep(msText ? Number.parseInt(msText, 10) : DEFAULT_SLOW_MS);
    return false;
  }
  if (name === "error429") {
    sendJson(res, 429, { error: { code: 429, message: "[STUB] Rate limit exceeded (stub error429)." } });
    return true;
  }
  if (name === "error500") {
    sendJson(res, 500, { error: { code: 500, message: "[STUB] Internal provider error (stub error500)." } });
    return true;
  }
  if (name === "drop") {
    req.socket.destroy();
    return true;
  }
  if (name === "badjson") {
    sendRaw(res, 200, '{"id":"stub-bad","choices":[{"message":{"content":"{not json');
    return true;
  }
  return false;
}

// Prompt size of a request (cost-fast): characters of system + user text and the stub's token
// estimate (chars / 4), so a bench can compare prompt sizes before/after a change.
function promptSize(systemText, userText) {
  const text = systemText + userText;
  return { promptChars: text.length, promptTokens: estimateTokens(text) };
}

function logRequest(entry) {
  requestLog.push(entry);
  if (requestLog.length > 1000) requestLog = requestLog.slice(-1000);
}

// ---------- handlers ----------

async function handleChatCompletions(req, res, body) {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const systemText = messages.filter((m) => m.role === "system").map((m) => textOf(m.content)).join("\n");
  const userText = messages.filter((m) => m.role === "user").map((m) => textOf(m.content)).join("\n");
  const schemaName = body.response_format?.json_schema?.name;
  const schema = body.response_format?.json_schema?.schema;
  const model = body.model || "unknown/model";
  const step = detectStep(systemText, null, schemaName);
  const mode = resolveMode(req.headers["x-stub-mode"], model, step);
  logRequest({ at: new Date().toISOString(), path: req.url, api: "chat", model, step, mode, ...promptSize(systemText, userText) });

  if (await applyFailureMode(mode, req, res)) return;

  const payload = payloadFor(step, { systemText, userText, schema });
  const content = mode.startsWith("badcontent")
    ? "# [STUB] This is markdown, not JSON {broken"
    : payload
      ? JSON.stringify(payload)
      : "[STUB] Plain text answer.";
  const usage = usageFor(systemText + userText, content);

  sendJson(res, 200, {
    id: `gen-stub-${randomUUID()}`,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model,
    provider: "Stub",
    choices: [
      {
        index: 0,
        finish_reason: "stop",
        native_finish_reason: "stop",
        message: { role: "assistant", content },
      },
    ],
    usage: {
      prompt_tokens: usage.prompt,
      completion_tokens: usage.completion,
      total_tokens: usage.prompt + usage.completion,
      cost: usage.cost,
      prompt_tokens_details: { cached_tokens: 0 },
      completion_tokens_details: { reasoning_tokens: 0 },
    },
  });
}

async function handleMessages(req, res, body) {
  const systemText = textOf(body.system);
  const userText = (Array.isArray(body.messages) ? body.messages : []).map((m) => textOf(m.content)).join("\n");
  const tool = Array.isArray(body.tools) ? body.tools[0] : undefined;
  const toolName = body.tool_choice?.name || tool?.name;
  const model = body.model || "unknown/model";
  const step = detectStep(systemText, toolName, null);
  const mode = resolveMode(req.headers["x-stub-mode"], model, step);
  logRequest({ at: new Date().toISOString(), path: req.url, api: "messages", model, step, mode, ...promptSize(systemText, userText) });

  if (await applyFailureMode(mode, req, res)) return;

  const payload = payloadFor(step, { systemText, userText, schema: tool?.input_schema }) || {};
  const input = mode.startsWith("badcontent") ? { broken: "[STUB] not the requested shape" } : payload;
  const usage = usageFor(systemText + userText, JSON.stringify(input));

  sendJson(res, 200, {
    id: `msg-stub-${randomUUID()}`,
    type: "message",
    role: "assistant",
    model,
    provider: "Stub",
    content: toolName
      ? [{ type: "tool_use", id: `toolu_stub_${randomUUID()}`, name: toolName, input }]
      : [{ type: "text", text: JSON.stringify(input) }],
    stop_reason: toolName ? "tool_use" : "end_turn",
    usage: {
      input_tokens: usage.prompt,
      output_tokens: usage.completion,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
      cost: usage.cost,
    },
  });
}

function handleControl(req, res, url, rawBody) {
  if (url.pathname === "/__stub/health") return sendJson(res, 200, { ok: true });
  if (url.pathname === "/__stub/requests" && req.method === "GET") return sendJson(res, 200, { requests: requestLog });
  if (url.pathname === "/__stub/access" && req.method === "GET") return sendJson(res, 200, { requests: accessLog });
  if (url.pathname === "/__stub/reset" && req.method === "POST") {
    config = initialConfig();
    requestLog = [];
    accessLog = [];
    return sendJson(res, 200, { ok: true, config });
  }
  if (url.pathname === "/__stub/config") {
    if (req.method === "GET") return sendJson(res, 200, { config });
    if (req.method !== "POST") return sendJson(res, 405, { error: "Use GET or POST." });
    const body = tryParseJson(rawBody || "{}");
    if (!body || typeof body !== "object") return sendJson(res, 400, { error: "Body must be a JSON object." });
    const next = { ...config, byModel: { ...config.byModel }, byStep: { ...config.byStep } };
    if (body.briefQuestions !== undefined) {
      if (typeof body.briefQuestions !== "boolean") return sendJson(res, 400, { error: "briefQuestions must be true or false." });
      next.briefQuestions = body.briefQuestions;
    }
    if (body.compareAgreement !== undefined) {
      const value = body.compareAgreement;
      if (value !== null && (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1)) {
        return sendJson(res, 400, { error: "compareAgreement must be a number from 0 to 1 or null." });
      }
      next.compareAgreement = value;
    }
    if (body.compareCriticality !== undefined) {
      const value = body.compareCriticality;
      if (value !== null && !["critical", "important", "optional"].includes(value)) {
        return sendJson(res, 400, { error: "compareCriticality must be critical, important, optional or null." });
      }
      next.compareCriticality = value;
    }
    if (body.default !== undefined) {
      if (!validMode(body.default)) return sendJson(res, 400, { error: `Unknown mode: ${body.default}` });
      next.default = body.default;
    }
    for (const [field, keys] of [["byModel", null], ["byStep", STEPS]]) {
      if (body[field] === undefined) continue;
      if (typeof body[field] !== "object" || body[field] === null) return sendJson(res, 400, { error: `${field} must be an object.` });
      for (const [key, mode] of Object.entries(body[field])) {
        if (keys && !keys.includes(key)) return sendJson(res, 400, { error: `Unknown step: ${key}` });
        if (mode === null) delete next[field][key];
        else if (!validMode(mode)) return sendJson(res, 400, { error: `Unknown mode: ${mode}` });
        else next[field][key] = mode;
      }
    }
    config = next;
    return sendJson(res, 200, { ok: true, config });
  }
  return sendJson(res, 404, { error: "Unknown control endpoint." });
}

export function createStubServer() {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
      const rawBody = req.method === "POST" ? await readBody(req) : "";

      if (url.pathname.startsWith("/__stub/")) return handleControl(req, res, url, rawBody);

      logAccess(req, url.pathname);
      const behaviour = keyBehaviour(req);

      // byok: GET /api/v1/key (current OpenRouter endpoint for the key's limit and usage).
      if (req.method === "GET" && url.pathname.endsWith("/key") && !url.pathname.endsWith("/auth/key")) {
        if (behaviour === "down") return sendJson(res, 503, { error: { code: 503, message: "[STUB] Service unavailable" } });
        if (sendKeyError(res, behaviour === "nocredit" ? "ok" : behaviour)) return;
        if (behaviour === "nocredit") {
          return sendJson(res, 200, { data: { label: "stub-key", usage: 5, limit: 5, limit_remaining: 0, is_free_tier: false } });
        }
        return sendJson(res, 200, { data: { label: "stub-key", usage: 1.25, limit: 100, limit_remaining: 98.75, is_free_tier: false } });
      }
      if (req.method === "POST" && (url.pathname.endsWith("/chat/completions") || url.pathname.endsWith("/messages"))) {
        if (sendKeyError(res, behaviour)) return;
      }

      if (req.method === "POST" && url.pathname.endsWith("/chat/completions")) {
        const body = tryParseJson(rawBody);
        if (!body) return sendJson(res, 400, { error: { code: 400, message: "[STUB] Request body is not JSON." } });
        return await handleChatCompletions(req, res, body);
      }
      if (req.method === "POST" && url.pathname.endsWith("/messages")) {
        const body = tryParseJson(rawBody);
        if (!body) return sendJson(res, 400, { error: { code: 400, message: "[STUB] Request body is not JSON." } });
        return await handleMessages(req, res, body);
      }
      if (req.method === "GET" && url.pathname.endsWith("/auth/key")) {
        return sendJson(res, 200, { data: { label: "stub-key", usage: 1.25, limit: 100, limit_remaining: 98.75, is_free_tier: false } });
      }
      if (req.method === "GET" && url.pathname.endsWith("/credits")) {
        return sendJson(res, 200, { data: { total_credits: 100, total_usage: 1.25 } });
      }
      if (req.method === "GET" && url.pathname.endsWith("/models")) {
        const ids = [...new Set(requestLog.map((entry) => entry.model))];
        return sendJson(res, 200, { data: ids.map((id) => ({ id, name: id })) });
      }
      if (req.method === "GET" && url.pathname.endsWith("/generation")) {
        return sendJson(res, 200, { data: { id: url.searchParams.get("id"), total_cost: 0.0001, provider_name: "Stub" } });
      }
      return sendJson(res, 404, { error: { code: 404, message: `[STUB] No route for ${req.method} ${url.pathname}` } });
    } catch (error) {
      if (!res.headersSent) sendJson(res, 500, { error: { code: 500, message: `[STUB] ${error instanceof Error ? error.message : String(error)}` } });
    }
  });
}

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  createStubServer().listen(PORT, HOST, () => {
    console.log(`[stub-openrouter] listening on http://${HOST}:${PORT} (default mode: ${config.default})`);
  });
}
