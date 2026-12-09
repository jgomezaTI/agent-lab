from __future__ import annotations

from collections import defaultdict, deque
from contextlib import contextmanager
from datetime import datetime, timezone
import threading
import time
from typing import Callable, Iterator

from .models import GatewayQuotaPolicy
from .ports import QuotaStorePort


class QuotaExceededError(RuntimeError):
    """Raised when a tenant, agent, or user exceeds Gateway rate, concurrency, token, or cost quotas (FR-004)."""

    def __init__(self, message: str, *, retry_after_seconds: float, quota_dimension: str) -> None:
        super().__init__(message)
        self.retry_after_seconds = max(0.5, float(retry_after_seconds))
        self.quota_dimension = quota_dimension


class GatewayQuotaManager:
    """Thread-safe centralized rate, concurrency, call, token, and cost budget enforcer (FR-004, SC-002)."""

    def __init__(
        self,
        *,
        store: QuotaStorePort,
        clock: Callable[[], float] | None = None,
        utc_day_fn: Callable[[], str] | None = None,
    ) -> None:
        self.store = store
        self._clock = clock or time.monotonic
        self._utc_day = utc_day_fn or (lambda: datetime.now(timezone.utc).strftime("%Y-%m-%d"))
        self._lock = threading.RLock()
        self._rpm_windows: dict[str, deque[float]] = defaultdict(deque)
        self._in_flight: dict[str, int] = defaultdict(int)
        self._daily_calls: dict[tuple[str, str], int] = defaultdict(int)
        self._daily_tokens: dict[tuple[str, str], int] = defaultdict(int)
        self._daily_cost: dict[tuple[str, str], float] = defaultdict(float)

    @staticmethod
    def _bucket_key(
        policy: GatewayQuotaPolicy,
        *,
        tenant_id: str,
        product_id: str,
        agent_id: str,
        actor_id: str,
        role: str,
    ) -> str:
        t = tenant_id if policy.tenant_id != "*" else tenant_id
        p = product_id if policy.product_id != "*" else "*"
        ag = (agent_id or "*") if policy.agent_id != "*" else "*"
        ac = (actor_id or "*") if policy.actor_id != "*" else "*"
        rl = role if policy.role != "*" else "*"
        return f"{policy.policy_id}|{t}|{p}|{ag}|{ac}|{rl}"

    @contextmanager
    def acquire(
        self,
        *,
        tenant_id: str,
        product_id: str,
        agent_id: str,
        actor_id: str,
        role: str,
        estimated_cost_usd: float = 0.0,
        estimated_tokens: int = 0,
    ) -> Iterator[GatewayQuotaPolicy | None]:
        policy = self.store.get_effective_quota_policy(
            tenant_id=tenant_id,
            product_id=product_id,
            agent_id=agent_id,
            actor_id=actor_id,
            role=role,
        )
        if policy is None:
            yield None
            return

        bucket = self._bucket_key(
            policy,
            tenant_id=tenant_id,
            product_id=product_id,
            agent_id=agent_id,
            actor_id=actor_id,
            role=role,
        )
        now = float(self._clock())
        day = self._utc_day()
        day_key = (bucket, day)

        with self._lock:
            # 1. Concurrency cap
            if self._in_flight[bucket] >= policy.max_concurrent_requests:
                raise QuotaExceededError(
                    f"Concurrency quota exceeded ({policy.max_concurrent_requests} active requests).",
                    retry_after_seconds=2.0,
                    quota_dimension="concurrency",
                )

            # 2. Sliding 60s RPM window
            window = self._rpm_windows[bucket]
            cutoff = now - 60.0
            while window and window[0] <= cutoff:
                window.popleft()
            if len(window) >= policy.max_requests_per_minute:
                retry_after = max(1.0, 60.0 - (now - window[0]))
                raise QuotaExceededError(
                    f"Rate limit exceeded ({policy.max_requests_per_minute} requests/min).",
                    retry_after_seconds=round(retry_after, 2),
                    quota_dimension="rpm",
                )

            # 3. Daily call budget
            if self._daily_calls[day_key] >= policy.max_daily_calls:
                raise QuotaExceededError(
                    f"Daily call quota exceeded ({policy.max_daily_calls} calls/day).",
                    retry_after_seconds=60.0,
                    quota_dimension="daily_calls",
                )

            # 4. Daily token budget (optional)
            if policy.max_daily_tokens is not None and (
                self._daily_tokens[day_key] + max(0, int(estimated_tokens)) > policy.max_daily_tokens
            ):
                raise QuotaExceededError(
                    f"Daily token budget exceeded ({policy.max_daily_tokens} tokens/day).",
                    retry_after_seconds=60.0,
                    quota_dimension="daily_tokens",
                )

            # 5. Daily cost budget
            if policy.max_daily_cost_usd > 0.0 and (
                self._daily_cost[day_key] + max(0.0, float(estimated_cost_usd)) > policy.max_daily_cost_usd + 1e-9
            ):
                raise QuotaExceededError(
                    f"Daily cost budget exceeded (${policy.max_daily_cost_usd:.4f}/day).",
                    retry_after_seconds=60.0,
                    quota_dimension="daily_cost_usd",
                )

            # Reserve slot & record usage
            window.append(now)
            self._in_flight[bucket] += 1
            self._daily_calls[day_key] += 1
            self._daily_tokens[day_key] += max(0, int(estimated_tokens))
            self._daily_cost[day_key] += max(0.0, float(estimated_cost_usd))

        try:
            yield policy
        finally:
            with self._lock:
                self._in_flight[bucket] = max(0, self._in_flight[bucket] - 1)

    def active_concurrency(self) -> int:
        with self._lock:
            return sum(self._in_flight.values())
