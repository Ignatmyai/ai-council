import { NextResponse } from "next/server";

import { fetchKeyInfo } from "@/lib/byok/key-check";
import { isByokMode } from "@/lib/byok/mode";
import { keyRequiredResponse, readVisitorKey } from "@/lib/byok/route";

// Check of the visitor's key before the first council (byok): one free GET /key at
// OpenRouter with the visitor's key. Only in byok mode; the key is not stored anywhere.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isByokMode()) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }

  const apiKey = readVisitorKey(request);

  if (!apiKey) {
    return keyRequiredResponse();
  }

  const result = await fetchKeyInfo(apiKey);

  if (result.status === "ok") {
    return NextResponse.json({
      ok: true,
      limitRemainingUsd: result.limitRemainingUsd,
      usageUsd: result.usageUsd,
      limitUsd: result.limitUsd,
    });
  }

  if (result.status === "invalid_key") {
    return NextResponse.json(
      { error: "OpenRouter не принял ключ.", errorCode: "invalid_key" },
      { status: 401 },
    );
  }

  if (result.status === "no_credits") {
    return NextResponse.json(
      { error: "На ключе нет денег или исчерпан его лимит.", errorCode: "no_credits" },
      { status: 402 },
    );
  }

  return NextResponse.json(
    { error: "OpenRouter сейчас недоступен.", errorCode: "service_unavailable" },
    { status: 502 },
  );
}
