// Single source of truth for per-model quirks across Brief Builder,
// Round 1, and Round 2. Before this file, four independent checks
// (json_schema support, ZDR/no_collection routing, per-model timeout,
// native-Anthropic-Messages-API dispatch) were copy-pasted across
// brief-builder.ts, round-one.ts, and round-two.ts -- adding a new
// model meant hunting down and editing three or four files, and it was
// easy to update one and forget another (this happened in practice:
// round-one.ts and round-two.ts never got a json_schema check at all).
//
// Add a new model by adding one entry here. Everything else reads
// from this table.

export type PrivacyMode = "zdr" | "no_collection_alpha";

export type ModelCapabilities = {
  // Whether the OpenRouter request may include response_format:
  // json_schema + provider.require_parameters. Some models (kimi-k3,
  // glm-5.2) either ignore json_schema and return plain text/markdown,
  // or reject require_parameters outright -- sending it to them causes
  // JSON.parse failures downstream ("Unexpected token '#'" etc).
  supportsJsonSchema: boolean;

  // Which OpenRouter data-retention mode this model can be routed
  // through. Not all models support Zero Data Retention (zdr) -- for
  // those OpenRouter returns "No endpoints found matching your data
  // policy". no_collection_alpha is the fallback for models that
  // reject strict ZDR.
  privacyMode: PrivacyMode;

  // Per-call timeout in milliseconds before aborting and retrying.
  // Reasoning-heavy models (gpt-5.6-sol-pro, kimi-k3) need more room
  // than fast models.
  timeoutMs: number;

  // Whether this model must be called through Anthropic's native
  // Messages API (api.anthropic.com) instead of OpenRouter's
  // OpenAI-compatible chat completions endpoint. Currently only
  // Claude models called directly (not via OpenRouter) need this.
  useNativeAnthropicMessages: boolean;

  // Model to retry with if this one fails or times out on its first
  // attempt. Chosen to keep the same rough capability tier (same
  // provider family where possible) rather than always falling back to
  // the cheapest option -- a fallback exists to finish the run, not to
  // silently downgrade quality without anyone knowing.
  fallbackModel: string | null;
};

const DEFAULT_CAPABILITIES: ModelCapabilities = {
  supportsJsonSchema: false,
  privacyMode: "zdr",
  timeoutMs: 90_000,
  useNativeAnthropicMessages: false,
  fallbackModel: null,
};

// One row per model actually used anywhere in Council. Anything not
// listed here falls back to DEFAULT_CAPABILITIES (safe defaults: no
// json_schema, strict ZDR, 90s timeout, OpenRouter dispatch) -- so an
// unlisted model degrades gracefully instead of crashing, but you
// should add a real entry for any model you intend to use regularly.
const MODEL_TABLE: Record<string, ModelCapabilities> = {
  "anthropic/claude-opus-5": {
    supportsJsonSchema: true,
    privacyMode: "zdr",
    timeoutMs: 90_000,
    useNativeAnthropicMessages: true,
    fallbackModel: "openai/gpt-4.1",
  },
  "openai/gpt-5.6-sol-pro": {
    supportsJsonSchema: true,
    privacyMode: "no_collection_alpha",
    timeoutMs: 150_000,
    useNativeAnthropicMessages: false,
    fallbackModel: "openai/gpt-4o",
  },
  "openai/gpt-4o": {
    supportsJsonSchema: true,
    privacyMode: "no_collection_alpha",
    timeoutMs: 90_000,
    useNativeAnthropicMessages: false,
    fallbackModel: "openai/gpt-4o-mini",
  },
  "openai/gpt-4o-mini": {
    supportsJsonSchema: true,
    privacyMode: "no_collection_alpha",
    timeoutMs: 60_000,
    useNativeAnthropicMessages: false,
    fallbackModel: null,
  },
  "openai/gpt-4.1": {
    supportsJsonSchema: true,
    privacyMode: "no_collection_alpha",
    timeoutMs: 90_000,
    useNativeAnthropicMessages: false,
    fallbackModel: "openai/gpt-4.1-mini",
  },
  "openai/gpt-4.1-mini": {
    supportsJsonSchema: true,
    privacyMode: "no_collection_alpha",
    timeoutMs: 60_000,
    useNativeAnthropicMessages: false,
    fallbackModel: null,
  },
  "openai/o4-mini": {
    supportsJsonSchema: true,
    privacyMode: "no_collection_alpha",
    timeoutMs: 90_000,
    useNativeAnthropicMessages: false,
    fallbackModel: null,
  },
  "google/gemini-3.1-pro-preview": {
    supportsJsonSchema: true,
    privacyMode: "zdr",
    timeoutMs: 90_000,
    useNativeAnthropicMessages: false,
    fallbackModel: "google/gemini-2.5-pro",
  },
  "google/gemini-2.5-pro": {
    supportsJsonSchema: true,
    privacyMode: "zdr",
    timeoutMs: 90_000,
    useNativeAnthropicMessages: false,
    fallbackModel: "google/gemini-2.5-flash",
  },
  "google/gemini-2.5-flash": {
    supportsJsonSchema: true,
    privacyMode: "zdr",
    timeoutMs: 60_000,
    useNativeAnthropicMessages: false,
    fallbackModel: null,
  },
  "moonshotai/kimi-k3": {
    // Verified in production: returns plain text/markdown when asked
    // for json_schema, sometimes truncated mid-JSON under load
    // ("Unterminated string in JSON at position ..."). Needs longer
    // timeout -- this is a heavy reasoning model.
    supportsJsonSchema: false,
    privacyMode: "zdr",
    timeoutMs: 150_000,
    useNativeAnthropicMessages: false,
    fallbackModel: "google/gemini-2.5-pro",
  },
  "z-ai/glm-5.2": {
    // Verified in production: with json_schema forced, sometimes
    // returns markdown headers ("# Архитект...") instead of the
    // requested JSON shape.
    supportsJsonSchema: false,
    privacyMode: "zdr",
    timeoutMs: 90_000,
    useNativeAnthropicMessages: false,
    fallbackModel: "google/gemini-2.5-flash",
  },
};

export function getModelCapabilities(model: string): ModelCapabilities {
  return MODEL_TABLE[model] ?? DEFAULT_CAPABILITIES;
}

export function supportsJsonSchema(model: string): boolean {
  return getModelCapabilities(model).supportsJsonSchema;
}

export function privacyModeForModel(model: string): PrivacyMode {
  return getModelCapabilities(model).privacyMode;
}

export function timeoutForModel(model: string): number {
  return getModelCapabilities(model).timeoutMs;
}

export function isClaudeNativeMessages(model: string): boolean {
  return getModelCapabilities(model).useNativeAnthropicMessages;
}

export function fallbackModelFor(model: string): string | null {
  return getModelCapabilities(model).fallbackModel;
}
