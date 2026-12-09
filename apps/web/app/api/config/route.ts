import { NextResponse } from "next/server";

import { councilMode } from "@/lib/byok/mode";

// Server mode for the browser (byok): read from COUNCIL_MODE at request time, so no rebuild
// is needed to switch it. Never calls OpenRouter.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(
    { mode: councilMode() },
    { headers: { "cache-control": "no-store" } },
  );
}
