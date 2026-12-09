// byok: "свой ключ OpenRouter" on the server side.
//  - owner mode: env key and <cwd>/.data exactly as before, the route wrapper is transparent;
//  - byok: no visitor key -> 401 key_required, the handler (and so OpenRouter) is never reached;
//    the engine uses ONLY the visitor's key (never OPENROUTER_API_KEY); data goes to
//    .data/byok/<HMAC>/ per visitor; the same text of two visitors is not served from a shared cache;
//  - the key never lands in a data file; JSON answers and console lines are scrubbed (safety net);
//  - spaces older than COUNCIL_BYOK_TTL_HOURS are deleted;
//  - the key check maps OpenRouter's GET /key answers to ok / invalid_key / no_credits / unavailable.
import { mkdir, readdir, readFile, stat, utimes, writeFile } from "node:fs/promises";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { installFakeOpenRouter } from "./helpers/fake-openrouter";
import { createSandbox, type Sandbox } from "./helpers/sandbox";

const OWNER_KEY = "sk-or-v1-OWNERSENTINEL-unit";
const VISITOR_A = "sk-or-v1-UNITMARKER-visitor-a";
const VISITOR_B = "sk-or-v1-UNITMARKER-visitor-b";

let sandbox: Sandbox | undefined;

async function setUp(env: Record<string, string> = {}) {
  sandbox = await createSandbox({ OPENROUTER_API_KEY: OWNER_KEY, ...env });
}

function keyRequest(key?: string, url = "http://localhost/api/x") {
  return new Request(url, {
    method: "POST",
    headers: key ? { "x-openrouter-key": key } : {},
  });
}

async function filesUnder(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const nested = await Promise.all(
    entries.map((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? filesUnder(full) : Promise.resolve([full]);
    }),
  );
  return nested.flat();
}

function authHeaders(fetchMock: ReturnType<typeof vi.fn>): string[] {
  return fetchMock.mock.calls.map(([, init]) => {
    const headers = new Headers((init as RequestInit | undefined)?.headers);
    return headers.get("authorization") ?? "";
  });
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await sandbox?.cleanup();
  sandbox = undefined;
});

describe("owner mode (default): nothing changes", () => {
  it("uses OPENROUTER_API_KEY and <cwd>/.data; the wrapper calls the handler without any key", async () => {
    await setUp();
    const context = await import("@/lib/byok/visitor-context");
    const { withVisitorKey } = await import("@/lib/byok/route");
    const { councilMode } = await import("@/lib/byok/mode");

    expect(councilMode()).toBe("owner");
    expect(context.openRouterApiKey()).toBe(OWNER_KEY);
    expect(context.dataRoot()).toBe(path.join(sandbox!.dir, ".data"));
    expect(context.visitorScope()).toBe("");

    const handler = vi.fn(async (request?: Request) => Response.json({ ok: Boolean(request) }));
    const response = await withVisitorKey(handler)(keyRequest());
    expect(response.status).toBe(200);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("GET /api/config says owner, /api/key/check does not exist", async () => {
    await setUp();
    const config = await import("@/app/api/config/route");
    expect(await (await config.GET()).json()).toEqual({ mode: "owner" });
    const check = await import("@/app/api/key/check/route");
    expect((await check.POST(keyRequest(VISITOR_A))).status).toBe(404);
  });
});

describe("byok mode", () => {
  it("without a visitor key: 401 key_required, handler not called, no request leaves the server", async () => {
    await setUp({ COUNCIL_MODE: "byok" });
    const fake = installFakeOpenRouter();
    const { withVisitorKey } = await import("@/lib/byok/route");
    const handler = vi.fn(async (request?: Request) => Response.json({ ok: Boolean(request) }));

    for (const request of [keyRequest(), keyRequest("short"), keyRequest("sk-or-v1 with space")]) {
      const response = await withVisitorKey(handler)(request);
      expect(response.status).toBe(401);
      expect((await response.json()).errorCode).toBe("key_required");
    }
    // Route handlers called without a request (unit tests do that) are refused as well.
    expect((await withVisitorKey(handler)()).status).toBe(401);

    const prepare = await import("@/app/api/briefs/prepare/route");
    const brief = await prepare.POST(
      new Request("http://localhost/api/briefs/prepare", {
        method: "POST",
        body: JSON.stringify({ sourceText: "Стоит ли переводить сервис на новую базу данных?" }),
      }),
    );
    expect(brief.status).toBe(401);

    expect(handler).not.toHaveBeenCalled();
    expect(fake.fetch).not.toHaveBeenCalled();
  });

  it("outside a visitor request the owner's key is never returned and no data folder is given", async () => {
    await setUp({ COUNCIL_MODE: "byok" });
    const context = await import("@/lib/byok/visitor-context");
    expect(context.openRouterApiKey()).toBe("");
    expect(() => context.dataRoot()).toThrow(context.VisitorKeyRequiredError);
  });

  it("the brief uses only the visitor's key; each visitor has an own space and own cache", async () => {
    await setUp({ COUNCIL_MODE: "byok" });
    const fake = installFakeOpenRouter();
    const prepare = await import("@/app/api/briefs/prepare/route");
    const sourceText = "Стоит ли нашей команде переводить сервис оплаты на микросервисы в этом квартале?";
    const call = (key: string) =>
      prepare.POST(
        new Request("http://localhost/api/briefs/prepare", {
          method: "POST",
          headers: { "x-openrouter-key": key },
          body: JSON.stringify({ sourceText }),
        }),
      );

    expect((await call(VISITOR_A)).status).toBe(200);
    expect(fake.callsFor("brief")).toHaveLength(5);
    expect((await call(VISITOR_B)).status).toBe(200);
    expect(fake.callsFor("brief")).toHaveLength(10);
    expect((await call(VISITOR_A)).status).toBe(200);
    expect(fake.callsFor("brief")).toHaveLength(10);

    const auths = authHeaders(fake.fetch);
    expect(auths.filter((auth) => auth === `Bearer ${VISITOR_A}`)).toHaveLength(5);
    expect(auths.filter((auth) => auth === `Bearer ${VISITOR_B}`)).toHaveLength(5);
    expect(auths.some((auth) => auth.includes("OWNERSENTINEL"))).toBe(false);

    // Data only in .data/byok/<32 hex>/, nothing shared at the top, no key in names or contents.
    const dataDir = sandbox!.dataDir;
    expect(await readdir(dataDir)).toEqual(["byok"]);
    const spaces = (await readdir(path.join(dataDir, "byok"))).filter((name) => name !== ".salt");
    expect(spaces).toHaveLength(2);
    for (const name of spaces) expect(name).toMatch(/^[a-f0-9]{32}$/);
    const files = await filesUnder(dataDir);
    expect(files.length).toBeGreaterThan(4);
    for (const file of files) {
      expect(file).not.toContain("UNITMARKER");
      expect(await readFile(file, "utf8")).not.toContain("UNITMARKER");
    }
  });

  it("the space id is an HMAC with the server salt: stable per key, different per salt", async () => {
    await setUp({ COUNCIL_MODE: "byok", COUNCIL_BYOK_SALT: "salt-one" });
    const space = await import("@/lib/byok/visitor-space");
    const a1 = await space.spaceIdForKey(VISITOR_A);
    expect(await space.spaceIdForKey(VISITOR_A)).toBe(a1);
    expect(await space.spaceIdForKey(VISITOR_B)).not.toBe(a1);
    process.env.COUNCIL_BYOK_SALT = "salt-two";
    expect(await space.spaceIdForKey(VISITOR_A)).not.toBe(a1);
  });

  it("without COUNCIL_BYOK_SALT a random salt is created once in .data/byok/.salt", async () => {
    await setUp({ COUNCIL_MODE: "byok" });
    const space = await import("@/lib/byok/visitor-space");
    const id = await space.spaceIdForKey(VISITOR_A);
    const salt = await readFile(path.join(sandbox!.dataDir, "byok", ".salt"), "utf8");
    expect(salt).toMatch(/^[a-f0-9]{64}$/);
    expect(await space.spaceIdForKey(VISITOR_A)).toBe(id);
  });

  it("budget reservations in memory are separate per visitor", async () => {
    await setUp({ COUNCIL_MODE: "byok", COUNCIL_BYOK_SALT: "s" });
    const { runWithVisitor } = await import("@/lib/byok/visitor-context");
    const { openVisitorSpace } = await import("@/lib/byok/visitor-space");
    const budget = await import("@/lib/council/budget-guard");
    const a = await openVisitorSpace(VISITOR_A);
    const b = await openVisitorSpace(VISITOR_B);

    await runWithVisitor(a, () => budget.recordSpend("same-council", 0.5));
    expect(runWithVisitor(a, () => budget.getBudgetStatus("same-council")).spentUsd).toBeGreaterThan(0);
    expect(runWithVisitor(b, () => budget.getBudgetStatus("same-council")).spentUsd).toBe(0);
  });

  it("a JSON answer that contains the visitor's key is scrubbed", async () => {
    await setUp({ COUNCIL_MODE: "byok", COUNCIL_BYOK_SALT: "s" });
    const { withVisitorKey } = await import("@/lib/byok/route");
    const response = await withVisitorKey(async (request: Request) =>
      Response.json({ error: `upstream said: bad key ${VISITOR_A}`, url: request.url }, { status: 502 }),
    )(keyRequest(VISITOR_A));
    expect(response.status).toBe(502);
    const text = await response.text();
    expect(text).not.toContain(VISITOR_A);
    expect(text).toContain("[ключ скрыт]");
  });

  it("console lines of a visitor request never print the visitor's key", async () => {
    await setUp({ COUNCIL_MODE: "byok", COUNCIL_BYOK_SALT: "s" });
    const printed: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      printed.push(args.map(String).join(" "));
    });
    delete (globalThis as Record<symbol, unknown>)[Symbol.for("my-ai-council.byok-console-redaction")];
    const { withVisitorKey } = await import("@/lib/byok/route");
    await withVisitorKey(async (request: Request) => {
      console.error("OpenRouter failed:", new Error(`Authorization: Bearer ${VISITOR_A}`));
      return Response.json({ url: request.url });
    })(keyRequest(VISITOR_A));
    delete (globalThis as Record<symbol, unknown>)[Symbol.for("my-ai-council.byok-console-redaction")];
    expect(printed).toHaveLength(1);
    expect(printed[0]).not.toContain(VISITOR_A);
    expect(printed[0]).toContain("[ключ скрыт]");
  });

  it("spaces not used for COUNCIL_BYOK_TTL_HOURS are deleted, fresh ones stay", async () => {
    await setUp({ COUNCIL_MODE: "byok", COUNCIL_BYOK_TTL_HOURS: "24" });
    const space = await import("@/lib/byok/visitor-space");
    const root = path.join(sandbox!.dataDir, "byok");
    const oldDir = path.join(root, "a".repeat(32));
    const freshDir = path.join(root, "b".repeat(32));
    for (const dir of [oldDir, freshDir]) {
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, ".last-used"), "x");
      await writeFile(path.join(dir, "cases.json"), "{}");
    }
    const old = new Date(Date.now() - 25 * 60 * 60 * 1000);
    await utimes(path.join(oldDir, ".last-used"), old, old);

    expect(await space.sweepExpiredSpaces()).toBe(1);
    await expect(stat(oldDir)).rejects.toThrow();
    expect((await stat(freshDir)).isDirectory()).toBe(true);
    expect(space.spaceTtlMs()).toBe(24 * 60 * 60 * 1000);
    process.env.COUNCIL_BYOK_TTL_HOURS = "2";
    expect(space.spaceTtlMs()).toBe(2 * 60 * 60 * 1000);
  });

  it("GET /api/config says byok; /api/cases (shared history) is 404 even with a key", async () => {
    await setUp({ COUNCIL_MODE: "byok" });
    const config = await import("@/app/api/config/route");
    expect(await (await config.GET()).json()).toEqual({ mode: "byok" });
    const cases = await import("@/app/api/cases/route");
    expect((await cases.GET(keyRequest(VISITOR_A, "http://localhost/api/cases"))).status).toBe(404);
  });
});

describe("key check (GET /key at OpenRouter, free)", () => {
  async function checkWith(response: Response | Error) {
    const fetchMock = vi.fn(async () => {
      if (response instanceof Error) throw response;
      return response;
    });
    vi.stubGlobal("fetch", fetchMock);
    const { fetchKeyInfo } = await import("@/lib/byok/key-check");
    const result = await fetchKeyInfo(VISITOR_A);
    return { result, fetchMock };
  }

  it("asks <base>/key with the visitor's key and maps the answers", async () => {
    await setUp({ COUNCIL_MODE: "byok" });
    const ok = await checkWith(
      Response.json({ data: { limit: 10, limit_remaining: 7.5, usage: 2.5 } }),
    );
    expect(ok.result).toEqual({ status: "ok", limitRemainingUsd: 7.5, usageUsd: 2.5, limitUsd: 10 });
    const [url, init] = ok.fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://stub-openrouter.invalid/api/v1/key");
    expect(new Headers(init.headers).get("authorization")).toBe(`Bearer ${VISITOR_A}`);

    expect((await checkWith(Response.json({ data: { limit: null, limit_remaining: null, usage: 3 } }))).result)
      .toEqual({ status: "ok", limitRemainingUsd: null, usageUsd: 3, limitUsd: null });
    expect((await checkWith(new Response("{}", { status: 401 }))).result).toEqual({ status: "invalid_key" });
    expect((await checkWith(new Response("{}", { status: 403 }))).result).toEqual({ status: "invalid_key" });
    expect((await checkWith(new Response("{}", { status: 402 }))).result).toEqual({ status: "no_credits" });
    expect((await checkWith(Response.json({ data: { limit: 5, limit_remaining: 0 } }))).result)
      .toEqual({ status: "no_credits" });
    expect((await checkWith(new Response("{}", { status: 503 }))).result).toEqual({ status: "unavailable" });
    expect((await checkWith(new Response("not json", { status: 200 }))).result).toEqual({ status: "unavailable" });
    expect((await checkWith(new TypeError("fetch failed"))).result).toEqual({ status: "unavailable" });
  });

  it("POST /api/key/check answers with errorCode and never echoes the key", async () => {
    await setUp({ COUNCIL_MODE: "byok" });
    const route = await import("@/app/api/key/check/route");
    const cases: Array<[Response, number, string | undefined]> = [
      [Response.json({ data: { limit: 10, limit_remaining: 9 } }), 200, undefined],
      [new Response("{}", { status: 401 }), 401, "invalid_key"],
      [new Response("{}", { status: 402 }), 402, "no_credits"],
      [new Response("{}", { status: 500 }), 502, "service_unavailable"],
    ];
    for (const [upstream, status, code] of cases) {
      vi.stubGlobal("fetch", vi.fn(async () => upstream));
      const response = await route.POST(keyRequest(VISITOR_A));
      expect(response.status).toBe(status);
      const text = await response.text();
      expect(text).not.toContain(VISITOR_A);
      if (code) expect(JSON.parse(text).errorCode).toBe(code);
    }
    expect((await route.POST(keyRequest())).status).toBe(401);
  });
});
