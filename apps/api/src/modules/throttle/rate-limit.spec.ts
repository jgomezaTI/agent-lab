import { describe, expect, it } from "vitest";
import { RateLimiter } from "./rate-limit.service.js";

describe("RateLimiter", () => {
  it("prefixes the bucket key, passes the window through and answers from the bucket decision", async () => {
    const calls: unknown[][] = [];
    let hits = 0;
    const buckets = {
      consume: (...args: unknown[]) => {
        calls.push(args);
        hits += 1;
        return Promise.resolve({ hits, expiresAt: new Date(0), isBlocked: hits > 2 });
      },
    };
    const limiter = new RateLimiter(buckets as never);
    const window = { ttlMs: 60_000, limit: 2 };
    const key = "jira-webhook:caller:ab";
    const answers = [await limiter.isAllowed(key, window), await limiter.isAllowed(key, window), await limiter.isAllowed(key, window)];
    expect(answers).toEqual([true, true, false]);
    expect(calls[0]).toEqual(["limit:jira-webhook:caller:ab", 60_000, 2]);
  });

  it("delegates read-only lockout checks to ThrottleRepository.isBlocked", async () => {
    const calls: unknown[] = [];
    const buckets = {
      isBlocked: (key: string, limit: number) => {
        calls.push([key, limit]);
        return Promise.resolve(true);
      },
    };
    const limiter = new RateLimiter(buckets as never);
    expect(await limiter.isBlocked("login-account:abc", 5)).toBe(true);
    expect(calls).toEqual([["limit:login-account:abc", 5]]);
  });
});
