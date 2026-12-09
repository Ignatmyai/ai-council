// Recover a prepared brief from the server cache (moved 1:1 from app/page.tsx).
import type { BriefBuilderResult } from "@/components/council/types";

async function briefCacheKeyBrowser(sourceText: string): Promise<string> {
  const data = new TextEncoder().encode(
    ["brief-builder-v1", sourceText].join("\n"),
  );
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function tryRecoverBriefFromCache(
  sourceText: string,
): Promise<BriefBuilderResult | null> {
  try {
    const key = await briefCacheKeyBrowser(sourceText);
    const res = await fetch(`/api/briefs/status?key=${key}`);
    if (!res.ok) return null;
    const payload = await res.json();
    if (payload.status === "ready" && payload.result) {
      return payload.result as BriefBuilderResult;
    }
    return null;
  } catch {
    return null;
  }
}
