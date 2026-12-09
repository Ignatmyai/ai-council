// abuse-guard: rate limiter, client address (TRUST_PROXY), size limits, concurrency, time ceiling.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LOCAL_ADDRESS, clientAddress, normalizeAddress } from "@/lib/abuse/client-address";
import { DEFAULT_EXPENSIVE_PATHS, readAbuseConfig, type AbuseConfig } from "@/lib/abuse/config";
import { checkApiRequest, councilChallengeTooLong, questionTooLong, withAbuseGuard } from "@/lib/abuse/guard";
import { ConcurrencyLimiter, SlidingWindowLimiter, abuseState } from "@/lib/abuse/rate-limiter";

// Most tests run "behind nginx" (TRUST_PROXY=1) so that addresses can differ; the TRUST_PROXY=0
// tests pass "0" explicitly.
function config(env: Record<string, string> = {}): AbuseConfig {
  return readAbuseConfig({ TRUST_PROXY: "1", ...env });
}

function request(
  path: string,
  // peer = the client address nginx appends as the last X-Forwarded-For hop.
  { method = "GET", headers = {} as Record<string, string>, peer = "203.0.113.7" } = {},
) {
  const all = new Headers(headers);
  if (peer && !all.has("x-forwarded-for")) all.set("x-forwarded-for", peer);
  return { method, headers: all, url: `http://127.0.0.1:3000${path}`, nextUrl: { pathname: path } };
}

function resetState() {
  const state = abuseState();
  state.api.reset();
  state.expensive.reset();
  state.keyCheck.reset();
  state.concurrent.reset();
}

beforeEach(resetState);

describe("SlidingWindowLimiter", () => {
  const rule = { limit: 3, windowMs: 10_000 };

  it("allows up to the limit inside the window, then refuses with Retry-After", () => {
    const limiter = new SlidingWindowLimiter();
    expect(limiter.check("a", rule, 0)).toEqual({ allowed: true, remaining: 2 });
    expect(limiter.check("a", rule, 1000)).toEqual({ allowed: true, remaining: 1 });
    expect(limiter.check("a", rule, 2000)).toEqual({ allowed: true, remaining: 0 });
    // Oldest hit (t=0) leaves the window at t=10 000 -> 7 s from t=3000.
    expect(limiter.check("a", rule, 3000)).toEqual({ allowed: false, retryAfterSec: 7 });
  });

  it("slides: hits older than the window stop counting (reset)", () => {
    const limiter = new SlidingWindowLimiter();
    for (const at of [0, 1000, 2000]) limiter.check("a", rule, at);
    expect(limiter.check("a", rule, 9999).allowed).toBe(false);
    expect(limiter.check("a", rule, 10_001)).toEqual({ allowed: true, remaining: 0 });
    expect(limiter.check("a", rule, 10_002).allowed).toBe(false);
    // Everything expired -> full limit again.
    expect(limiter.check("a", rule, 40_000)).toEqual({ allowed: true, remaining: 2 });
  });

  it("refused attempts do not prolong the block", () => {
    const limiter = new SlidingWindowLimiter();
    for (const at of [0, 1, 2]) limiter.check("a", rule, at);
    for (let at = 100; at < 10_000; at += 100) expect(limiter.check("a", rule, at).allowed).toBe(false);
    expect(limiter.check("a", rule, 10_001).allowed).toBe(true);
  });

  it("different addresses have separate counters", () => {
    const limiter = new SlidingWindowLimiter();
    for (const at of [0, 1, 2]) limiter.check("a", rule, at);
    expect(limiter.check("a", rule, 3).allowed).toBe(false);
    expect(limiter.check("b", rule, 3)).toEqual({ allowed: true, remaining: 2 });
  });

  it("keeps memory bounded: expired addresses are dropped", () => {
    const limiter = new SlidingWindowLimiter();
    for (let i = 0; i < 999; i += 1) limiter.check(`ip-${i}`, rule, 0);
    expect(limiter.size()).toBe(999);
    limiter.check("late", rule, 60_000); // 1000th call -> cleanup of expired keys
    expect(limiter.size()).toBe(1);
  });
});

describe("client address", () => {
  it("TRUST_PROXY off: no header is trusted, every request is the one address \"local\"", () => {
    const headers = new Headers({ "x-forwarded-for": "1.1.1.1", "x-real-ip": "2.2.2.2" });
    expect(clientAddress(headers, false)).toBe(LOCAL_ADDRESS);
    expect(clientAddress(new Headers(), false)).toBe(LOCAL_ADDRESS);
  });

  it("TRUST_PROXY on: the last X-Forwarded-For hop (added by nginx), not the client-written first ones", () => {
    const headers = new Headers({ "x-forwarded-for": "6.6.6.6, 198.51.100.10", "x-real-ip": "7.7.7.7" });
    expect(clientAddress(headers, true)).toBe("198.51.100.10");
  });

  it("TRUST_PROXY on: X-Real-IP when there is no X-Forwarded-For", () => {
    expect(clientAddress(new Headers({ "x-real-ip": "198.51.100.11" }), true)).toBe("198.51.100.11");
  });

  it("TRUST_PROXY on without forwarded headers: \"local\"", () => {
    expect(clientAddress(new Headers(), true)).toBe(LOCAL_ADDRESS);
  });

  it("normalizes: IPv4-mapped IPv6 -> IPv4, IPv6 -> its /64, port dropped", () => {
    expect(normalizeAddress("::ffff:127.0.0.1")).toBe("127.0.0.1");
    expect(normalizeAddress("2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe("2001:db8:1:2::/64");
    expect(normalizeAddress("2001:db8:1:2::5")).toBe("2001:db8:1:2::/64");
    expect(normalizeAddress("[2001:0db8:0001:0002::7]")).toBe("2001:db8:1:2::/64");
    expect(normalizeAddress("::1")).toBe("0:0:0:0::/64");
    expect(normalizeAddress("203.0.113.5:4431")).toBe("203.0.113.5");
    expect(normalizeAddress("")).toBe("unknown");
  });
});

describe("checkApiRequest (proxy)", () => {
  it("limits /api/** per address and answers 429 + Retry-After + errorCode rate_limited", async () => {
    const cfg = config({ ABUSE_API_LIMIT: "2", ABUSE_API_WINDOW_SEC: "60" });
    expect(checkApiRequest(request("/api/cases"), cfg, 0)).toBeNull();
    expect(checkApiRequest(request("/api/cases"), cfg, 1)).toBeNull();
    const refused = checkApiRequest(request("/api/cases"), cfg, 2)!;
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBe("60");
    const body = await refused.json();
    expect(body).toMatchObject({ errorCode: "rate_limited", limitScope: "api", retryAfterSec: 60 });
    expect(body.error).toBe("Слишком много запросов с вашего адреса. Подождите 60 с и повторите.");
    // Another address is not affected.
    expect(checkApiRequest(request("/api/cases", { peer: "203.0.113.8" }), cfg, 3)).toBeNull();
    // After the window: allowed again.
    expect(checkApiRequest(request("/api/cases"), cfg, 60_001)).toBeNull();
  });

  it("forged X-Forwarded-For without TRUST_PROXY does not help to get around the limit", () => {
    const cfg = config({ ABUSE_API_LIMIT: "3", TRUST_PROXY: "0" });
    for (let i = 0; i < 3; i += 1) {
      expect(checkApiRequest(request("/api/cases", { headers: { "x-forwarded-for": `10.0.0.${i}` } }), cfg, i)).toBeNull();
    }
    for (let i = 3; i < 10; i += 1) {
      const forged = request("/api/cases", { headers: { "x-forwarded-for": `10.0.0.${i}`, "x-real-ip": `10.1.0.${i}` } });
      expect(checkApiRequest(forged, cfg, i)?.status).toBe(429);
    }
  });

  it("with TRUST_PROXY behind nginx, users with different real addresses get separate limits", () => {
    const cfg = config({ ABUSE_API_LIMIT: "1", TRUST_PROXY: "1" });
    const viaNginx = (client: string) =>
      request("/api/cases", { peer: "127.0.0.1", headers: { "x-forwarded-for": client } });
    expect(checkApiRequest(viaNginx("198.51.100.1"), cfg, 0)).toBeNull();
    expect(checkApiRequest(viaNginx("198.51.100.2"), cfg, 0)).toBeNull();
    expect(checkApiRequest(viaNginx("198.51.100.1"), cfg, 1)?.status).toBe(429);
    // A client prepending a forged address: nginx appends the real one last -> same counter.
    expect(checkApiRequest(viaNginx("9.9.9.9, 198.51.100.2"), cfg, 1)?.status).toBe(429);
  });

  it("expensive routes: stricter limit, only for POST on the listed paths", async () => {
    const cfg = config({ ABUSE_EXPENSIVE_LIMIT: "2" });
    expect(cfg.expensivePaths).toEqual(DEFAULT_EXPENSIVE_PATHS);
    expect(checkApiRequest(request("/api/briefs/prepare", { method: "POST" }), cfg, 0)).toBeNull();
    expect(checkApiRequest(request("/api/council/", { method: "POST" }), cfg, 1)).toBeNull();
    const refused = checkApiRequest(request("/api/council/round-two", { method: "POST" }), cfg, 2)!;
    expect(refused.status).toBe(429);
    expect((await refused.json()).limitScope).toBe("expensive");
    // Cheap calls still pass: GET estimate, POST cases.
    expect(checkApiRequest(request("/api/council/estimate"), cfg, 3)).toBeNull();
    expect(checkApiRequest(request("/api/cases", { method: "POST" }), cfg, 3)).toBeNull();
    expect(checkApiRequest(request("/api/council/executions", { method: "POST" }), cfg, 3)).toBeNull();
  });

  it("key check endpoints: own limit by configurable prefix", async () => {
    const cfg = config({ ABUSE_KEY_LIMIT: "2", ABUSE_KEY_PREFIXES: "/api/openrouter-key" });
    expect(checkApiRequest(request("/api/openrouter-key", { method: "POST" }), cfg, 0)).toBeNull();
    expect(checkApiRequest(request("/api/openrouter-key/check"), cfg, 1)).toBeNull();
    const refused = checkApiRequest(request("/api/openrouter-key"), cfg, 2)!;
    expect(refused.status).toBe(429);
    const body = await refused.json();
    expect(body.limitScope).toBe("key");
    expect(body.error).toContain("проверок ключа");
    // Prefix matches whole segments only.
    expect(checkApiRequest(request("/api/openrouter-keys"), cfg, 3)).toBeNull();
  });

  it("default key prefixes cover /api/key and /api/byok", () => {
    const cfg = config({ ABUSE_KEY_LIMIT: "1" });
    expect(checkApiRequest(request("/api/key"), cfg, 0)).toBeNull();
    expect(checkApiRequest(request("/api/byok/check"), cfg, 1)?.status).toBe(429);
  });

  it("refuses a body over ABUSE_MAX_BODY_BYTES by Content-Length with 413 too_large", async () => {
    const cfg = config({ ABUSE_MAX_BODY_BYTES: "1048576" });
    const big = checkApiRequest(request("/api/council", { method: "POST", headers: { "content-length": "1048577" } }), cfg)!;
    expect(big.status).toBe(413);
    const body = await big.json();
    expect(body.errorCode).toBe("too_large");
    expect(body.error).toBe("Запрос слишком большой (больше 1 МБ). Сократите текст и повторите.");
    expect(checkApiRequest(request("/api/council", { method: "POST", headers: { "content-length": "1048576" } }), cfg)).toBeNull();
  });

  it("ABUSE_GUARD=off disables every check", () => {
    const cfg = config({ ABUSE_GUARD: "off", ABUSE_API_LIMIT: "1", ABUSE_MAX_BODY_BYTES: "1024" });
    for (let i = 0; i < 5; i += 1) {
      expect(checkApiRequest(request("/api/cases", { headers: { "content-length": "999999" } }), cfg, i)).toBeNull();
    }
  });

  it("does not need (and never reads) request bodies or key headers", () => {
    const cfg = config({ ABUSE_API_LIMIT: "1" });
    const req = request("/api/council", { method: "POST", headers: { "x-openrouter-key": "sk-or-v1-secret" } });
    const spy = vi.spyOn(console, "log");
    const warn = vi.spyOn(console, "warn");
    checkApiRequest(req, cfg, 0);
    checkApiRequest(req, cfg, 1);
    expect(spy).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    spy.mockRestore();
    warn.mockRestore();
  });
});

describe("config", () => {
  it("defaults keep normal work and the e2e run inside the limits", () => {
    const cfg = readAbuseConfig({});
    expect(cfg).toMatchObject({
      enabled: true,
      trustProxy: false,
      api: { limit: 1200, windowMs: 600_000 },
      expensive: { limit: 600, windowMs: 3_600_000 },
      keyCheck: { limit: 120, windowMs: 600_000 },
      maxConcurrent: 2,
      maxBodyBytes: 2 * 1024 * 1024,
      maxQuestionChars: 30_000,
      routeTimeoutMs: 900_000,
    });
  });

  it("ignores broken values", () => {
    const cfg = readAbuseConfig({ ABUSE_API_LIMIT: "abc", ABUSE_MAX_CONCURRENT: "0", TRUST_PROXY: "yes", ABUSE_ROUTE_TIMEOUT_SEC: "0" });
    expect(cfg.api.limit).toBe(1200);
    expect(cfg.maxConcurrent).toBe(2);
    expect(cfg.trustProxy).toBe(true);
    expect(cfg.routeTimeoutMs).toBe(0);
  });
});

describe("questionTooLong", () => {
  it("refuses a question over ABUSE_MAX_QUESTION_CHARS with a plain-Russian 413", async () => {
    const cfg = config({ ABUSE_MAX_QUESTION_CHARS: "100" });
    expect(questionTooLong("x".repeat(100), cfg)).toBeNull();
    expect(questionTooLong(`  ${"x".repeat(100)}  `, cfg)).toBeNull();
    const refused = questionTooLong("x".repeat(101), cfg)!;
    expect(refused.status).toBe(413);
    const body = await refused.json();
    expect(body).toMatchObject({ errorCode: "too_large", maxQuestionChars: 100 });
    expect(body.error).toBe("Вопрос слишком длинный: 101 символ, можно до 100. Сократите текст и повторите.");
    expect((await questionTooLong("x".repeat(103), cfg)!.json()).error).toContain("103 символа,");
    expect((await questionTooLong("x".repeat(111), cfg)!.json()).error).toContain("111 символов,");
  });
});

describe("councilChallengeTooLong (/api/council: question + brief + answers)", () => {
  it("a question at the limit plus a long brief and answers still fits by default", () => {
    const cfg = readAbuseConfig({});
    expect(cfg.maxChallengeChars).toBe(50_000);
    expect(councilChallengeTooLong("x".repeat(30_000 + 15_000), cfg)).toBeNull();
  });

  it("follows ABUSE_MAX_QUESTION_CHARS unless ABUSE_MAX_CHALLENGE_CHARS is set", () => {
    expect(readAbuseConfig({ ABUSE_MAX_QUESTION_CHARS: "400" }).maxChallengeChars).toBe(20_400);
    expect(readAbuseConfig({ ABUSE_MAX_CHALLENGE_CHARS: "1000" }).maxChallengeChars).toBe(1000);
  });

  it("over the limit: Russian 413 too_large instead of the old English internal_error", async () => {
    const refused = councilChallengeTooLong("x".repeat(50_001), readAbuseConfig({}))!;
    expect(refused.status).toBe(413);
    const body = await refused.json();
    expect(body.errorCode).toBe("too_large");
    expect(body.error).toMatch(/^Текст для совета слишком длинный: 50\s001 символ вместе с брифом и ответами, можно до 50\s000\./);
  });

  it("POST /api/council answers the Russian 413 before any model work", async () => {
    const { POST } = await import("@/app/api/council/route");
    const response = await POST(
      new Request("http://127.0.0.1/api/council", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ challenge: "x".repeat(50_001), councilType: "architecture" }),
      }),
    );
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ errorCode: "too_large" });
  });
});

describe("withAbuseGuard (councils at the same time, time ceiling)", () => {
  const ENV_KEYS = ["ABUSE_MAX_CONCURRENT", "ABUSE_ROUTE_TIMEOUT_SEC", "TRUST_PROXY"] as const;
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of ENV_KEYS) saved[key] = process.env[key];
    process.env.TRUST_PROXY = "1";
  });
  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    vi.useRealTimers();
  });

  function deferred() {
    let resolve!: (response: Response) => void;
    const promise = new Promise<Response>((done) => (resolve = done));
    return { promise, resolve };
  }

  function post(peer = "203.0.113.20") {
    return new Request("http://127.0.0.1/api/council", { method: "POST", headers: { "x-forwarded-for": peer } });
  }

  it("third council from one address is refused while two run; the slot frees when one finishes", async () => {
    process.env.ABUSE_MAX_CONCURRENT = "2";
    const runs = [deferred(), deferred(), deferred()];
    let call = 0;
    const route = withAbuseGuard(async () => runs[call++].promise);

    const first = route(post());
    const second = route(post());
    const third = await route(post());
    expect(third.status).toBe(429);
    const body = await third.json();
    expect(body).toMatchObject({ errorCode: "rate_limited", limitScope: "concurrency" });
    expect(body.error).toBe(
      "С вашего адреса уже идёт предельное число решений одновременно (2). Дождитесь, пока одно из них закончится, и повторите.",
    );
    expect(third.headers.get("retry-after")).toBe("30");

    // Another address is not blocked.
    const other = route(post("203.0.113.21"));
    runs[2].resolve(Response.json({ ok: "other" }));
    expect((await other).status).toBe(200);

    runs[0].resolve(Response.json({ ok: 1 }));
    expect((await first).status).toBe(200);
    // One slot free again.
    expect(abuseState().concurrent.count("203.0.113.20")).toBe(1);
    runs[1].resolve(Response.json({ ok: 2 }));
    await second;
    expect(abuseState().concurrent.count("203.0.113.20")).toBe(0);
  });

  it("TRUST_PROXY off: forged X-Forwarded-For does not open another slot (one bucket \"local\")", async () => {
    process.env.TRUST_PROXY = "0";
    process.env.ABUSE_MAX_CONCURRENT = "1";
    const run = deferred();
    const route = withAbuseGuard(async () => run.promise);
    const first = route(post("198.51.100.1"));
    const forged = await route(post("198.51.100.2"));
    expect(forged.status).toBe(429);
    expect(abuseState().concurrent.count(LOCAL_ADDRESS)).toBe(1);
    run.resolve(Response.json({ ok: true }));
    await first;
    expect(abuseState().concurrent.count(LOCAL_ADDRESS)).toBe(0);
  });

  it("a failing handler releases its slot too", async () => {
    process.env.ABUSE_MAX_CONCURRENT = "1";
    const route = withAbuseGuard(async () => {
      throw new Error("boom");
    });
    await expect(route(post())).rejects.toThrow("boom");
    expect(abuseState().concurrent.count("203.0.113.20")).toBe(0);
  });

  it("time ceiling: answers 504 upstream_unavailable, keeps the slot until the work really ends", async () => {
    vi.useFakeTimers();
    process.env.ABUSE_MAX_CONCURRENT = "1";
    process.env.ABUSE_ROUTE_TIMEOUT_SEC = "60";
    const run = deferred();
    const route = withAbuseGuard(async () => run.promise);
    const answer = route(post());
    await vi.advanceTimersByTimeAsync(60_000);
    const response = await answer;
    expect(response.status).toBe(504);
    const body = await response.json();
    expect(body.errorCode).toBe("upstream_unavailable");
    expect(body.error).toBe("Сервер не дождался ответа моделей за 1 мин. Попробуйте повторить позже.");
    expect(abuseState().concurrent.count("203.0.113.20")).toBe(1);
    run.resolve(Response.json({ late: true }));
    await vi.advanceTimersByTimeAsync(0);
    expect(abuseState().concurrent.count("203.0.113.20")).toBe(0);
  });

  it("passes route context through (dynamic routes)", async () => {
    const route = withAbuseGuard(async (_request: Request, context: { params: Promise<{ id: string }> }) =>
      Response.json({ id: (await context.params).id }),
    );
    const response = await route(post(), { params: Promise.resolve({ id: "c1" }) });
    expect(await response.json()).toEqual({ id: "c1" });
  });
});

describe("ConcurrencyLimiter", () => {
  it("release is idempotent", () => {
    const limiter = new ConcurrencyLimiter();
    const release = limiter.acquire("a", 1)!;
    expect(limiter.acquire("a", 1)).toBeNull();
    release();
    release();
    expect(limiter.count("a")).toBe(0);
    expect(limiter.acquire("a", 1)).not.toBeNull();
  });
});
