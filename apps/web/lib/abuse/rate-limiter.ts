// Sliding-window rate limiter in process memory (abuse-guard).
//
// The service is ONE Node process (`next start`, systemd unit): the counters live in that process,
// are shared by the proxy and all route handlers through globalThis, and are lost on restart.
// With several processes/servers each would count separately (then use nginx limit_req or Redis).

import type { WindowLimit } from "./config";

export type LimitResult =
  | { allowed: true; remaining: number }
  | { allowed: false; retryAfterSec: number };

// Upper bound on tracked addresses: an attacker rotating addresses cannot grow memory without end.
const MAX_KEYS = 50_000;

export class SlidingWindowLimiter {
  // key -> timestamps (ms) of the allowed hits inside the window, oldest first; never longer than limit.
  private hits = new Map<string, number[]>();
  private calls = 0;

  check(key: string, rule: WindowLimit, now: number = Date.now()): LimitResult {
    const since = now - rule.windowMs;
    const recent = (this.hits.get(key) ?? []).filter((at) => at > since);

    if (recent.length >= rule.limit) {
      this.hits.set(key, recent);
      // Free again when the oldest hit that keeps the window full leaves it.
      const oldest = recent[recent.length - rule.limit];
      return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((oldest + rule.windowMs - now) / 1000)) };
    }

    recent.push(now);
    // Re-insert so Map order = least recently used first (used by the size cap below).
    this.hits.delete(key);
    this.hits.set(key, recent);
    this.maintain(now, rule.windowMs);
    return { allowed: true, remaining: rule.limit - recent.length };
  }

  size(): number {
    return this.hits.size;
  }

  reset(): void {
    this.hits.clear();
  }

  private maintain(now: number, windowMs: number) {
    this.calls += 1;
    if (this.calls % 1000 === 0) {
      for (const [key, times] of this.hits) {
        if (!times.length || times[times.length - 1] <= now - windowMs) this.hits.delete(key);
      }
    }
    while (this.hits.size > MAX_KEYS) {
      const first = this.hits.keys().next().value;
      if (first === undefined) break;
      this.hits.delete(first);
    }
  }
}

// Requests in flight per address (councils running at the same time).
export class ConcurrencyLimiter {
  private running = new Map<string, number>();

  // Returns a release function, or null when the address already runs `max` requests.
  acquire(key: string, max: number): (() => void) | null {
    const current = this.running.get(key) ?? 0;
    if (current >= max) return null;
    this.running.set(key, current + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const left = (this.running.get(key) ?? 1) - 1;
      if (left > 0) this.running.set(key, left);
      else this.running.delete(key);
    };
  }

  count(key: string): number {
    return this.running.get(key) ?? 0;
  }

  reset(): void {
    this.running.clear();
  }
}

type AbuseState = {
  api: SlidingWindowLimiter;
  expensive: SlidingWindowLimiter;
  keyCheck: SlidingWindowLimiter;
  concurrent: ConcurrencyLimiter;
};

// One state per process. Next bundles the proxy and every route separately, so module-level
// variables would NOT be shared; globalThis is.
export function abuseState(): AbuseState {
  const holder = globalThis as typeof globalThis & { __councilAbuseState?: AbuseState };
  holder.__councilAbuseState ??= {
    api: new SlidingWindowLimiter(),
    expensive: new SlidingWindowLimiter(),
    keyCheck: new SlidingWindowLimiter(),
    concurrent: new ConcurrencyLimiter(),
  };
  return holder.__councilAbuseState;
}
