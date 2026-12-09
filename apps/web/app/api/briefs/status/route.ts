import { NextResponse } from "next/server";

import { readCachedBriefByKey } from "@/lib/briefs/brief-builder";
import { readProgressByKey } from "@/lib/briefs/progress-store";
import { withVisitorKey } from "@/lib/byok/route";

export const runtime = "nodejs";

const HEX64 = /^[a-f0-9]{64}$/;

export const GET = withVisitorKey(async function GET(request: Request) {
  const url = new URL(request.url);
  const key = url.searchParams.get("key");

  if (typeof key !== "string" || !HEX64.test(key)) {
    return NextResponse.json(
      { error: "key query param must be a 64-char hex sha256 hash." },
      { status: 400 },
    );
  }

  try {
    const cached = await readCachedBriefByKey(key);
    if (cached) {
      return NextResponse.json({ status: "ready", result: cached });
    }
  } catch (error) {
    console.warn("Brief status cache read failed:", error);
  }

  const progress = await readProgressByKey(key);
  if (progress) {
    return NextResponse.json({ status: "in_progress", progress });
  }

  return NextResponse.json({ status: "not_found" });
});
