import type { BudgetGuard } from "./budget";
import type { Usage } from "./types";

export class BudgetExceeded extends Error {
  constructor() {
    super("budget");
  }
}

type ChatMessage = { role: "system" | "user"; content: string };

type CallOptions = {
  apiKey: string;
  model: string;
  fallback: string | null;
  messages: ChatMessage[];
  maxTokens: number;
  timeoutMs: number;
  budget: BudgetGuard;
  signal?: AbortSignal;
};

type OpenRouterBody = {
  choices?: Array<{ message?: { content?: unknown } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
  error?: { message?: string };
};

function contentToText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === "object" && part && "text" in part ? String((part as { text: unknown }).text) : ""))
      .join("");
  }
  return "";
}

/** Pull the first JSON object out of a reply that may be wrapped in prose or ``` fences. */
export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("model returned no JSON object");
  return JSON.parse(candidate.slice(start, end + 1));
}

async function callOnce(
  options: CallOptions,
  model: string,
): Promise<{ json: unknown; usage: Omit<Usage, "usedFallback"> }> {
  const promptText = options.messages.map((m) => m.content).join("\n");
  const ticket = options.budget.reserve(model, promptText, options.maxTokens);
  if (!ticket) throw new BudgetExceeded();

  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  options.signal?.addEventListener("abort", () => controller.abort(), { once: true });

  try {
    const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${options.apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://github.com/Ignatmyai/ai-council",
        "X-Title": "MY AI Council",
      },
      body: JSON.stringify({
        model,
        messages: options.messages,
        max_tokens: options.maxTokens,
        temperature: 0.4,
        response_format: { type: "json_object" },
        usage: { include: true },
      }),
    });
    const body = (await response.json().catch(() => ({}))) as OpenRouterBody;
    const promptTokens = body.usage?.prompt_tokens ?? 0;
    const completionTokens = body.usage?.completion_tokens ?? 0;
    const price = options.budget.priceOf(model);
    const cost =
      typeof body.usage?.cost === "number"
        ? body.usage.cost
        : promptTokens * price.prompt + completionTokens * price.completion;
    options.budget.settle(ticket, cost);

    if (!response.ok) {
      const message = body.error?.message ?? `HTTP ${response.status}`;
      const error = new Error(message);
      (error as Error & { status?: number }).status = response.status;
      throw error;
    }
    const text = contentToText(body.choices?.[0]?.message?.content);
    return {
      json: extractJson(text),
      usage: { model, promptTokens, completionTokens, costUsd: cost, latencyMs: Date.now() - started },
    };
  } catch (error) {
    options.budget.release(ticket); // no-op if already settled
    if (controller.signal.aborted && !options.signal?.aborted) {
      throw new Error(`timeout after ${Math.round(options.timeoutMs / 1000)}s`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function isCredentialError(error: unknown): boolean {
  const status = (error as { status?: number }).status;
  return status === 401 || status === 402 || status === 403;
}

/** One call with one same-tier fallback. Never retries the model that just failed. */
export async function callJson(options: CallOptions): Promise<{ json: unknown; usage: Usage }> {
  try {
    const result = await callOnce(options, options.model);
    return { json: result.json, usage: { ...result.usage, usedFallback: false } };
  } catch (error) {
    if (error instanceof BudgetExceeded || isCredentialError(error) || !options.fallback || options.signal?.aborted) {
      throw error;
    }
    const result = await callOnce(options, options.fallback);
    return { json: result.json, usage: { ...result.usage, usedFallback: true } };
  }
}
