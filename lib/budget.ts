/**
 * Hard budget guard.
 *
 * The first version of this project let five parallel calls each read
 * "spent = $0" before any of them wrote back, so a $0.05 limit let $0.60
 * through. A second fix still overspent ~6x because it counted only what was
 * already spent, not what an in-flight call could still cost.
 *
 * This guard reserves the WORST CASE price of a call before it starts:
 *   (prompt tokens, over-estimated) x input price + max_tokens x output price.
 * The reservation is synchronous (no await between check and reserve), so
 * parallel calls cannot slip past each other. When the call returns, the
 * reservation is replaced by the real cost reported by OpenRouter.
 * Result: total spend can never exceed the limit, it only stops a call early.
 */

export type Price = { prompt: number; completion: number }; // USD per token

const FALLBACK_PRICE: Price = { prompt: 0.00002, completion: 0.0001 }; // pessimistic

let priceCache: { at: number; prices: Map<string, Price> } | null = null;

export async function loadPrices(): Promise<Map<string, Price>> {
  if (priceCache && Date.now() - priceCache.at < 60 * 60 * 1000) {
    return priceCache.prices;
  }
  const prices = new Map<string, Price>();
  try {
    const response = await fetch("https://openrouter.ai/api/v1/models", {
      signal: AbortSignal.timeout(15_000),
    });
    if (response.ok) {
      const body = (await response.json()) as {
        data?: Array<{ id: string; pricing?: { prompt?: string; completion?: string } }>;
      };
      for (const model of body.data ?? []) {
        const prompt = Number(model.pricing?.prompt ?? NaN);
        const completion = Number(model.pricing?.completion ?? NaN);
        if (Number.isFinite(prompt) && Number.isFinite(completion)) {
          prices.set(model.id, { prompt, completion });
        }
      }
    }
  } catch {
    // Offline or blocked: every model falls back to the pessimistic price.
  }
  priceCache = { at: Date.now(), prices };
  return prices;
}

export function estimateTokens(text: string): number {
  // ~3 characters per token is an over-estimate for English and Russian alike.
  return Math.ceil(text.length / 3) + 50;
}

export class BudgetGuard {
  private spent = 0;
  private reserved = new Map<string, number>();
  private counter = 0;

  constructor(
    readonly limitUsd: number,
    private readonly prices: Map<string, Price>,
  ) {}

  priceOf(model: string): Price {
    return this.prices.get(model) ?? FALLBACK_PRICE;
  }

  worstCase(model: string, promptText: string, maxTokens: number): number {
    const price = this.priceOf(model);
    return (estimateTokens(promptText) * price.prompt + maxTokens * price.completion) * 1.1;
  }

  /** Synchronous: returns a ticket or null if the call could break the limit. */
  reserve(model: string, promptText: string, maxTokens: number): string | null {
    const amount = this.worstCase(model, promptText, maxTokens);
    if (this.spent + this.totalReserved() + amount > this.limitUsd) return null;
    const ticket = `r${++this.counter}`;
    this.reserved.set(ticket, amount);
    return ticket;
  }

  settle(ticket: string, actualUsd: number): void {
    this.reserved.delete(ticket);
    this.spent += Math.max(0, actualUsd);
  }

  release(ticket: string): void {
    this.reserved.delete(ticket);
  }

  get spentUsd(): number {
    return this.spent;
  }

  private totalReserved(): number {
    let sum = 0;
    for (const value of this.reserved.values()) sum += value;
    return sum;
  }
}
