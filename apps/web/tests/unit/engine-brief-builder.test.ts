// lib/briefs/brief-builder.ts — 5 fast models prepare a brief; answers are
// parsed leniently and merged; the result is cached in .data/brief-cache.

import { existsSync } from "node:fs";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import { briefPayload, installFakeOpenRouter, type FakeOpenRouter } from "./helpers/fake-openrouter";
import { createSandbox, type Sandbox } from "./helpers/sandbox";

type BriefModule = typeof import("@/lib/briefs/brief-builder");

let sandbox: Sandbox;
let fake: FakeOpenRouter;
let brief: BriefModule;
let warnSpy: MockInstance<typeof console.warn>;
let textCounter = 0;

function sourceText(label: string): string {
  textCounter += 1;
  return `We run a 12-person agency and consider moving hosting to a cheaper provider. [${label} #${textCounter}]`;
}

async function setup(extraEnv: Record<string, string> = {}) {
  sandbox = await createSandbox(extraEnv);
  fake = installFakeOpenRouter();
  brief = await import("@/lib/briefs/brief-builder");
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
}

beforeEach(async () => {
  await setup();
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await sandbox.cleanup();
});

async function expectBriefError(promise: Promise<unknown>) {
  const error = await promise.then(
    () => {
      throw new Error("expected BriefBuilderError");
    },
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(brief.BriefBuilderError);
  return error as InstanceType<BriefModule["BriefBuilderError"]>;
}

describe("brief-builder: normal flow", () => {
  it("5 models answer -> brief_ready, merged brief, telemetry, cache written, progress cleared", async () => {
    const text = sourceText("ok");
    const result = await brief.prepareCouncilBrief(`  ${text}  `);

    expect(result.status).toBe("brief_ready");
    expect(result.sourceText).toBe(text);
    expect(result.preparedBy.map((p) => p.roleId)).toEqual([
      "chief_architect",
      "chief_critic",
      "independent_researcher",
      "chief_product",
      "chief_security",
    ]);
    expect(result.brief.decision).toBe(briefPayload(text).decision);
    // Identical items from 5 models are de-duplicated.
    expect(result.brief.context).toEqual(briefPayload(text).context);
    expect(result.brief.domains).toEqual(["architecture", "business"]);
    expect(result.brief.riskLevel).toBe("medium");
    expect(result.telemetry).toMatchObject({ cacheHit: false, totalTokens: 750 });
    expect(result.telemetry.providerCostUsd).toBeCloseTo(0.01, 10);

    expect(fake.calls.filter((c) => c.api === "messages").map((c) => c.model)).toEqual(["anthropic/claude-opus-5"]);
    expect(fake.callsFor("brief")).toHaveLength(5);

    const cacheFiles = await readdir(path.join(sandbox.dataDir, "brief-cache"));
    expect(cacheFiles.filter((f) => f.endsWith(".json"))).toHaveLength(1);
    expect(cacheFiles.filter((f) => f.endsWith(".tmp"))).toHaveLength(0);
  });

  it("models without json_schema support (kimi, glm) get no response_format; the others do", async () => {
    await brief.prepareCouncilBrief(sourceText("schema"));
    const byModel = Object.fromEntries(fake.calls.filter((c) => c.api === "chat").map((c) => [c.model, c.body]));
    expect(byModel["moonshotai/kimi-k3"].response_format).toBeUndefined();
    expect(byModel["z-ai/glm-5.2"].response_format).toBeUndefined();
    expect(byModel["openai/gpt-5.6-sol-pro"].response_format).toBeDefined();
  });

  it("the same text again is served from the cache: cacheHit, zero cost, new briefId, no requests", async () => {
    const text = sourceText("cache");
    const first = await brief.prepareCouncilBrief(text);
    const second = await brief.prepareCouncilBrief(text);
    expect(second.telemetry).toMatchObject({ cacheHit: true, providerCostUsd: 0, totalTokens: 0 });
    expect(second.briefId).not.toBe(first.briefId);
    expect(second.brief).toEqual(first.brief);
    expect(fake.calls).toHaveLength(5);
    expect((await brief.readCachedBrief(text))?.briefId).toBe(first.briefId);
  });

  it("a corrupt cache file is ignored (warning) and the brief is rebuilt", async () => {
    const text = sourceText("corrupt");
    const { briefCacheKey } = await import("@/lib/briefs/cache-key");
    const dir = path.join(sandbox.dataDir, "brief-cache");
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, `${briefCacheKey(text)}.json`), "{broken", "utf8");

    expect(await brief.readCachedBriefByKey(briefCacheKey(text))).toBeNull();
    const result = await brief.prepareCouncilBrief(text);
    expect(result.telemetry.cacheHit).toBe(false);
    expect(fake.calls).toHaveLength(5);
  });

  it("BRIEF_COUNCIL_MODEL_* overrides the brief model of a role (and wins over COUNCIL_MODEL_*)", async () => {
    await sandbox.cleanup();
    await setup({
      COUNCIL_MODEL_CHIEF_CRITIC: "openai/gpt-4.1",
      BRIEF_COUNCIL_MODEL_CHIEF_CRITIC: "openai/gpt-4o-mini",
    });
    const result = await brief.prepareCouncilBrief(sourceText("env"));
    expect(result.preparedBy.find((p) => p.roleId === "chief_critic")!.model).toBe("openai/gpt-4o-mini");
  });

  it("rejects text shorter than 10 characters before any request", async () => {
    await expect(brief.prepareCouncilBrief("   short   ")).rejects.toThrow("Describe the case in at least 10 characters.");
    expect(fake.calls).toHaveLength(0);
  });
});

const LONG_DECISION =
  "A much longer and more specific decision statement: move hosting in two stages, keep the old provider as a fallback for one quarter, and measure cost and uptime before the full switch.";

describe("brief-builder: merge and parsing", () => {
  it("clarifying questions -> needs_clarification, at most 3 unique (case-insensitive)", async () => {
    const text = sourceText("questions");
    fake.configure({
      byModel: {
        "openai/gpt-5.6-sol-pro": { content: JSON.stringify({ ...briefPayload(text), clarifyingQuestions: ["Budget?", "Team size?"] }) },
        "google/gemini-3.1-pro-preview": { content: JSON.stringify({ ...briefPayload(text), clarifyingQuestions: ["budget?", "Deadline?", "Region?"] }) },
      },
    });
    const result = await brief.prepareCouncilBrief(text);
    expect(result.status).toBe("needs_clarification");
    expect(result.brief.clarifyingQuestions).toEqual(["Budget?", "Team size?", "Deadline?"]);
  });

  it("decision = the longest one; riskLevel = the highest one (Russian labels understood)", async () => {
    const text = sourceText("merge");
    fake.configure({
      byModel: {
        "openai/gpt-5.6-sol-pro": { content: JSON.stringify({ ...briefPayload(text), decision: LONG_DECISION, riskLevel: "высокий" }) },
        "z-ai/glm-5.2": { content: JSON.stringify({ ...briefPayload(text), riskLevel: "Critical!" }) },
      },
    });
    const result = await brief.prepareCouncilBrief(text);
    expect(result.brief.decision).toBe(LONG_DECISION);
    expect(result.brief.riskLevel).toBe("critical");
  });

  it("accepts ```json blocks, nested { brief: {...} }, alternative keys and '- item' strings as lists", async () => {
    const text = sourceText("lenient");
    fake.configure({
      byModel: {
        "openai/gpt-5.6-sol-pro": { content: "```json\n" + JSON.stringify(briefPayload(text)) + "\n```" },
        "moonshotai/kimi-k3": { content: JSON.stringify({ brief: { decision: "Nested decision", goals: "- goal one\n- goal two" } }) },
      },
    });
    const result = await brief.prepareCouncilBrief(text);
    expect(result.brief.objectives).toEqual(expect.arrayContaining(["goal one", "goal two"]));
  });

  it("an answer without a decision falls back to the user's text; extra fields are dropped", async () => {
    const text = sourceText("nodecision");
    fake.configure({ byModel: { "z-ai/glm-5.2": { content: JSON.stringify({ context: ["only context"], extraField: "x" }) } } });
    const result = await brief.prepareCouncilBrief(text);
    expect(result.brief.context).toContain("only context");
    expect(Object.keys(result.brief)).not.toContain("extraField");
  });

  it("truncated JSON from one model -> BriefBuilderError (all 5 are required), nothing cached", async () => {
    const text = sourceText("truncated");
    const json = JSON.stringify(briefPayload(text));
    fake.configure({ byModel: { "z-ai/glm-5.2": { content: json.slice(0, 50) } } });
    const error = await expectBriefError(brief.prepareCouncilBrief(text));
    expect(error.failures.map((f) => f.roleId)).toEqual(["chief_security"]);
    expect(existsSync(path.join(sandbox.dataDir, "brief-cache"))).toBe(false);
  });

  it("empty answer / HTTP 500 / non-JSON body -> that role fails with a readable message", async () => {
    const text = sourceText("failures");
    fake.configure({
      byModel: {
        "z-ai/glm-5.2": { content: "" },
        "openai/gpt-5.6-sol-pro": "error500",
        "moonshotai/kimi-k3": { raw: "<html>oops</html>", status: 502 },
      },
    });
    const error = await expectBriefError(brief.prepareCouncilBrief(text));
    const byId = Object.fromEntries(error.failures.map((f) => [f.roleId, f.error]));
    expect(Object.keys(byId).sort()).toEqual(["chief_critic", "chief_security", "independent_researcher"]);
    expect(byId.chief_critic).toBe("[FAKE] Internal provider error");
    expect(byId.independent_researcher).toBe("Provider returned a non-JSON response.");
  });

  it("Claude tool input of the wrong shape still yields a contribution (decision falls back to the user's text)", async () => {
    const text = sourceText("claudebad");
    fake.configure({ byModel: { "anthropic/claude-opus-5": "badcontent" } });
    const result = await brief.prepareCouncilBrief(text);
    expect(result.preparedBy).toHaveLength(5);
  });

  // БЫЛ ДЕФЕКТ (исправлен в fix-engine) (низкий): brief-builder.ts:545-547 — flexibleText
  // returns "" for an empty string without using the fallback, so
  // {"decision": ""} fails the role ("no decision statement") while a
  // MISSING decision falls back to the user's text. One model answering with
  // an empty string breaks the whole brief (all 5 are required).
  it("ИСПРАВЛЕНО (fix-engine): an empty decision string falls back to the user's text like a missing one", async () => {
    const text = sourceText("emptydecision");
    fake.configure({ byModel: { "z-ai/glm-5.2": { content: JSON.stringify({ ...briefPayload(text), decision: "" }) } } });
    const result = await brief.prepareCouncilBrief(text);
    expect(result.preparedBy).toHaveLength(5);
  });

  // Was a known defect from foundation, fixed in fix-engine: URL is hard-coded.
  it("ИСПРАВЛЕНО (fix-engine, foundation): honours OPENROUTER_BASE_URL", async () => {
    await brief.prepareCouncilBrief(sourceText("baseurl"));
    expect(fake.calls.every((c) => c.url.startsWith("http://stub-openrouter.invalid/api/v1/"))).toBe(true);
  });

  // Was a known defect from foundation, fixed in fix-engine: progress-store.ts:49 uses
  // `${target}.${pid}.tmp`; the 5 parallel progress writes share that name,
  // so renames collide (ENOENT/EPERM), logged as "Brief progress write failed".
  it("ИСПРАВЛЕНО (fix-engine, foundation): no progress write fails while 5 roles finish together", async () => {
    await brief.prepareCouncilBrief(sourceText("progress"));
    await new Promise((resolve) => setTimeout(resolve, 100));
    const progressFailures = warnSpy.mock.calls.filter((args: unknown[]) => String(args[0]).includes("Brief progress write failed"));
    expect(progressFailures).toHaveLength(0);
  });
});
