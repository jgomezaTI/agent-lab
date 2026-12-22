import { Injectable } from "@nestjs/common";
import { ThrottleRepository } from "./throttle.repository.js";

/** One fixed window: at most `limit` hits per `ttlMs`. */
export interface RateWindow {
  readonly ttlMs: number;
  readonly limit: number;
}

/**
 * Named buckets for routes that need their own bound on top of the global ThrottlerGuard (for example
 * the public Jira webhook, per caller and per connection). Same `rate_limit_buckets` table, so every
 * instance shares the count; keys never carry raw IPs or secrets.
 */
@Injectable()
export class RateLimiter {
  constructor(private readonly buckets: ThrottleRepository) {}

  /** Records one hit on `key` and answers whether it still fits the window. */
  async isAllowed(key: string, window: RateWindow): Promise<boolean> {
    const decision = await this.buckets.consume(`limit:${key}`, window.ttlMs, window.limit);
    return !decision.isBlocked;
  }

  /** Read-only check whether `key` has reached `limit` active hits in its current window. */
  isBlocked(key: string, limit: number): Promise<boolean> {
    return this.buckets.isBlocked(`limit:${key}`, limit);
  }
}
