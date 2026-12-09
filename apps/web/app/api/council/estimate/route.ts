import { NextResponse } from "next/server";

import { listCases } from "@/lib/cases/case-store";
import {
  DEFAULT_COUNCIL_ESTIMATE,
  estimateFromCases,
} from "@/lib/cases/run-estimate";
import { withVisitorKey } from "@/lib/byok/route";

// Time and cost estimate of one council before it is started (cost-fast):
// average of past completed runs, or the fixed estimate without history.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withVisitorKey(async function GET() {
  try {
    const cases = await listCases();

    return NextResponse.json(estimateFromCases(cases));
  } catch (error) {
    console.warn("Council estimate failed:", error);

    return NextResponse.json({
      source: "default",
      runs: 0,
      ...DEFAULT_COUNCIL_ESTIMATE,
    });
  }
});
