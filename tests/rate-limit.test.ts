import { describe, expect, it } from "vitest";

import { DEFAULT_RATE_LIMIT, RateLimiter } from "@/lib/rate-limit";

function makeLimiter(overrides: Partial<ConstructorParameters<typeof RateLimiter>[0]> = {}) {
  let now = 1_000_000;
  const limiter = new RateLimiter({
    ...DEFAULT_RATE_LIMIT,
    now: () => now,
    ...overrides,
  });
  return {
    limiter,
    advance(ms: number) {
      now += ms;
    },
  };
}

describe("RateLimiter", () => {
  it("allows a 100-request burst, then rejects with Retry-After information", () => {
    const { limiter, advance } = makeLimiter();
    for (let i = 0; i < 100; i += 1) {
      const result = limiter.consume("project-a", { requests: 1 });
      expect(result.allowed).toBe(true);
    }
    const blocked = limiter.consume("project-a", { requests: 1 });
    expect(blocked.allowed).toBe(false);
    if (!blocked.allowed) {
      expect(blocked.limitedBy).toBe("requests");
      expect(blocked.retryAfterSeconds).toBe(1);
    }

    advance(10); // 100 tokens/sec refills one token in 10 ms
    expect(limiter.consume("project-a", { requests: 1 }).allowed).toBe(true);
    expect(limiter.consume("project-a", { requests: 1 }).allowed).toBe(false);
  });

  it("enforces the per-key event budget separately from requests", () => {
    const { limiter, advance } = makeLimiter();
    expect(limiter.consume("project-a", { events: 6000 }).allowed).toBe(true);
    const blocked = limiter.consume("project-a", { events: 1 });
    expect(blocked.allowed).toBe(false);
    if (!blocked.allowed) {
      expect(blocked.limitedBy).toBe("events");
      expect(blocked.retryAfterSeconds).toBe(1);
      expect(blocked.remainingRequests).toBe(100); // no request token was spent
    }

    // 100 events/sec refill: 6000 events take 60 seconds to come back.
    advance(20_000);
    expect(limiter.consume("project-a", { events: 1999 }).allowed).toBe(true);
    expect(limiter.consume("project-a", { events: 2 }).allowed).toBe(false);
    advance(10);
    expect(limiter.consume("project-a", { events: 1 }).allowed).toBe(true);
  });

  it("keeps buckets isolated per write key", () => {
    const { limiter } = makeLimiter();
    expect(limiter.consume("project-a", { requests: 100, events: 6000 }).allowed).toBe(true);
    expect(limiter.consume("project-a", { requests: 1 }).allowed).toBe(false);
    expect(limiter.consume("project-b", { requests: 1, events: 1 }).allowed).toBe(true);
  });

  it("reports the larger wait when both budgets are insufficient", () => {
    const { limiter, advance } = makeLimiter();
    expect(limiter.consume("k", { requests: 100, events: 6000 }).allowed).toBe(true);
    const blocked = limiter.consume("k", { requests: 100, events: 100 });
    expect(blocked.allowed).toBe(false);
    if (!blocked.allowed) {
      // 100 requests need 1s; 100 events need 1s as well.
      expect(blocked.retryAfterSeconds).toBe(1);
    }
    advance(5000);
    expect(limiter.consume("k", { requests: 100 }).allowed).toBe(true);
  });

  it("refills no faster than the configured burst capacity", () => {
    const { limiter, advance } = makeLimiter();
    expect(limiter.consume("k", { requests: 100 }).allowed).toBe(true);
    advance(60 * 60 * 1000);
    const result = limiter.consume("k", { requests: 100 });
    expect(result.allowed).toBe(true);
    if (result.allowed) expect(result.remainingRequests).toBe(0);
  });

  it("sweeps stale keys when the map exceeds its cap", () => {
    const { limiter, advance } = makeLimiter({ maxKeys: 3 });
    limiter.consume("old-1", { requests: 1 });
    limiter.consume("old-2", { requests: 1 });
    advance(11 * 60 * 1000);
    limiter.consume("fresh-1", { requests: 1 });
    limiter.consume("fresh-2", { requests: 1 });
    limiter.consume("fresh-3", { requests: 1 });
    expect(limiter.consume("fresh-1", { requests: 1 }).allowed).toBe(true);
  });
});
