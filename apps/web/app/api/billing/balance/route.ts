import { NextResponse } from "next/server";

import { isByokMode } from "@/lib/byok/mode";
import { withVisitorKey } from "@/lib/byok/route";
import { openRouterApiKey } from "@/lib/byok/visitor-context";
import { openRouterBaseUrl } from "@/lib/openrouter-base-url";

export const runtime = "nodejs";

type OpenRouterKeyResponse = {
  data?: {
    label?: string;
    usage?: number;
    limit?: number | null;
    limit_remaining?: number | null;
    is_free_tier?: boolean;
  };
};

// byok: in byok mode the route needs the visitor's key (withVisitorKey) and shows the remaining
// limit of THAT key (GET /key); the owner's key and balance are never read there.
export const GET = withVisitorKey(async function GET() {
  const apiKey = openRouterApiKey();
  const byok = isByokMode();

  if (!apiKey) {
    return NextResponse.json(
      { error: "OpenRouter API key not configured." },
      { status: 500 },
    );
  }

  try {
    const res = await fetch(`${openRouterBaseUrl()}${byok ? "/key" : "/auth/key"}`, {
      headers: {
        Authorization: "Bearer " + apiKey,
      },
      cache: "no-store",
    });

    if (!res.ok) {
      return NextResponse.json(
        { error: "OpenRouter balance request failed with status " + res.status },
        { status: 502 },
      );
    }

    const data = (await res.json()) as OpenRouterKeyResponse;
    const usage = data.data?.usage ?? null;
    const limit = data.data?.limit ?? null;
    const keyRemaining = data.data?.limit_remaining;
    const remaining =
      byok && typeof keyRemaining === "number"
        ? Math.max(0, keyRemaining)
        : limit !== null && usage !== null ? Math.max(0, limit - usage) : null;

    return NextResponse.json({
      usageUsd: usage,
      limitUsd: limit,
      remainingUsd: remaining,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json(
      { error: "Could not reach OpenRouter: " + msg },
      { status: 502 },
    );
  }
});
