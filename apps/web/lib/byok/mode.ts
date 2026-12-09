// Server mode (byok). Read on every call from the server environment, so switching
// COUNCIL_MODE needs a restart of the process, not a rebuild.
//   owner (default): the owner's OPENROUTER_API_KEY, shared .data — everything as before.
//   byok: every visitor brings their own OpenRouter key (header x-openrouter-key); the owner's
//         key is never used; engine data lives in a per-visitor space (lib/byok/visitor-space.ts).
export type CouncilMode = "owner" | "byok";

export function councilMode(): CouncilMode {
  return process.env.COUNCIL_MODE?.trim().toLowerCase() === "byok"
    ? "byok"
    : "owner";
}

export function isByokMode(): boolean {
  return councilMode() === "byok";
}

// Request header with the visitor's key (set by components/byok/byok-client.tsx).
export const VISITOR_KEY_HEADER = "x-openrouter-key";
