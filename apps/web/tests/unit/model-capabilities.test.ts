import { describe, expect, it } from "vitest";

import { BRIEF_CACHE_VERSION, briefCacheKey } from "@/lib/briefs/cache-key";
import {
  fallbackModelFor,
  getModelCapabilities,
  isClaudeNativeMessages,
  supportsJsonSchema,
  timeoutForModel,
} from "@/lib/council/model-capabilities";

describe("model capabilities table", () => {
  it("routes Claude through the Messages API and others through chat completions", () => {
    expect(isClaudeNativeMessages("anthropic/claude-opus-5")).toBe(true);
    expect(isClaudeNativeMessages("openai/gpt-5.6-sol-pro")).toBe(false);
  });

  it("knows which models ignore json_schema", () => {
    expect(supportsJsonSchema("moonshotai/kimi-k3")).toBe(false);
    expect(supportsJsonSchema("z-ai/glm-5.2")).toBe(false);
    expect(supportsJsonSchema("google/gemini-3.1-pro-preview")).toBe(true);
  });

  it("falls back to safe defaults for an unknown model", () => {
    expect(getModelCapabilities("unknown/model")).toEqual({
      supportsJsonSchema: false,
      privacyMode: "zdr",
      timeoutMs: 90_000,
      useNativeAnthropicMessages: false,
      fallbackModel: null,
    });
    expect(timeoutForModel("unknown/model")).toBe(90_000);
    expect(fallbackModelFor("unknown/model")).toBeNull();
  });
});

describe("brief cache key", () => {
  it("is a stable sha256 hex that depends on the text and the cache version", () => {
    const key = briefCacheKey("Should we move to microservices?");
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(briefCacheKey("Should we move to microservices?")).toBe(key);
    expect(briefCacheKey("Should we stay on the monolith?")).not.toBe(key);
    expect(BRIEF_CACHE_VERSION).toBe("brief-builder-v1");
  });
});
