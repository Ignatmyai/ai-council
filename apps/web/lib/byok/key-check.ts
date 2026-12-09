// Check of a visitor's OpenRouter key with one free request (byok).
// OpenRouter docs (openrouter.ai/docs/api-reference/limits, checked 08.12.2026):
//   GET https://openrouter.ai/api/v1/key, header "Authorization: Bearer <key>"
//   -> {data:{label, limit, limit_remaining, usage, is_free_tier, ...}}; limit = null: no limit.
// The request costs nothing. Results:
//   ok           200 with limit_remaining null (no limit) or > 0
//   invalid_key  HTTP 401 / 403 (OpenRouter did not accept the key)
//   no_credits   HTTP 402, or limit_remaining <= 0 (the key's credit limit is used up)
//   unavailable  any other status, a network error or a timeout
import { openRouterBaseUrl } from "@/lib/openrouter-base-url";

export type KeyCheckResult =
  | {
      status: "ok";
      limitRemainingUsd: number | null;
      usageUsd: number | null;
      limitUsd: number | null;
    }
  | { status: "invalid_key" | "no_credits" | "unavailable" };

type OpenRouterKeyData = {
  data?: {
    limit?: number | null;
    limit_remaining?: number | null;
    usage?: number | null;
  };
};

function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export async function fetchKeyInfo(
  apiKey: string,
  timeoutMs = 15_000,
): Promise<KeyCheckResult> {
  let response: Response;

  try {
    response = await fetch(`${openRouterBaseUrl()}/key`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return { status: "unavailable" };
  }

  if (response.status === 401 || response.status === 403) {
    return { status: "invalid_key" };
  }

  if (response.status === 402) {
    return { status: "no_credits" };
  }

  if (!response.ok) {
    return { status: "unavailable" };
  }

  let body: OpenRouterKeyData;

  try {
    body = (await response.json()) as OpenRouterKeyData;
  } catch {
    return { status: "unavailable" };
  }

  const limitRemainingUsd = finiteOrNull(body.data?.limit_remaining);

  if (limitRemainingUsd !== null && limitRemainingUsd <= 0) {
    return { status: "no_credits" };
  }

  return {
    status: "ok",
    limitRemainingUsd,
    usageUsd: finiteOrNull(body.data?.usage),
    limitUsd: finiteOrNull(body.data?.limit),
  };
}
