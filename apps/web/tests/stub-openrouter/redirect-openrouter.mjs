// Test-only preload: sends every server-side fetch to https://openrouter.ai/api/v1/... to the local stub.
//
// Why: lib/briefs/brief-builder.ts, lib/council/round-two.ts, lib/council/final-synthesizer.ts and
// app/api/billing/balance/route.ts hard-code "https://openrouter.ai/api/v1/..." and ignore
// OPENROUTER_BASE_URL. Without this preload, a test run would send requests (with the stub key) to the
// real OpenRouter. lib/** and app/** are not changed by the foundation task, so the redirect lives here.
//
// Active only when STUB_OPENROUTER_REDIRECT is set, e.g. http://127.0.0.1:4100/api/v1
// Loaded with:  NODE_OPTIONS=--import=<file URL of this file>   (playwright.config.ts does this).

const target = process.env.STUB_OPENROUTER_REDIRECT?.trim().replace(/\/$/, "");
const REAL_PREFIX = "https://openrouter.ai/api/v1";

if (target && typeof globalThis.fetch === "function") {
  const originalFetch = globalThis.fetch;

  const rewrite = (url) => (url.startsWith(REAL_PREFIX) ? target + url.slice(REAL_PREFIX.length) : url);

  globalThis.fetch = function stubRedirectFetch(input, init) {
    if (typeof input === "string") return originalFetch.call(this, rewrite(input), init);
    if (input instanceof URL) return originalFetch.call(this, rewrite(input.href), init);
    if (input && typeof input.url === "string" && input.url.startsWith(REAL_PREFIX)) {
      return originalFetch.call(this, new Request(rewrite(input.url), input), init);
    }
    return originalFetch.call(this, input, init);
  };
}
