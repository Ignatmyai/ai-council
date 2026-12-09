// One place for the OpenRouter base URL (fix-engine).
// Same rule Round 1 and the comparator already used inline:
// OPENROUTER_BASE_URL if set, otherwise the public OpenRouter API.
// Production (no OPENROUTER_BASE_URL) keeps calling https://openrouter.ai/api/v1.
export function openRouterBaseUrl(): string {
  return (
    process.env.OPENROUTER_BASE_URL ||
    "https://openrouter.ai/api/v1"
  ).replace(/\/$/, "");
}
