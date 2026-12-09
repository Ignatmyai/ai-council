// Next 16 Proxy (formerly middleware), abuse-guard: body size and rate limits for /api/**.
// Settings: lib/abuse/config.ts (environment variables), docs/TESTING.md.
import type { NextRequest } from "next/server";

import { checkApiRequest } from "@/lib/abuse/guard";

export function proxy(request: NextRequest) {
  return checkApiRequest(request) ?? undefined;
}

export const config = {
  matcher: "/api/:path*",
};
