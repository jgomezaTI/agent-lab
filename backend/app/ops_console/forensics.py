from __future__ import annotations

import json
from typing import Any

from backend.app.audit.events import redact_value
from backend.app.gateway.store import SqliteGatewayStore
from backend.app.knowledge.models import resolve_product_role
from backend.app.knowledge.store import SqliteKnowledgeStore
from backend.app.mcp.auth import RuntimeAuthContext
from backend.app.mcp.errors import RuntimeErrorException, SemanticRuntimeError
from backend.app.observability.siem import AsyncBoundedSiemDispatcher
from backend.app.support.store import SqliteSupportStore


def _detect_anomaly(action: str, outcome: str, meta: dict[str, Any]) -> str | None:
    act = action.lower()
    out = outcome.lower()
    if out == "quarantined_suspicious" or "prompt_injection" in act:
        return "prompt_injection_quarantined"
    if "webhook_signature_denied" in act:
        return "webhook_signature_denied"
    if out == "circuit_open" or meta.get("cb_opened"):
        return "circuit_breaker_open"
    if out == "rate_limited" or "quota_exceeded" in str(meta.get("quota_dimension", "")):
        return "quota_exceeded"
    if out == "denied" and ("cross_tenant" in str(meta.get("reason", "")) or "cross_tenant" in str(meta.get("internal_reason", ""))):
        return "cross_tenant_denied"
    if out == "denied":
        return f"denied:{act}"
    return None


class ForensicTraceCorrelator:
    """Reconstructs chronological, redacted cross-plane trace timelines with strict tenant isolation (FR-010, SC-004)."""

    def __init__(
        self,
        *,
        provisioning_store: Any | None = None,
        gateway_store: SqliteGatewayStore | None = None,
        knowledge_store: SqliteKnowledgeStore | None = None,
        runtime_store: Any | None = None,
        support_store: SqliteSupportStore | None = None,
        siem: AsyncBoundedSiemDispatcher | None = None,
    ) -> None:
        self.provisioning_store = provisioning_store
        self.gateway_store = gateway_store
        self.knowledge_store = knowledge_store
        self.runtime_store = runtime_store
        self.support_store = support_store
        self.siem = siem

    @staticmethod
    def _effective_role(auth: RuntimeAuthContext) -> str:
        if "operator" in auth.roles or "runtime_operator" in auth.roles:
            return "operator"
        return resolve_product_role(auth.roles)

    def _require_ops_role(self, auth: RuntimeAuthContext) -> str:
        role = self._effective_role(auth)
        if role not in {"operator", "customer_admin"}:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="permission_denied",
                    retryable=False,
                    safe_message="Forensic trace access requires customer_admin or operator role.",
                    trace_id=auth.trace_id,
                ),
                internal_reason="forensics_end_user_denied",
            )
        return role

    @staticmethod
    def _normalize_event(plane: str, raw: dict[str, Any]) -> dict[str, Any]:
        clean = redact_value(dict(raw))
        meta = clean.get("metadata") if isinstance(clean.get("metadata"), dict) else {}
        action = str(clean.get("action") or clean.get("event_type") or "event")
        outcome = str(clean.get("outcome") or clean.get("status") or "unknown")
        tenant = str(clean.get("tenant_id") or clean.get("customer_id") or "_unknown")
        product = str(clean.get("product_id") or "_unknown")
        actor = str(clean.get("actor_id") or clean.get("actor") or "unknown")
        role = str(clean.get("role") or meta.get("role") or "unknown")
        occurred = str(clean.get("occurred_at") or clean.get("timestamp") or "")
        lat = clean.get("latency_ms")
        cost = float(clean.get("estimated_cost_usd") or meta.get("estimated_cost_usd") or 0.0)
        anomaly = _detect_anomaly(action, outcome, meta)
        return {
            "occurred_at": occurred,
            "plane": plane,
            "action": action,
            "outcome": outcome,
            "tenant_id": tenant,
            "product_id": product,
            "actor_id": actor,
            "role": role,
            "latency_ms": float(lat) if isinstance(lat, (int, float)) else None,
            "estimated_cost_usd": max(0.0, round(cost, 6)),
            "security_anomaly": anomaly,
            "metadata": meta,
            "_trace_id": str(clean.get("trace_id") or ""),
            "_citations": clean.get("citations") or meta.get("citations") or [],
        }

    def _collect_all_for_trace(self, trace_id: str) -> list[dict[str, Any]]:
        events: list[dict[str, Any]] = []

        if self.provisioning_store is not None:
            try:
                for ev in self.provisioning_store.list_audit_events(trace_id):
                    events.append(self._normalize_event("control_plane", ev))
            except Exception:
                pass

        if self.gateway_store is not None:
            for ev in self.gateway_store.query_audit_by_trace(trace_id=trace_id):
                events.append(self._normalize_event("mcp_gateway", ev))

        if self.knowledge_store is not None:
            with self.knowledge_store._lock:
                rows = self.knowledge_store._conn.execute(
                    "SELECT event_json FROM knowledge_audit_events WHERE trace_id = ? ORDER BY seq ASC",
                    (trace_id,),
                ).fetchall()
            for r in rows:
                events.append(self._normalize_event("knowledge_mcp", json.loads(r["event_json"])))

        if self.runtime_store is not None:
            with self.runtime_store._lock:
                rows = self.runtime_store._conn.execute(
                    "SELECT event_json FROM runtime_audit_events WHERE trace_id = ? ORDER BY seq ASC",
                    (trace_id,),
                ).fetchall()
            for r in rows:
                events.append(self._normalize_event("operational_mcp", json.loads(r["event_json"])))

        if self.support_store is not None:
            with self.support_store._lock:
                rows = self.support_store._conn.execute(
                    "SELECT event_json FROM support_audit_events WHERE trace_id = ? ORDER BY seq ASC",
                    (trace_id,),
                ).fetchall()
            for r in rows:
                events.append(self._normalize_event("support_agent", json.loads(r["event_json"])))

        events.sort(key=lambda e: (e["occurred_at"], e["plane"], e["action"]))
        return events

    def get_trace_timeline(self, auth: RuntimeAuthContext, *, trace_id: str) -> dict[str, Any] | None:
        role = self._require_ops_role(auth)
        all_events = self._collect_all_for_trace(trace_id)
        if not all_events:
            return None

        if role == "customer_admin":
            scoped = [e for e in all_events if e["tenant_id"] == auth.customer_id]
            if not scoped:
                # Foreign tenant trace probe -> emit SIEM alert and return None (404) without confirming existence
                if self.siem is not None:
                    self.siem.emit_event(
                        severity="high",
                        category="cross_tenant_denied",
                        plane="ops_console",
                        trace_id=auth.trace_id,
                        tenant_id=auth.customer_id,
                        product_id=auth.product_id,
                        actor_id=auth.actor_id,
                        summary=f"Cross-tenant forensic trace probe denied for tenant {auth.customer_id}",
                        metadata={"probed_trace_id": trace_id},
                    )
                return None
            events = scoped
        else:
            events = all_events

        tenants = [e["tenant_id"] for e in events if not e["tenant_id"].startswith("_")]
        products = [e["product_id"] for e in events if not e["product_id"].startswith("_")]
        actors = sorted({e["actor_id"] for e in events if e["actor_id"]})
        planes = sorted({e["plane"] for e in events})
        total_lat = round(sum(float(e["latency_ms"]) for e in events if e["latency_ms"] is not None), 3)
        total_cost = round(sum(float(e["estimated_cost_usd"]) for e in events), 6)
        anomalies = sorted({str(e["security_anomaly"]) for e in events if e["security_anomaly"]})
        citations: list[dict[str, Any]] = []
        for e in events:
            raw_cits = e.get("_citations")
            if isinstance(raw_cits, list):
                for c in raw_cits:
                    if isinstance(c, dict) and c not in citations:
                        citations.append(redact_value(c))

        public_events = [
            {
                "occurred_at": e["occurred_at"],
                "plane": e["plane"],
                "action": e["action"],
                "outcome": e["outcome"],
                "tenant_id": e["tenant_id"],
                "product_id": e["product_id"],
                "actor_id": e["actor_id"],
                "role": e["role"],
                "latency_ms": e["latency_ms"],
                "estimated_cost_usd": e["estimated_cost_usd"],
                "security_anomaly": e["security_anomaly"],
                "metadata": e["metadata"],
            }
            for e in events
        ]
        return {
            "trace_id": trace_id,
            "tenant_id": tenants[0] if tenants else events[0]["tenant_id"],
            "product_id": products[0] if products else events[0]["product_id"],
            "actor_ids": actors,
            "planes_involved": planes,
            "total_latency_ms": total_lat,
            "total_estimated_cost_usd": total_cost,
            "security_anomalies": anomalies,
            "citations": citations,
            "events": public_events,
        }

    def search_traces(
        self,
        auth: RuntimeAuthContext,
        *,
        tenant_id: str | None = None,
        product_id: str | None = None,
        actor_id: str | None = None,
        outcome: str | None = None,
        since: str | None = None,
        until: str | None = None,
        security_anomaly_only: bool = False,
        limit: int = 50,
    ) -> list[dict[str, Any]]:
        role = self._require_ops_role(auth)
        effective_tenant = auth.customer_id if role == "customer_admin" else tenant_id
        if role == "customer_admin" and tenant_id and tenant_id != auth.customer_id:
            if self.siem is not None:
                self.siem.emit_event(
                    severity="high",
                    category="cross_tenant_denied",
                    plane="ops_console",
                    trace_id=auth.trace_id,
                    tenant_id=auth.customer_id,
                    product_id=auth.product_id,
                    actor_id=auth.actor_id,
                    summary=f"Cross-tenant forensic search denied for tenant {auth.customer_id}",
                    metadata={"requested_tenant_id": tenant_id},
                )
            return []

        trace_ids: set[str] = set()
        if self.provisioning_store is not None:
            sql_p = "SELECT DISTINCT trace_id FROM audit_events WHERE 1=1"
            params_p: list[Any] = []
            if effective_tenant:
                sql_p += " AND customer_id = ?"
                params_p.append(effective_tenant)
            if product_id:
                sql_p += " AND product_id = ?"
                params_p.append(product_id)
            if actor_id:
                sql_p += " AND actor = ?"
                params_p.append(actor_id)
            if since:
                sql_p += " AND occurred_at >= ?"
                params_p.append(since)
            if until:
                sql_p += " AND occurred_at <= ?"
                params_p.append(until)
            sql_p += " ORDER BY seq DESC LIMIT ?"
            params_p.append(int(limit * 4))
            with self.provisioning_store._lock:
                conn_p = self.provisioning_store._connect()
                try:
                    rows_p = conn_p.execute(sql_p, tuple(params_p)).fetchall()
                finally:
                    self.provisioning_store._close_if_needed(conn_p)
            for r in rows_p:
                if r["trace_id"]:
                    trace_ids.add(str(r["trace_id"]))

        if self.gateway_store is not None:
            for ev in self.gateway_store.query_audit_events(
                tenant_id=effective_tenant,
                product_id=product_id,
                actor_id=actor_id,
                outcome=outcome,
                since=since,
                until=until,
                limit=limit * 4,
            ):
                if ev.get("trace_id"):
                    trace_ids.add(str(ev["trace_id"]))

        for store_obj, table, tenant_col in (
            (self.knowledge_store, "knowledge_audit_events", "tenant_id"),
            (self.runtime_store, "runtime_audit_events", "customer_id"),
            (self.support_store, "support_audit_events", "tenant_id"),
        ):
            if store_obj is None:
                continue
            sql = f"SELECT DISTINCT trace_id FROM {table} WHERE 1=1"
            params: list[Any] = []
            if effective_tenant:
                sql += f" AND {tenant_col} = ?"
                params.append(effective_tenant)
            if product_id:
                sql += " AND product_id = ?"
                params.append(product_id)
            if actor_id:
                sql += " AND actor_id = ?"
                params.append(actor_id)
            if outcome:
                sql += " AND outcome = ?"
                params.append(outcome)
            if since:
                sql += " AND occurred_at >= ?"
                params.append(since)
            if until:
                sql += " AND occurred_at <= ?"
                params.append(until)
            sql += " ORDER BY seq DESC LIMIT ?"
            params.append(int(limit * 4))
            with store_obj._lock:
                rows = store_obj._conn.execute(sql, tuple(params)).fetchall()
            for r in rows:
                if r["trace_id"]:
                    trace_ids.add(str(r["trace_id"]))

        summaries: list[dict[str, Any]] = []
        for tid in sorted(trace_ids):
            tl = self.get_trace_timeline(auth, trace_id=tid)
            if tl is None:
                continue
            if security_anomaly_only and not tl["security_anomalies"]:
                continue
            if outcome and not any(e["outcome"] == outcome for e in tl["events"]):
                continue
            summaries.append(
                {
                    "trace_id": tl["trace_id"],
                    "tenant_id": tl["tenant_id"],
                    "product_id": tl["product_id"],
                    "planes_involved": tl["planes_involved"],
                    "event_count": len(tl["events"]),
                    "total_latency_ms": tl["total_latency_ms"],
                    "total_estimated_cost_usd": tl["total_estimated_cost_usd"],
                    "security_anomalies": tl["security_anomalies"],
                }
            )
            if len(summaries) >= limit:
                break
        return summaries
