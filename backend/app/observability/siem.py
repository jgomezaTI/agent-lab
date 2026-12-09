from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
import hashlib
import json
import queue
import re
import threading
import time
from typing import Any, Mapping, Protocol
import urllib.error
import urllib.parse
import urllib.request

from backend.app.audit.events import redact_text, redact_value

from .metrics import MetricsRegistry

VALID_ALERT_SEVERITIES = frozenset({"low", "medium", "high", "critical"})
VALID_ALERT_CATEGORIES = frozenset(
    {
        "cross_tenant_denied",
        "prompt_injection_quarantined",
        "webhook_signature_denied",
        "circuit_breaker_open",
        "auth_failure_spike",
        "quota_exceeded",
        "server_revoked",
        "shadow_server_blocked",
    }
)
VALID_ALERT_PLANES = frozenset(
    {
        "control_plane",
        "mcp_gateway",
        "knowledge_mcp",
        "operational_mcp",
        "support_agent",
        "ops_console",
    }
)
_ALERT_ID_RE = re.compile(r"^alt_[a-f0-9]{16}$")


def make_alert_id(*parts: Any) -> str:
    raw = "|".join(str(p) for p in parts).encode("utf-8")
    return f"alt_{hashlib.sha256(raw).hexdigest()[:16]}"


@dataclass(frozen=True)
class SecurityAlertEvent:
    """Structured, secret- and PII-redacted SIEM-compatible security alert (FR-012, SC-007)."""

    alert_id: str
    severity: str
    category: str
    plane: str
    trace_id: str
    tenant_id: str
    product_id: str
    actor_id: str
    occurred_at: str
    redacted_summary: str
    metadata: Mapping[str, Any] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if not _ALERT_ID_RE.match(self.alert_id):
            raise ValueError(f"invalid alert_id: {self.alert_id!r}")
        if self.severity not in VALID_ALERT_SEVERITIES:
            raise ValueError(f"invalid alert severity: {self.severity!r}")
        if self.category not in VALID_ALERT_CATEGORIES:
            raise ValueError(f"invalid alert category: {self.category!r}")
        if self.plane not in VALID_ALERT_PLANES:
            raise ValueError(f"invalid alert plane: {self.plane!r}")
        if len(self.trace_id.strip()) < 4:
            raise ValueError("trace_id must have length >= 4")
        if len(self.redacted_summary.strip()) < 5:
            raise ValueError("redacted_summary must have length >= 5")

    @classmethod
    def create(
        cls,
        *,
        severity: str,
        category: str,
        plane: str,
        trace_id: str,
        tenant_id: str,
        product_id: str,
        actor_id: str,
        summary: str,
        metadata: Mapping[str, Any] | None = None,
    ) -> "SecurityAlertEvent":
        now = datetime.now(timezone.utc).isoformat()
        clean_trace = str(trace_id).strip() or "trc_unknown"
        if len(clean_trace) < 4:
            clean_trace = f"trc_{clean_trace}"
        clean_summary = redact_text(str(summary).strip())[:512]
        if len(clean_summary) < 5:
            clean_summary = f"Security alert: {category}"
        redacted_meta = redact_value(dict(metadata or {}))
        aid = make_alert_id(category, plane, clean_trace, tenant_id, now, time.monotonic_ns())
        return cls(
            alert_id=aid,
            severity=severity,
            category=category,
            plane=plane,
            trace_id=clean_trace,
            tenant_id=str(tenant_id).strip() or "_unknown",
            product_id=str(product_id).strip() or "_unknown",
            actor_id=str(actor_id).strip() or "unauthenticated",
            occurred_at=now,
            redacted_summary=clean_summary,
            metadata=redacted_meta,
        )

    def to_dict(self) -> dict[str, Any]:
        return {
            "alert_id": self.alert_id,
            "severity": self.severity,
            "category": self.category,
            "plane": self.plane,
            "trace_id": self.trace_id,
            "tenant_id": self.tenant_id,
            "product_id": self.product_id,
            "actor_id": self.actor_id,
            "occurred_at": self.occurred_at,
            "redacted_summary": self.redacted_summary,
            "metadata": dict(self.metadata),
        }


class SiemAlertExporterPort(Protocol):
    def export_alert(self, alert: SecurityAlertEvent) -> None: ...


class InMemorySiemExporter:
    """Thread-safe in-memory SIEM exporter for offline CI and verification."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self.alerts: list[dict[str, Any]] = []

    def export_alert(self, alert: SecurityAlertEvent) -> None:
        with self._lock:
            self.alerts.append(alert.to_dict())

    def snapshot(self) -> list[dict[str, Any]]:
        with self._lock:
            return list(self.alerts)


class HttpSiemWebhookExporter:
    """Stdlib HTTP/HTTPS JSON webhook SIEM exporter enforcing TLS in production_mode (FR-012)."""

    def __init__(
        self,
        *,
        webhook_url: str,
        api_token: str = "",
        production_mode: bool = False,
        timeout_seconds: float = 2.0,
    ) -> None:
        parsed = urllib.parse.urlsplit(webhook_url)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            raise ValueError(f"invalid SIEM webhook_url: {webhook_url!r}")
        if production_mode and parsed.scheme != "https":
            raise ValueError("production_mode requires HTTPS (TLS) for SIEM alert webhook (FR-012)")
        self.webhook_url = webhook_url
        self._api_token = api_token
        self.timeout_seconds = float(timeout_seconds)

    def export_alert(self, alert: SecurityAlertEvent) -> None:
        payload = json.dumps(alert.to_dict(), sort_keys=True, ensure_ascii=True).encode("utf-8")
        headers = {"Content-Type": "application/json", "Accept": "application/json"}
        if self._api_token:
            headers["Authorization"] = f"Bearer {self._api_token}"
        req = urllib.request.Request(self.webhook_url, data=payload, headers=headers, method="POST")
        with urllib.request.urlopen(req, timeout=self.timeout_seconds) as resp:
            if resp.status >= 400:
                raise RuntimeError(f"SIEM webhook returned HTTP {resp.status}")


class AsyncBoundedSiemDispatcher:
    """Non-blocking bounded-queue SIEM alert dispatcher immune to external SIEM sink outages (FR-012, SC-007)."""

    def __init__(
        self,
        *,
        exporter: SiemAlertExporterPort,
        metrics: MetricsRegistry | None = None,
        max_queue_size: int = 1024,
    ) -> None:
        self.exporter = exporter
        self.metrics = metrics
        self._queue: queue.Queue[SecurityAlertEvent | None] = queue.Queue(maxsize=max(1, int(max_queue_size)))
        self._stop_event = threading.Event()
        self.exported_count = 0
        self.error_count = 0
        self.dropped_count = 0
        self._lock = threading.RLock()
        self._worker = threading.Thread(target=self._run, name="agentlab-siem-dispatcher", daemon=True)
        self._worker.start()

    def emit(self, alert: SecurityAlertEvent) -> bool:
        """Non-blocking enqueue; never raises or delays live request paths even when SIEM sink is down."""
        try:
            self._queue.put_nowait(alert)
            return True
        except queue.Full:
            with self._lock:
                self.dropped_count += 1
            if self.metrics is not None:
                self.metrics.inc_counter("agentlab_siem_dropped_total", 1.0, labels={"category": alert.category})
            return False

    def emit_event(
        self,
        *,
        severity: str,
        category: str,
        plane: str,
        trace_id: str,
        tenant_id: str,
        product_id: str,
        actor_id: str,
        summary: str,
        metadata: Mapping[str, Any] | None = None,
    ) -> SecurityAlertEvent:
        alert = SecurityAlertEvent.create(
            severity=severity,
            category=category,
            plane=plane,
            trace_id=trace_id,
            tenant_id=tenant_id,
            product_id=product_id,
            actor_id=actor_id,
            summary=summary,
            metadata=metadata,
        )
        self.emit(alert)
        return alert

    def _run(self) -> None:
        while not self._stop_event.is_set():
            try:
                item = self._queue.get(timeout=0.1)
            except queue.Empty:
                continue
            if item is None:
                self._queue.task_done()
                break
            try:
                self.exporter.export_alert(item)
                with self._lock:
                    self.exported_count += 1
                if self.metrics is not None:
                    self.metrics.inc_counter("agentlab_siem_exported_total", 1.0, labels={"category": item.category})
            except Exception:
                with self._lock:
                    self.error_count += 1
                if self.metrics is not None:
                    self.metrics.inc_counter("agentlab_siem_export_errors_total", 1.0, labels={"category": item.category})
            finally:
                self._queue.task_done()

    def flush(self, timeout_seconds: float = 2.0) -> bool:
        deadline = time.monotonic() + max(0.05, timeout_seconds)
        while time.monotonic() < deadline:
            if self._queue.unfinished_tasks == 0:
                return True
            time.sleep(0.01)
        return self._queue.unfinished_tasks == 0

    def close(self) -> None:
        self._stop_event.set()
        try:
            self._queue.put_nowait(None)
        except queue.Full:
            pass
        if self._worker.is_alive():
            self._worker.join(timeout=1.0)
