// Wrapper for every API route that may call OpenRouter or touch app data (byok).
//
// owner mode: calls the handler as is (no change of behaviour).
// byok mode:
//   - no visitor key in the x-openrouter-key header -> 401 {errorCode:"key_required"};
//     the handler is not called, so no request reaches OpenRouter;
//   - otherwise the handler runs inside the visitor context (key + own data space);
//   - safety net: the key is cut out of a JSON answer and out of console lines.
import { NextResponse } from "next/server";

import { isByokMode, VISITOR_KEY_HEADER } from "@/lib/byok/mode";
import {
  installConsoleRedaction,
  redactKey,
  runWithVisitor,
} from "@/lib/byok/visitor-context";
import { openVisitorSpace } from "@/lib/byok/visitor-space";

// A real OpenRouter key looks like sk-or-v1-<64 hex>; accept any sane token, the check route
// (and OpenRouter itself) decide whether it works.
export function readVisitorKey(request: Request): string | null {
  const raw = request.headers.get(VISITOR_KEY_HEADER)?.trim() ?? "";

  if (raw.length < 8 || raw.length > 512 || /[\s\u0000-\u001f]/.test(raw)) {
    return null;
  }

  return raw;
}

export function keyRequiredResponse(): NextResponse {
  return NextResponse.json(
    {
      error: "Нужен ваш ключ OpenRouter. Вставьте ключ, чтобы продолжить.",
      errorCode: "key_required",
    },
    { status: 401 },
  );
}

export function notAvailableInByokResponse(): NextResponse {
  return NextResponse.json(
    {
      error: "В этом режиме сервер не хранит общую историю: она в вашем браузере.",
      errorCode: "not_available",
    },
    { status: 404 },
  );
}

async function scrubResponse(
  response: Response,
  apiKey: string,
): Promise<Response> {
  const type = response.headers.get("content-type") ?? "";

  if (!type.includes("json")) {
    return response;
  }

  const text = await response.text();

  return new Response(redactKey(text, apiKey), {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

type WrapOptions = {
  // byok: the route is not offered at all (shared server history).
  byokNotFound?: boolean;
};

// The handler keeps its own parameter list (Request + Next route context, or nothing at all).
export function withVisitorKey<Params extends unknown[]>(
  handler: (...args: Params) => Promise<Response>,
  options: WrapOptions = {},
): (...args: Params) => Promise<Response> {
  return async (...args: Params) => {
    if (!isByokMode()) {
      return handler(...args);
    }

    if (options.byokNotFound) {
      return notAvailableInByokResponse();
    }

    const request = args[0];
    const apiKey =
      request instanceof Request ? readVisitorKey(request) : null;

    if (!apiKey) {
      return keyRequiredResponse();
    }

    installConsoleRedaction();

    const context = await openVisitorSpace(apiKey);
    const response = await runWithVisitor(context, () =>
      handler(...args),
    );

    return scrubResponse(response, apiKey);
  };
}
