from __future__ import annotations

from collections import defaultdict
import math
import threading
from typing import Any, Mapping


def _label_key(labels: Mapping[str, str] | None) -> tuple[tuple[str, str], ...]:
    if not labels:
        return ()
    return tuple(sorted((str(k), str(v)) for k, v in labels.items()))


def _format_prom_labels(items: tuple[tuple[str, str], ...]) -> str:
    if not items:
        return ""
    parts = []
    for k, v in items:
        escaped = v.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n")
        parts.append(f'{k}="{escaped}"')
    return "{" + ",".join(parts) + "}"


def _percentile(values: list[float], pct: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = max(0, min(len(ordered) - 1, math.ceil((pct / 100.0) * len(ordered)) - 1))
    return round(ordered[idx], 3)


class MetricsRegistry:
    """Thread-safe zero-dependency observability metrics registry with Prometheus & JSON export (FR-012)."""

    def __init__(self, *, service_name: str = "agentlab", max_histogram_samples: int = 2000) -> None:
        self.service_name = service_name
        self.max_histogram_samples = max(100, int(max_histogram_samples))
        self._lock = threading.RLock()
        self._counters: dict[tuple[str, tuple[tuple[str, str], ...]], float] = defaultdict(float)
        self._gauges: dict[tuple[str, tuple[tuple[str, str], ...]], float] = {}
        self._histograms: dict[tuple[str, tuple[tuple[str, str], ...]], list[float]] = defaultdict(list)

    def inc_counter(self, name: str, amount: float = 1.0, *, labels: Mapping[str, str] | None = None) -> None:
        key = (name, _label_key(labels))
        with self._lock:
            self._counters[key] += float(amount)

    def set_gauge(self, name: str, value: float, *, labels: Mapping[str, str] | None = None) -> None:
        key = (name, _label_key(labels))
        with self._lock:
            self._gauges[key] = float(value)

    def observe_latency_ms(self, name: str, latency_ms: float, *, labels: Mapping[str, str] | None = None) -> None:
        key = (name, _label_key(labels))
        val = max(0.0, float(latency_ms))
        with self._lock:
            bucket = self._histograms[key]
            bucket.append(val)
            if len(bucket) > self.max_histogram_samples:
                del bucket[: len(bucket) - self.max_histogram_samples]

    def record_request(
        self,
        *,
        plane: str,
        action: str,
        outcome: str,
        latency_ms: float,
        tenant_id: str = "",
        estimated_cost_usd: float = 0.0,
    ) -> None:
        base_labels = {"plane": plane, "action": action, "outcome": outcome}
        self.inc_counter("agentlab_requests_total", 1.0, labels=base_labels)
        if outcome in {"error", "denied", "rate_limited", "circuit_open", "timeout"}:
            self.inc_counter("agentlab_errors_total", 1.0, labels=base_labels)
        if outcome == "rate_limited":
            self.inc_counter("agentlab_quota_denials_total", 1.0, labels={"plane": plane, "tenant_id": tenant_id or "_unknown"})
        self.observe_latency_ms("agentlab_request_latency_ms", latency_ms, labels={"plane": plane, "action": action})
        if estimated_cost_usd > 0.0:
            self.inc_counter(
                "agentlab_estimated_cost_usd_total",
                estimated_cost_usd,
                labels={"plane": plane, "tenant_id": tenant_id or "_unknown"},
            )

    def snapshot_json(self) -> dict[str, Any]:
        with self._lock:
            counters = [
                {"name": name, "labels": dict(lbls), "value": round(val, 6)}
                for (name, lbls), val in sorted(self._counters.items())
            ]
            gauges = [
                {"name": name, "labels": dict(lbls), "value": round(val, 6)}
                for (name, lbls), val in sorted(self._gauges.items())
            ]
            histograms = [
                {
                    "name": name,
                    "labels": dict(lbls),
                    "count": len(vals),
                    "p50_ms": _percentile(vals, 50.0),
                    "p95_ms": _percentile(vals, 95.0),
                    "max_ms": round(max(vals), 3) if vals else 0.0,
                }
                for (name, lbls), vals in sorted(self._histograms.items())
            ]
        return {
            "service": self.service_name,
            "counters": counters,
            "gauges": gauges,
            "histograms": histograms,
        }

    def export_prometheus(self) -> str:
        lines: list[str] = []
        with self._lock:
            seen_types: set[str] = set()
            for (name, lbls), val in sorted(self._counters.items()):
                if name not in seen_types:
                    lines.append(f"# TYPE {name} counter")
                    seen_types.add(name)
                lines.append(f"{name}{_format_prom_labels(lbls)} {val:.6f}")
            for (name, lbls), val in sorted(self._gauges.items()):
                if name not in seen_types:
                    lines.append(f"# TYPE {name} gauge")
                    seen_types.add(name)
                lines.append(f"{name}{_format_prom_labels(lbls)} {val:.6f}")
            for (name, lbls), vals in sorted(self._histograms.items()):
                if name not in seen_types:
                    lines.append(f"# TYPE {name} summary")
                    seen_types.add(name)
                base_dict = dict(lbls)
                p50_lbls = _label_key({**base_dict, "quantile": "0.5"})
                p95_lbls = _label_key({**base_dict, "quantile": "0.95"})
                lines.append(f"{name}{_format_prom_labels(p50_lbls)} {_percentile(vals, 50.0):.3f}")
                lines.append(f"{name}{_format_prom_labels(p95_lbls)} {_percentile(vals, 95.0):.3f}")
                lines.append(f"{name}_count{_format_prom_labels(lbls)} {len(vals)}")
        return "\n".join(lines) + ("\n" if lines else "")
