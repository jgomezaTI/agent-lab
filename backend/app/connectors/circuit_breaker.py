from __future__ import annotations

from dataclasses import dataclass
import threading
import time
from typing import Callable


@dataclass
class _CircuitState:
    state: str = "closed"  # closed | open | half_open
    consecutive_failures: int = 0
    opened_at: float = 0.0
    probe_in_flight: bool = False


class ConnectorCircuitBreaker:
    """Thread-safe 3-state (closed / open / half_open) circuit breaker isolated per connector scope."""

    def __init__(self, *, clock: Callable[[], float] | None = None) -> None:
        self._clock = clock or time.monotonic
        self._lock = threading.Lock()
        self._circuits: dict[tuple[str, str, str, str], _CircuitState] = {}

    def get_state(self, key: tuple[str, str, str, str]) -> str:
        with self._lock:
            circuit = self._circuits.get(key)
            return circuit.state if circuit is not None else "closed"

    def before_call(
        self,
        key: tuple[str, str, str, str],
        *,
        cooldown_seconds: float,
    ) -> float | None:
        """Return `None` if call may proceed, or `retry_after_seconds` if circuit rejects the call."""
        now = float(self._clock())
        with self._lock:
            circuit = self._circuits.get(key)
            if circuit is None or circuit.state == "closed":
                return None

            if circuit.state == "open":
                elapsed = now - circuit.opened_at
                remaining = cooldown_seconds - elapsed
                if remaining > 0:
                    return max(0.001, remaining)
                # Cooldown expired: transition to half_open and admit a single probe
                circuit.state = "half_open"
                circuit.probe_in_flight = True
                return None

            # state == "half_open"
            if circuit.probe_in_flight:
                return max(0.5, min(cooldown_seconds, 5.0))
            circuit.probe_in_flight = True
            return None

    def record_success(self, key: tuple[str, str, str, str]) -> None:
        with self._lock:
            circuit = self._circuits.get(key)
            if circuit is None:
                return
            circuit.state = "closed"
            circuit.consecutive_failures = 0
            circuit.opened_at = 0.0
            circuit.probe_in_flight = False

    def record_failure(
        self,
        key: tuple[str, str, str, str],
        *,
        failure_threshold: int,
    ) -> str:
        now = float(self._clock())
        with self._lock:
            circuit = self._circuits.setdefault(key, _CircuitState())
            if circuit.state == "half_open":
                circuit.state = "open"
                circuit.opened_at = now
                circuit.probe_in_flight = False
                circuit.consecutive_failures = max(circuit.consecutive_failures + 1, failure_threshold)
                return circuit.state

            circuit.consecutive_failures += 1
            if circuit.consecutive_failures >= failure_threshold:
                circuit.state = "open"
                circuit.opened_at = now
                circuit.probe_in_flight = False
            return circuit.state
