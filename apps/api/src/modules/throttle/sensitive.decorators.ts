import { SetMetadata } from "@nestjs/common";
import { SkipThrottle } from "@nestjs/throttler";

const SENSITIVE_ROUTE = "mas:sensitive-route";

/**
 * Marks auth, recovery, AI, and upload routes.
 * The global ThrottlerGuard still applies LOGIN_THROTTLE_LIMIT from the Zod config.
 * A @Throttle() override would ignore that value, so the skeleton uses this marker instead.
 */
export function SensitiveThrottle(): MethodDecorator {
  return SetMetadata(SENSITIVE_ROUTE, true);
}

/**
 * Container probes and the versioned health check: the global ThrottlerGuard keeps its buckets in
 * PostgreSQL, so a throttled probe would do database IO and fail with the database down (AC-05).
 */
export function UnthrottledProbe(): ClassDecorator {
  return SkipThrottle({ default: true });
}
