from __future__ import annotations

import threading
import time
from typing import Any, Mapping

from backend.app.audit.events import redact_value
from backend.app.knowledge.models import resolve_product_role
from backend.app.mcp.auth import RuntimeAuthContext
from backend.app.mcp.errors import RuntimeErrorException, SemanticRuntimeError
from backend.app.observability.metrics import MetricsRegistry

from .models import (
    VALID_COMPENSATION_POLICIES,
    _HEX64_RE,
    BatchWriteItem,
    BatchWriteItemResult,
    BatchWriteReceipt,
    EntityStateResponse,
    MilestoneDatesResponse,
    PendingItemsResponse,
    SchemaDriftError,
    make_receipt_id,
    state_digest,
    utc_now_iso,
)
from .ports import PilotProductBackendPort


class PilotProductBridgeService:
    """Narrow operational bridge exposing approved read-only queries and compensating batch writes (008 FR-001..FR-003)."""

    def __init__(
        self,
        *,
        backend: PilotProductBackendPort,
        metrics: MetricsRegistry | None = None,
        max_batch_items: int = 200,
    ) -> None:
        self.backend = backend
        self.metrics = metrics or MetricsRegistry(service_name="pilot-product-bridge")
        self.max_batch_items = max(1, int(max_batch_items))
        self._audit_lock = threading.RLock()
        self.audit_events: list[dict[str, Any]] = []

    @staticmethod
    def _effective_role(auth: RuntimeAuthContext) -> str:
        if "operator" in auth.roles or "runtime_operator" in auth.roles:
            return "operator"
        return resolve_product_role(auth.roles)

    def _record_audit(
        self,
        *,
        auth: RuntimeAuthContext,
        role: str,
        action: str,
        outcome: str,
        latency_ms: float,
        metadata: Mapping[str, Any] | None = None,
    ) -> None:
        ev = redact_value(
            {
                "occurred_at": utc_now_iso(),
                "trace_id": auth.trace_id,
                "tenant_id": auth.customer_id,
                "product_id": auth.product_id,
                "actor_id": auth.actor_id,
                "role": role,
                "action": action,
                "outcome": outcome,
                "latency_ms": round(latency_ms, 3),
                "metadata": dict(metadata or {}),
            }
        )
        with self._audit_lock:
            self.audit_events.append(ev)
        self.metrics.record_request(
            plane="pilot_bridge",
            action=action,
            outcome=outcome,
            latency_ms=latency_ms,
            tenant_id=auth.customer_id,
        )

    def get_entity_state(
        self,
        auth: RuntimeAuthContext,
        *,
        entity_id: str,
        entity_type: str | None = None,
    ) -> EntityStateResponse:
        started = time.monotonic()
        role = self._effective_role(auth)
        clean_id = str(entity_id).strip()
        if len(clean_id) < 2:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="validation_error",
                    retryable=True,
                    safe_message="entity_id must have length >= 2.",
                    trace_id=auth.trace_id,
                )
            )
        raw = self.backend.fetch_entity_state(
            tenant_id=auth.customer_id,
            product_id=auth.product_id,
            entity_id=clean_id,
            entity_type=entity_type,
        )
        if raw is None:
            self._record_audit(
                auth=auth,
                role=role,
                action="get_entity_state",
                outcome="not_found",
                latency_ms=(time.monotonic() - started) * 1000.0,
                metadata={"entity_id": clean_id},
            )
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="tool_unavailable",
                    retryable=False,
                    safe_message=f"Entity '{clean_id}' not found in authorized (tenant, product) scope.",
                    trace_id=auth.trace_id,
                )
            )
        try:
            dto = EntityStateResponse.from_raw(raw)
        except SchemaDriftError as exc:
            self._record_audit(
                auth=auth,
                role=role,
                action="get_entity_state",
                outcome="schema_drift_error",
                latency_ms=(time.monotonic() - started) * 1000.0,
                metadata={"entity_id": clean_id, "error": str(exc)},
            )
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="connector_error",
                    retryable=False,
                    safe_message=f"Upstream product payload failed strict contract validation: {exc}",
                    trace_id=auth.trace_id,
                ),
                internal_reason="schema_drift_error",
            ) from exc

        if role == "end_user" and dto.owner_actor_id != auth.actor_id:
            self._record_audit(
                auth=auth,
                role=role,
                action="get_entity_state",
                outcome="denied",
                latency_ms=(time.monotonic() - started) * 1000.0,
                metadata={"entity_id": clean_id, "reason": "third_party_entity_denied"},
            )
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="permission_denied",
                    retryable=False,
                    safe_message="End users may only inspect their own authorized entities.",
                    trace_id=auth.trace_id,
                ),
                internal_reason="third_party_entity_denied",
            )

        self._record_audit(
            auth=auth,
            role=role,
            action="get_entity_state",
            outcome="allowed",
            latency_ms=(time.monotonic() - started) * 1000.0,
            metadata={"entity_id": clean_id, "entity_type": dto.entity_type},
        )
        return dto

    def get_milestone_dates(
        self,
        auth: RuntimeAuthContext,
        *,
        scope_id: str,
    ) -> MilestoneDatesResponse:
        started = time.monotonic()
        role = self._effective_role(auth)
        clean_scope = str(scope_id).strip()
        if len(clean_scope) < 2:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="validation_error",
                    retryable=True,
                    safe_message="scope_id must have length >= 2.",
                    trace_id=auth.trace_id,
                )
            )
        raw = self.backend.fetch_milestone_dates(
            tenant_id=auth.customer_id,
            product_id=auth.product_id,
            scope_id=clean_scope,
        )
        try:
            dto = MilestoneDatesResponse.from_raw(
                tenant_id=auth.customer_id,
                product_id=auth.product_id,
                scope_id=clean_scope,
                raw=raw,
            )
        except SchemaDriftError as exc:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="connector_error",
                    retryable=False,
                    safe_message=f"Upstream milestones failed strict contract validation: {exc}",
                    trace_id=auth.trace_id,
                ),
                internal_reason="schema_drift_error",
            ) from exc

        self._record_audit(
            auth=auth,
            role=role,
            action="get_milestone_dates",
            outcome="allowed",
            latency_ms=(time.monotonic() - started) * 1000.0,
            metadata={"scope_id": clean_scope, "count": len(dto.milestones)},
        )
        return dto

    def list_pending_items(
        self,
        auth: RuntimeAuthContext,
        *,
        target_actor_id: str | None = None,
    ) -> PendingItemsResponse:
        started = time.monotonic()
        role = self._effective_role(auth)
        if role == "end_user":
            if target_actor_id and target_actor_id != auth.actor_id:
                raise RuntimeErrorException(
                    SemanticRuntimeError(
                        category="permission_denied",
                        retryable=False,
                        safe_message="End users cannot list pending items for another user.",
                        trace_id=auth.trace_id,
                    )
                )
            effective_actor = auth.actor_id
        else:
            effective_actor = target_actor_id

        raw_items = self.backend.fetch_pending_items(
            tenant_id=auth.customer_id,
            product_id=auth.product_id,
            actor_id=effective_actor,
        )
        try:
            dto = PendingItemsResponse.from_raw(
                tenant_id=auth.customer_id,
                product_id=auth.product_id,
                actor_id=effective_actor or "_tenant_all",
                raw_items=raw_items,
            )
        except SchemaDriftError as exc:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="connector_error",
                    retryable=False,
                    safe_message=f"Upstream pending items failed strict contract validation: {exc}",
                    trace_id=auth.trace_id,
                ),
                internal_reason="schema_drift_error",
            ) from exc

        self._record_audit(
            auth=auth,
            role=role,
            action="list_pending_items",
            outcome="allowed",
            latency_ms=(time.monotonic() - started) * 1000.0,
            metadata={"count": len(dto.items)},
        )
        return dto

    def apply_confirmed_batch_update(
        self,
        auth: RuntimeAuthContext,
        *,
        preview_id: str,
        preview_digest: str,
        compensation_policy: str,
        items: list[BatchWriteItem] | list[Mapping[str, Any]],
    ) -> BatchWriteReceipt:
        """Apply confirmation-gated bounded batch update with reverse-order compensating rollback (FR-003, SC-001)."""
        started = time.monotonic()
        role = self._effective_role(auth)
        if role not in {"operator", "customer_admin"}:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="permission_denied",
                    retryable=False,
                    safe_message="Batch updates require customer_admin or operator role.",
                    trace_id=auth.trace_id,
                )
            )
        clean_preview_id = preview_id.strip()
        clean_digest = preview_digest.strip()
        if len(clean_preview_id) < 4 or not _HEX64_RE.match(clean_digest):
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="validation_error",
                    retryable=True,
                    safe_message="Confirmed batch update requires valid preview_id (len >= 4) and 64-char lowercase hex preview_digest.",
                    trace_id=auth.trace_id,
                )
            )
        if compensation_policy not in VALID_COMPENSATION_POLICIES:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="validation_error",
                    retryable=True,
                    safe_message=f"Unsupported compensation_policy: {compensation_policy!r}",
                    trace_id=auth.trace_id,
                )
            )
        if not items or len(items) > self.max_batch_items:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="validation_error",
                    retryable=True,
                    safe_message=f"Batch items must contain 1..{self.max_batch_items} entries.",
                    trace_id=auth.trace_id,
                )
            )

        parsed_items = [
            it if isinstance(it, BatchWriteItem) else BatchWriteItem(record_id=str(it["record_id"]), updates=dict(it["updates"]))
            for it in items
        ]

        applied: list[tuple[BatchWriteItem, dict[str, Any], str]] = []
        results: list[BatchWriteItemResult] = []
        had_failure = False

        for item in parsed_items:
            try:
                prev_snapshot = self.backend.apply_record_update(
                    tenant_id=auth.customer_id,
                    product_id=auth.product_id,
                    record_id=item.record_id,
                    updates=item.updates,
                )
                prev_dig = state_digest(prev_snapshot)
                applied.append((item, prev_snapshot, prev_dig))
                results.append(
                    BatchWriteItemResult(
                        record_id=item.record_id,
                        status="succeeded",
                        previous_state_digest=prev_dig,
                    )
                )
            except Exception as exc:
                had_failure = True
                results.append(
                    BatchWriteItemResult(
                        record_id=item.record_id,
                        status="failed",
                        error_summary=f"{type(exc).__name__}: {exc}",
                    )
                )
                if compensation_policy == "rollback_all":
                    break

        overall = "succeeded"
        if had_failure:
            if compensation_policy == "rollback_all":
                comp_failed = False
                comp_results: dict[str, BatchWriteItemResult] = {}
                for applied_item, prev_snap, prev_dig in reversed(applied):
                    try:
                        self.backend.compensate_record_update(
                            tenant_id=auth.customer_id,
                            product_id=auth.product_id,
                            record_id=applied_item.record_id,
                            previous_snapshot=prev_snap,
                        )
                        comp_results[applied_item.record_id] = BatchWriteItemResult(
                            record_id=applied_item.record_id,
                            status="compensated",
                            previous_state_digest=prev_dig,
                        )
                    except Exception as comp_exc:
                        comp_failed = True
                        comp_results[applied_item.record_id] = BatchWriteItemResult(
                            record_id=applied_item.record_id,
                            status="compensation_failed",
                            previous_state_digest=prev_dig,
                            error_summary=f"{type(comp_exc).__name__}: {comp_exc}",
                        )
                results = [comp_results.get(r.record_id, r) for r in results]
                overall = "failed" if comp_failed else "compensated"
            else:
                overall = "partial_reconciled"

        now = utc_now_iso()
        receipt = BatchWriteReceipt(
            receipt_id=make_receipt_id(auth.trace_id, auth.customer_id, auth.product_id, preview_id, now),
            trace_id=auth.trace_id,
            tenant_id=auth.customer_id,
            product_id=auth.product_id,
            preview_id=preview_id,
            preview_digest=preview_digest,
            compensation_policy=compensation_policy,
            overall_status=overall,
            items=tuple(results),
            occurred_at=now,
        )
        self._record_audit(
            auth=auth,
            role=role,
            action="apply_confirmed_batch_update",
            outcome=overall,
            latency_ms=(time.monotonic() - started) * 1000.0,
            metadata={
                "receipt_id": receipt.receipt_id,
                "preview_id": preview_id,
                "compensation_policy": compensation_policy,
                "item_count": len(results),
            },
        )
        return receipt


class PilotBridgeAssistedAdapter:
    """Adapter connecting 005 `AssistedOperationService` to `PilotProductBridgeService` with compensating rollback."""

    def __init__(self, bridge: PilotProductBridgeService, *, compensation_policy: str = "rollback_all") -> None:
        self.bridge = bridge
        self.compensation_policy = compensation_policy

    def apply_validated_batch(
        self,
        *,
        tenant_id: str,
        product_id: str,
        workflow_name: str,
        rows: list[dict[str, Any]],
        actor_id: str,
        trace_id: str,
        preview_id: str = "prv_bridge",
        preview_digest: str | None = None,
    ) -> dict[str, Any]:
        del workflow_name
        digest = preview_digest or state_digest({"tenant_id": tenant_id, "product_id": product_id, "rows": rows})
        auth = RuntimeAuthContext(
            actor_id=actor_id,
            issuer="agentlab_assisted_ops",
            audience="agentlab_pilot_bridge",
            customer_id=tenant_id,
            product_id=product_id,
            environment="staging",
            permissions=frozenset({"bridge:write"}),
            roles=frozenset({"customer_admin"}),
            trace_id=trace_id,
        )
        items = [
            BatchWriteItem(
                record_id=str(r.get("record_id") or r.get("student_id") or r.get("entity_id")),
                updates={k: v for k, v in r.items() if k not in {"record_id", "student_id", "entity_id"}},
            )
            for r in rows
        ]
        receipt = self.bridge.apply_confirmed_batch_update(
            auth,
            preview_id=preview_id,
            preview_digest=digest,
            compensation_policy=self.compensation_policy,
            items=items,
        )
        return receipt.to_dict()
