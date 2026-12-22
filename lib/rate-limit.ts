export type RateLimitConfig = {
  requestBurst: number;
  requestRefillPerSecond: number;
  eventBurst: number;
  eventRefillPerSecond: number;
  maxKeys: number;
  now: () => number;
};

export type RateLimitCost = {
  requests?: number;
  events?: number;
};

export type RateLimitResult =
  | {
      allowed: true;
      remainingRequests: number;
      remainingEvents: number;
    }
  | {
      allowed: false;
      limitedBy: "requests" | "events";
      retryAfterSeconds: number;
      remainingRequests: number;
      remainingEvents: number;
    };

type Bucket = {
  requestTokens: number;
  eventTokens: number;
  updatedAt: number;
  lastSeenAt: number;
};

export const DEFAULT_RATE_LIMIT: RateLimitConfig = {
  requestBurst: 100,
  requestRefillPerSecond: 100,
  eventBurst: 6000,
  eventRefillPerSecond: 100,
  maxKeys: 10_000,
  now: () => Date.now(),
};

const STALE_AFTER_MS = 10 * 60 * 1000;

/**
 * In-memory token buckets, one pair per write key (project). This protects a
 * single Node process; a multi-instance deployment should move the same limits
 * to a shared store.
 */
export class RateLimiter {
  private readonly buckets = new Map<string, Bucket>();
  private readonly config: RateLimitConfig;

  constructor(config: Partial<RateLimitConfig> = {}) {
    this.config = { ...DEFAULT_RATE_LIMIT, ...config };
  }

  private refill(key: string): Bucket {
    const now = this.config.now();
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = {
        requestTokens: this.config.requestBurst,
        eventTokens: this.config.eventBurst,
        updatedAt: now,
        lastSeenAt: now,
      };
      this.buckets.set(key, bucket);
      this.sweep(now);
      return bucket;
    }

    const elapsedMs = Math.max(0, now - bucket.updatedAt);
    bucket.requestTokens = Math.min(
      this.config.requestBurst,
      bucket.requestTokens + (elapsedMs * this.config.requestRefillPerSecond) / 1000,
    );
    bucket.eventTokens = Math.min(
      this.config.eventBurst,
      bucket.eventTokens + (elapsedMs * this.config.eventRefillPerSecond) / 1000,
    );
    bucket.updatedAt = now;
    bucket.lastSeenAt = now;
    return bucket;
  }

  private sweep(now: number): void {
    if (this.buckets.size <= this.config.maxKeys) return;
    for (const [key, bucket] of this.buckets) {
      if (now - bucket.lastSeenAt > STALE_AFTER_MS) this.buckets.delete(key);
    }
    if (this.buckets.size <= this.config.maxKeys) return;
    const oldest = [...this.buckets.entries()].sort((a, b) => a[1].lastSeenAt - b[1].lastSeenAt);
    const excess = this.buckets.size - this.config.maxKeys;
    for (let i = 0; i < excess; i += 1) this.buckets.delete(oldest[i][0]);
  }

  consume(key: string, cost: RateLimitCost = {}): RateLimitResult {
    const requests = cost.requests ?? 0;
    const events = cost.events ?? 0;
    const bucket = this.refill(key);

    const requestWaitMs =
      requests > bucket.requestTokens
        ? ((requests - bucket.requestTokens) / this.config.requestRefillPerSecond) * 1000
        : 0;
    const eventWaitMs =
      events > bucket.eventTokens
        ? ((events - bucket.eventTokens) / this.config.eventRefillPerSecond) * 1000
        : 0;

    if (requestWaitMs > 0 || eventWaitMs > 0) {
      return {
        allowed: false,
        limitedBy: requestWaitMs >= eventWaitMs ? "requests" : "events",
        retryAfterSeconds: Math.max(1, Math.ceil(Math.max(requestWaitMs, eventWaitMs) / 1000)),
        remainingRequests: Math.floor(bucket.requestTokens),
        remainingEvents: Math.floor(bucket.eventTokens),
      };
    }

    bucket.requestTokens -= requests;
    bucket.eventTokens -= events;
    return {
      allowed: true,
      remainingRequests: Math.floor(bucket.requestTokens),
      remainingEvents: Math.floor(bucket.eventTokens),
    };
  }

  reset(): void {
    this.buckets.clear();
  }
}

let ingestLimiter: RateLimiter | null = null;

export function getIngestRateLimiter(): RateLimiter {
  if (!ingestLimiter) ingestLimiter = new RateLimiter();
  return ingestLimiter;
}

export function resetIngestRateLimiter(): void {
  ingestLimiter = null;
}

/** Test seam for swapping the process-wide limiter; production never calls this. */
export function setIngestRateLimiter(limiter: RateLimiter | null): void {
  ingestLimiter = limiter;
}
