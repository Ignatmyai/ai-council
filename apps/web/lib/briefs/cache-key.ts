import { createHash } from "node:crypto";

export const BRIEF_CACHE_VERSION = "brief-builder-v1";

export function briefCacheKey(sourceText: string): string {
  return createHash("sha256")
    .update([BRIEF_CACHE_VERSION, sourceText].join("\n"))
    .digest("hex");
}
