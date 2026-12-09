// Demo build only (pages-demo, lib/demo/mode.ts): the static site on GitHub Pages has no API
// routes and no key. Like the byok key header (components/byok/byok-client.tsx), this is one fetch
// wrapper instead of edits in every fetch() call: same-origin /api/* requests never reach the
// network, they are answered from the recorded example lib/demo/recorded-example.json, with a short
// pause per step so the waiting screens and stages are visible. Installed only when DEMO_MODE is on.

type RecordedExchange = {
  method: string;
  path: string;
  status: number;
  body: unknown;
};

type RecordedExample = {
  question: string;
  exchanges: RecordedExchange[];
};

// Pause before the answer, ms (the live council takes minutes; the demo shows each stage briefly).
const STEP_DELAY_MS: Array<[RegExp, number]> = [
  [/^\/api\/briefs\/prepare$/, 2500],
  [/^\/api\/council$/, 3500],
  [/^\/api\/council\/compare$/, 1800],
  [/^\/api\/council\/round-two$/, 3000],
  [/^\/api\/council\/finalize$/, 2500],
];
const DEFAULT_DELAY_MS = 150;

let installed = false;
let examplePromise: Promise<RecordedExample> | null = null;
// How many times each "METHOD path" was answered: the n-th request gets the n-th recorded answer
// (polling), later requests repeat the last one.
const served = new Map<string, number>();

function loadExample(): Promise<RecordedExample> {
  examplePromise ??= import("@/lib/demo/recorded-example.json").then(
    (module) => (module.default ?? module) as unknown as RecordedExample,
  );
  return examplePromise;
}

function delayFor(path: string): number {
  return STEP_DELAY_MS.find(([pattern]) => pattern.test(path))?.[1] ?? DEFAULT_DELAY_MS;
}

function wait(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = window.setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        window.clearTimeout(timer);
        reject(new DOMException("Aborted", "AbortError"));
      },
      { once: true },
    );
  });
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

// Path of a same-origin /api/ request, or null for every other request.
function apiPath(input: RequestInfo | URL): string | null {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  try {
    const url = new URL(raw, window.location.href);
    if (url.origin !== window.location.origin || !url.pathname.startsWith("/api/")) return null;
    return url.pathname;
  } catch {
    return null;
  }
}

async function answer(method: string, path: string, signal?: AbortSignal | null): Promise<Response> {
  // No server: the app works as in owner mode, the history is kept in this browser
  // (components/byok/local-history.ts, see DEMO_MODE in council-api.ts and app/history/page.tsx).
  if (path === "/api/config") return json({ mode: "owner" }, 200);

  const example = await loadExample();
  const key = `${method} ${path}`;
  const recorded = example.exchanges.filter(
    (exchange) => exchange.method === method && exchange.path === path,
  );

  await wait(delayFor(path), signal);

  if (recorded.length === 0) {
    return json({ error: "В демо этот шаг недоступен: ответы заранее записаны." }, 404);
  }

  const index = served.get(key) ?? 0;
  served.set(key, index + 1);
  const exchange = recorded[Math.min(index, recorded.length - 1)];
  return json(exchange.body, exchange.status);
}

export function installDemoApi() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  const original = window.fetch.bind(window);

  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const path = apiPath(input);
    if (!path) return original(input, init);
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    return answer(method, path, init?.signal ?? (input instanceof Request ? input.signal : null));
  };
}
