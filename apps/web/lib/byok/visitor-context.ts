// Request context of a byok visitor (byok).
//
// Why AsyncLocalStorage: the key is needed deep inside the engine (brief builder, Round 1,
// comparator, Round 2, chair, retries) and the data folder is needed in every store. Passing them
// through all signatures would touch hundreds of lines in many files.
// Instead every API route is wrapped once (lib/byok/route.ts, withVisitorKey), the wrapper runs
// the handler inside storage.run(context), and the engine asks two functions:
//   openRouterApiKey() — the key for the Authorization header;
//   dataRoot()         — the folder for JSON data.
// In owner mode both return exactly what the code used before (env key, <cwd>/.data).
import { AsyncLocalStorage } from "node:async_hooks";
import path from "node:path";
import { format } from "node:util";

import { isByokMode } from "@/lib/byok/mode";

export type VisitorContext = {
  apiKey: string;
  // HMAC of the key with a server salt (never the key itself).
  spaceId: string;
  // <cwd>/.data/byok/<spaceId>
  dataDir: string;
};

// One instance per process even if Next bundles this module into several route chunks.
const STORAGE_KEY = Symbol.for("my-ai-council.byok-visitor-context");

type StorageHolder = {
  [STORAGE_KEY]?: AsyncLocalStorage<VisitorContext>;
};

function storage(): AsyncLocalStorage<VisitorContext> {
  const holder = globalThis as StorageHolder;
  holder[STORAGE_KEY] ??= new AsyncLocalStorage<VisitorContext>();
  return holder[STORAGE_KEY];
}

export function runWithVisitor<T>(
  context: VisitorContext,
  task: () => T,
): T {
  return storage().run(context, task);
}

export function currentVisitor(): VisitorContext | undefined {
  return storage().getStore();
}

export class VisitorKeyRequiredError extends Error {
  constructor() {
    super("Нужен ваш ключ OpenRouter.");
    this.name = "VisitorKeyRequiredError";
  }
}

// Key for OpenRouter calls. byok: ONLY the visitor's key from the request context, never
// OPENROUTER_API_KEY (empty string when there is no context -> callers throw "not configured").
export function openRouterApiKey(): string {
  if (isByokMode()) {
    return currentVisitor()?.apiKey ?? "";
  }

  return process.env.OPENROUTER_API_KEY?.trim() ?? "";
}

// Folder for the app's JSON data. owner: <cwd>/.data (as before).
// byok: the visitor's own space; without a visitor context nothing may be written.
export function dataRoot(): string {
  if (!isByokMode()) {
    return path.join(process.cwd(), ".data");
  }

  const visitor = currentVisitor();

  if (!visitor) {
    throw new VisitorKeyRequiredError();
  }

  return visitor.dataDir;
}

// Prefix for in-memory maps keyed by text hashes (budget reservations): "" in owner mode.
export function visitorScope(): string {
  return isByokMode() ? `${currentVisitor()?.spaceId ?? "none"}:` : "";
}

const HIDDEN = "[ключ скрыт]";

export function redactKey(text: string, key: string | undefined): string {
  return key && text.includes(key) ? text.split(key).join(HIDDEN) : text;
}

// Safety net for the server log in byok mode: if a log line of a visitor request ever contains
// that visitor's key (e.g. inside an error message), the key is replaced before printing.
const CONSOLE_PATCHED = Symbol.for("my-ai-council.byok-console-redaction");

export function installConsoleRedaction(): void {
  const holder = globalThis as { [CONSOLE_PATCHED]?: boolean };

  if (holder[CONSOLE_PATCHED]) {
    return;
  }

  holder[CONSOLE_PATCHED] = true;

  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    const original = console[method].bind(console);

    console[method] = (...args: unknown[]) => {
      const key = currentVisitor()?.apiKey;

      if (key) {
        const text = format(...args);

        if (text.includes(key)) {
          original(redactKey(text, key));
          return;
        }
      }

      original(...args);
    };
  }
}
