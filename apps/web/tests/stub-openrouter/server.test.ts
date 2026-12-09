import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createStubServer, STUB_BRIEF_QUESTIONS } from "./server.mjs";

let server: Server;
let base: string;

beforeAll(async () => {
  server = createStubServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(async () => {
  await fetch(`${base}/__stub/reset`, { method: "POST" });
});

function chat(system: string, user: string, model = "openai/gpt-5.6-sol-pro", headers: Record<string, string> = {}) {
  return fetch(`${base}/api/v1/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    }),
  });
}

const ROUND_ONE_SYSTEM = "You are Chief Critic, one of five mandatory independent roles in MY AI Council.\n\nThis is Round 1.";

describe("stub OpenRouter", () => {
  it("answers a Round 1 chat request with a RoleDecision JSON and usage.cost", async () => {
    const res = await chat(ROUND_ONE_SYSTEM, "Council type: architecture\n\nChallenge:\nMove to microservices?");
    expect(res.status).toBe(200);
    const data = await res.json();
    const decision = JSON.parse(data.choices[0].message.content);
    expect(Object.keys(decision)).toEqual(
      expect.arrayContaining(["summary", "recommendation", "risks", "confidence", "nextActions"]),
    );
    expect(decision.summary).toContain("Chief Critic");
    expect(data.usage.cost).toBeGreaterThan(0);
    expect(data.usage.total_tokens).toBe(data.usage.prompt_tokens + data.usage.completion_tokens);
  });

  it("answers the Messages API with a tool_use block for Claude", async () => {
    const res = await fetch(`${base}/api/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "anthropic/claude-opus-5",
        system: "You are Chief Architect in Round 2 of MY AI Council.",
        messages: [{ role: "user", content: JSON.stringify({ role: { name: "Chief Architect" } }) }],
        tools: [{ name: "submit_round_two", input_schema: {} }],
        tool_choice: { type: "tool", name: "submit_round_two" },
      }),
    });
    const data = await res.json();
    expect(data.content[0]).toMatchObject({ type: "tool_use", name: "submit_round_two" });
    expect(data.content[0].input.stance).toBe("partially_revise");
    expect(data.usage.cost).toBeGreaterThan(0);
  });

  it("switches modes by the x-stub-mode header", async () => {
    expect((await chat(ROUND_ONE_SYSTEM, "x", undefined, { "x-stub-mode": "error429" })).status).toBe(429);
    expect((await chat(ROUND_ONE_SYSTEM, "x", undefined, { "x-stub-mode": "error500" })).status).toBe(500);
    const bad = await chat(ROUND_ONE_SYSTEM, "x", undefined, { "x-stub-mode": "badjson" });
    const badText = await bad.text();
    expect(() => JSON.parse(badText)).toThrow();
    await expect(chat(ROUND_ONE_SYSTEM, "x", undefined, { "x-stub-mode": "drop" })).rejects.toThrow();
    const started = Date.now();
    await chat(ROUND_ONE_SYSTEM, "x", undefined, { "x-stub-mode": "slow:300" });
    expect(Date.now() - started).toBeGreaterThanOrEqual(280);
  });

  it("fails one model via /__stub/config and logs every request", async () => {
    const cfg = await fetch(`${base}/__stub/config`, {
      method: "POST",
      body: JSON.stringify({ default: "ok", byModel: { "z-ai/glm-5.2": "error500" } }),
    });
    expect(cfg.status).toBe(200);
    expect((await chat(ROUND_ONE_SYSTEM, "x", "z-ai/glm-5.2")).status).toBe(500);
    expect((await chat(ROUND_ONE_SYSTEM, "x", "moonshotai/kimi-k3")).status).toBe(200);

    const log = await (await fetch(`${base}/__stub/requests`)).json();
    expect(log.requests.map((r: { model: string; mode: string; step: string }) => [r.model, r.mode, r.step])).toEqual([
      ["z-ai/glm-5.2", "error500", "round1"],
      ["moonshotai/kimi-k3", "ok", "round1"],
    ]);

    const bad = await fetch(`${base}/__stub/config`, { method: "POST", body: JSON.stringify({ default: "nope" }) });
    expect(bad.status).toBe(400);
  });
  it("adds clarifying questions to the brief only when briefQuestions is on (release-prep)", async () => {
    const BRIEF_SYSTEM = "You are Chief Critic in the Fast Brief Council of MY AI Council.";
    const briefQuestions = async () =>
      JSON.parse((await (await chat(BRIEF_SYSTEM, "Move to microservices?")).json()).choices[0].message.content)
        .clarifyingQuestions;

    expect(await briefQuestions()).toEqual([]);

    const on = await fetch(`${base}/__stub/config`, { method: "POST", body: JSON.stringify({ briefQuestions: true }) });
    expect(on.status).toBe(200);
    expect((await on.json()).config.briefQuestions).toBe(true);
    expect(await briefQuestions()).toEqual(STUB_BRIEF_QUESTIONS);
    expect(STUB_BRIEF_QUESTIONS.length).toBeLessThanOrEqual(3);

    // other config fields keep the flag (merge), reset turns it off
    await fetch(`${base}/__stub/config`, { method: "POST", body: JSON.stringify({ byStep: { final: "slow:10" } }) });
    expect(await briefQuestions()).toEqual(STUB_BRIEF_QUESTIONS);
    await fetch(`${base}/__stub/reset`, { method: "POST" });
    expect(await briefQuestions()).toEqual([]);

    const bad = await fetch(`${base}/__stub/config`, { method: "POST", body: JSON.stringify({ briefQuestions: "yes" }) });
    expect(bad.status).toBe(400);
  });
});
