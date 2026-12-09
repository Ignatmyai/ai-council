// Abuse guard settings (abuse-guard). Everything comes from environment variables and has a
// default that keeps normal work (and the e2e run from 127.0.0.1) inside the limits. Measured on the
// full e2e run (70 tests, 3.7 min, fresh server = fresh counters): 412 /api requests, 164 expensive,
// peak 268 /api and 113 expensive per minute. Hence long windows with totals well above the whole run.
// Recommended values for the live server behind nginx: docs/TESTING.md ("Abuse guard").

export type WindowLimit = {
  // Requests allowed per address inside one sliding window.
  limit: number;
  windowMs: number;
};

export type AbuseConfig = {
  enabled: boolean;
  trustProxy: boolean;
  api: WindowLimit;
  expensive: WindowLimit;
  keyCheck: WindowLimit;
  // Exact API paths whose POST starts paid model work (brief, Round 1, comparison, Round 2, final, retries).
  expensivePaths: string[];
  // Path prefixes of the key check endpoint(s) (BYOK mode).
  keyCheckPrefixes: string[];
  // Councils (expensive requests) running at the same time from one address.
  maxConcurrent: number;
  maxBodyBytes: number;
  maxQuestionChars: number;
  // Prepared council text in /api/council: question + brief + clarifying answers.
  maxChallengeChars: number;
  // Ceiling for one expensive request; 0 = off.
  routeTimeoutMs: number;
};

export const DEFAULT_EXPENSIVE_PATHS = [
  "/api/briefs/prepare",
  "/api/council",
  "/api/council/compare",
  "/api/council/round-two",
  "/api/council/round-two/retry",
  "/api/council/finalize",
  "/api/council/executions/retry",
];

export const DEFAULT_KEY_CHECK_PREFIXES = ["/api/key", "/api/byok"];

type Env = Record<string, string | undefined>;

function int(env: Env, name: string, fallback: number, min = 0): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value >= min ? Math.floor(value) : fallback;
}

function flag(env: Env, name: string, fallback: boolean): boolean {
  const raw = env[name]?.trim().toLowerCase();
  if (!raw) return fallback;
  return ["1", "true", "yes", "on"].includes(raw);
}

function list(env: Env, name: string, fallback: string[]): string[] {
  const raw = env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  return raw
    .split(",")
    .map((item) => item.trim().replace(/\/+$/, ""))
    .filter((item) => item.startsWith("/"));
}

export function readAbuseConfig(env: Env = process.env): AbuseConfig {
  return {
    enabled: env.ABUSE_GUARD?.trim().toLowerCase() !== "off",
    trustProxy: flag(env, "TRUST_PROXY", false),
    api: {
      limit: int(env, "ABUSE_API_LIMIT", 1200, 1),
      windowMs: int(env, "ABUSE_API_WINDOW_SEC", 600, 1) * 1000,
    },
    expensive: {
      limit: int(env, "ABUSE_EXPENSIVE_LIMIT", 600, 1),
      windowMs: int(env, "ABUSE_EXPENSIVE_WINDOW_SEC", 3600, 1) * 1000,
    },
    keyCheck: {
      limit: int(env, "ABUSE_KEY_LIMIT", 120, 1),
      windowMs: int(env, "ABUSE_KEY_WINDOW_SEC", 600, 1) * 1000,
    },
    expensivePaths: list(env, "ABUSE_EXPENSIVE_PATHS", DEFAULT_EXPENSIVE_PATHS),
    keyCheckPrefixes: list(env, "ABUSE_KEY_PREFIXES", DEFAULT_KEY_CHECK_PREFIXES),
    maxConcurrent: int(env, "ABUSE_MAX_CONCURRENT", 2, 1),
    maxBodyBytes: int(env, "ABUSE_MAX_BODY_BYTES", 2 * 1024 * 1024, 1024),
    // Same as the input field (components/council/task/TaskStep.tsx maxLength) and /api/council.
    maxQuestionChars: int(env, "ABUSE_MAX_QUESTION_CHARS", 30_000, 10),
    // Default: the question limit + 20 000 for the brief and the answers (the stub brief is ~1-3 thousand
    // characters; real briefs and answers are longer, answers have no length limit in the form).
    maxChallengeChars: int(env, "ABUSE_MAX_CHALLENGE_CHARS", int(env, "ABUSE_MAX_QUESTION_CHARS", 30_000, 10) + 20_000, 10),
    routeTimeoutMs: int(env, "ABUSE_ROUTE_TIMEOUT_SEC", 900, 0) * 1000,
  };
}
