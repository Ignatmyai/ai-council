// Abuse guard without captcha (abuse-guard): request rate per address, councils at the same
// time per address, body size, question length, a time ceiling for expensive requests.
// Error answers follow the errorCode contract of app/api/council/** (lib/council/error-codes.ts);
// `error` is already a plain-Russian sentence, so screens that show the raw `error` need no change.
// Nothing from request bodies or headers (keys, x-openrouter-key, authorization) is logged here.

import { clientAddress } from "./client-address";
import { readAbuseConfig, type AbuseConfig } from "./config";
import { abuseState } from "./rate-limiter";

export type AbuseErrorCode = "rate_limited" | "too_large";

type RequestLike = {
  method: string;
  headers: { get(name: string): string | null };
  nextUrl?: { pathname: string };
  url: string;
};

function waitText(seconds: number): string {
  if (seconds < 120) return `${seconds} с`;
  return `${Math.ceil(seconds / 60)} мин`;
}

function errorJson(
  status: number,
  body: { error: string; errorCode: string } & Record<string, unknown>,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

export function rateLimitedResponse(scope: "api" | "expensive" | "key" | "concurrency", retryAfterSec: number, max?: number): Response {
  const wait = waitText(retryAfterSec);
  const error =
    scope === "concurrency"
      ? `С вашего адреса уже идёт предельное число решений одновременно (${max ?? 2}). Дождитесь, пока одно из них закончится, и повторите.`
      : scope === "key"
        ? `Слишком много проверок ключа с вашего адреса. Подождите ${wait} и повторите.`
        : scope === "expensive"
          ? `Слишком частые запуски с вашего адреса. Подождите ${wait} и повторите.`
          : `Слишком много запросов с вашего адреса. Подождите ${wait} и повторите.`;
  return errorJson(
    429,
    { error, errorCode: "rate_limited", limitScope: scope, retryAfterSec },
    { "retry-after": String(retryAfterSec) },
  );
}

function megabytes(bytes: number): string {
  const value = bytes / (1024 * 1024);
  return value >= 1 ? `${Number(value.toFixed(1))} МБ` : `${Math.ceil(bytes / 1024)} КБ`;
}

export function bodyTooLargeResponse(maxBytes: number): Response {
  return errorJson(413, {
    error: `Запрос слишком большой (больше ${megabytes(maxBytes)}). Сократите текст и повторите.`,
    errorCode: "too_large",
    maxBodyBytes: maxBytes,
  });
}

function pathOf(request: RequestLike): string {
  const pathname = request.nextUrl?.pathname ?? new URL(request.url, "http://local").pathname;
  return pathname.replace(/\/+$/, "") || "/";
}

function matchesPrefix(path: string, prefixes: string[]): boolean {
  return prefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

// Proxy check for /api/**: body size, then the rate limits. null = let the request through.
export function checkApiRequest(request: RequestLike, config: AbuseConfig = readAbuseConfig(), now = Date.now()): Response | null {
  if (!config.enabled) return null;

  const length = Number(request.headers.get("content-length"));
  if (Number.isFinite(length) && length > config.maxBodyBytes) {
    return bodyTooLargeResponse(config.maxBodyBytes);
  }

  const address = clientAddress(request.headers, config.trustProxy);
  const state = abuseState();
  const path = pathOf(request);

  const api = state.api.check(address, config.api, now);
  if (!api.allowed) return rateLimitedResponse("api", api.retryAfterSec);

  if (matchesPrefix(path, config.keyCheckPrefixes)) {
    const key = state.keyCheck.check(address, config.keyCheck, now);
    if (!key.allowed) return rateLimitedResponse("key", key.retryAfterSec);
  }

  if (request.method.toUpperCase() === "POST" && config.expensivePaths.includes(path)) {
    const expensive = state.expensive.check(address, config.expensive, now);
    if (!expensive.allowed) return rateLimitedResponse("expensive", expensive.retryAfterSec);
  }

  return null;
}

function timeoutResponse(timeoutMs: number): Response {
  const minutes = Math.max(1, Math.round(timeoutMs / 60_000));
  return errorJson(504, {
    error: `Сервер не дождался ответа моделей за ${minutes} мин. Попробуйте повторить позже.`,
    errorCode: "upstream_unavailable",
  });
}

// Route wrapper for expensive POST handlers: at most ABUSE_MAX_CONCURRENT of them per address at a
// time, and a ceiling ABUSE_ROUTE_TIMEOUT_SEC for the answer. The slot is released only when the
// handler itself finishes (after a timeout the work keeps running; the execution stores keep its
// result for the "still running" screens), so the concurrency count stays honest.
export function withAbuseGuard<A extends unknown[]>(
  handler: (request: Request, ...rest: A) => Promise<Response>,
): (request: Request, ...rest: A) => Promise<Response> {
  return async (request, ...rest) => {
    const config = readAbuseConfig();
    if (!config.enabled) return handler(request, ...rest);

    const address = clientAddress(request.headers, config.trustProxy);
    const release = abuseState().concurrent.acquire(address, config.maxConcurrent);
    if (!release) return rateLimitedResponse("concurrency", 30, config.maxConcurrent);

    let work: Promise<Response>;
    try {
      work = handler(request, ...rest);
    } catch (error) {
      release();
      throw error;
    }
    work.then(release, release);
    if (!config.routeTimeoutMs) return work;

    let timer: ReturnType<typeof setTimeout> | undefined;
    const ceiling = new Promise<Response>((resolve) => {
      timer = setTimeout(() => resolve(timeoutResponse(config.routeTimeoutMs)), config.routeTimeoutMs);
    });
    try {
      return await Promise.race([work, ceiling]);
    } finally {
      clearTimeout(timer);
    }
  };
}

function charsWord(count: number): string {
  const last = count % 10;
  const lastTwo = count % 100;
  if (last === 1 && lastTwo !== 11) return "символ";
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) return "символа";
  return "символов";
}

// Prepared council text length (POST /api/council): question + brief + answers. null = fine.
// Applied even with ABUSE_GUARD=off: it replaces the old fixed 30 000 check of that route.
export function councilChallengeTooLong(text: string, config: AbuseConfig = readAbuseConfig()): Response | null {
  if (text.length <= config.maxChallengeChars) return null;
  return errorJson(413, {
    error:
      `Текст для совета слишком длинный: ${text.length.toLocaleString("ru-RU")} ${charsWord(text.length)} вместе с брифом и ответами, ` +
      `можно до ${config.maxChallengeChars.toLocaleString("ru-RU")}. Сократите вопрос или ответы и подготовьте бриф заново.`,
    errorCode: "too_large",
    maxChallengeChars: config.maxChallengeChars,
  });
}

// Question / brief text length (POST /api/briefs/prepare). null = fine.
export function questionTooLong(text: unknown, config: AbuseConfig = readAbuseConfig()): Response | null {
  if (!config.enabled || typeof text !== "string") return null;
  const length = text.trim().length;
  if (length <= config.maxQuestionChars) return null;
  return errorJson(413, {
    error: `Вопрос слишком длинный: ${length.toLocaleString("ru-RU")} ${charsWord(length)}, можно до ${config.maxQuestionChars.toLocaleString("ru-RU")}. Сократите текст и повторите.`,
    errorCode: "too_large",
    maxQuestionChars: config.maxQuestionChars,
  });
}
