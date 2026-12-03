from __future__ import annotations

from collections import deque
import hashlib
import json
import threading
import time
from typing import Any, Callable

from .errors import RuntimeErrorException, SemanticRuntimeError


def canonical_args_hash(arguments: dict[str, Any]) -> str:
    canonical = json.dumps(arguments, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


class MultiScopeRateLimiter:
    """Thread-safe sliding-window rate limiter supporting caller, customer+tool, and connector scopes (FR-013)."""

    def __init__(
        self,
        *,
        window_seconds: float = 60.0,
        clock: Callable[[], float] | None = None,
    ) -> None:
        self.window_seconds = float(window_seconds)
        self._clock = clock or time.monotonic
        self._lock = threading.Lock()
        self._buckets: dict[str, deque[float]] = {}

    def check_and_consume(self, scope_key: str, *, limit_rpm: int) -> float | None:
        """Return `None` if allowed, or `retry_after_seconds` when rate limit is exceeded."""
        now = float(self._clock())
        cutoff = now - self.window_seconds
        with self._lock:
            bucket = self._buckets.setdefault(scope_key, deque())
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= limit_rpm:
                oldest = bucket[0]
                return max(0.05, self.window_seconds - (now - oldest))
            bucket.append(now)
            return None


class TraceLoopGuard:
    """Enforces configurable per-trace invocation cap and identical-failure loop protection (FR-008)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._trace_calls: dict[str, int] = {}
        self._identical_failures: dict[tuple[str, str, str], int] = {}

    def check_and_consume_call(
        self,
        *,
        trace_id: str,
        tool_name: str,
        args_hash: str,
        max_calls_per_trace: int,
        max_identical_failures: int,
    ) -> None:
        with self._lock:
            fail_key = (trace_id, tool_name, args_hash)
            prior_failures = self._identical_failures.get(fail_key, 0)
            if prior_failures >= max_identical_failures:
                raise RuntimeErrorException(
                    SemanticRuntimeError(
                        category="quota_exceeded",
                        retryable=False,
                        safe_message=(
                            f"Repeated identical failing calls to '{tool_name}' reached the configured "
                            f"limit ({max_identical_failures}); halting retry loop."
                        ),
                        trace_id=trace_id,
                        hint={"action": "halt_and_adjust_plan", "max_identical_failures": max_identical_failures},
                    ),
                    internal_reason=f"max_identical_failures_exceeded:{tool_name}:{prior_failures}",
                )

            current_calls = self._trace_calls.get(trace_id, 0)
            if current_calls >= max_calls_per_trace:
                raise RuntimeErrorException(
                    SemanticRuntimeError(
                        category="quota_exceeded",
                        retryable=False,
                        safe_message=(
                            f"Trace tool invocation quota exceeded ({max_calls_per_trace} calls per trace)."
                        ),
                        trace_id=trace_id,
                        hint={"action": "halt_tool_loop", "max_calls_per_trace": max_calls_per_trace},
                    ),
                    internal_reason=f"max_calls_per_trace_exceeded:{current_calls}",
                )
            self._trace_calls[trace_id] = current_calls + 1

    def record_failure(self, *, trace_id: str, tool_name: str, args_hash: str) -> int:
        with self._lock:
            fail_key = (trace_id, tool_name, args_hash)
            count = self._identical_failures.get(fail_key, 0) + 1
            self._identical_failures[fail_key] = count
            return count

    def record_success(self, *, trace_id: str, tool_name: str, args_hash: str) -> None:
        with self._lock:
            self._identical_failures.pop((trace_id, tool_name, args_hash), None)
