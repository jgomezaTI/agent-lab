from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Mapping

from backend.app.knowledge.models import resolve_product_role
from backend.app.knowledge.ports import ObjectStoragePort
from backend.app.knowledge.store import SqliteKnowledgeStore
from backend.app.mcp.auth import RuntimeAuthContext
from backend.app.mcp.errors import RuntimeErrorException, SemanticRuntimeError

from .store import SqliteSupportStore, stable_prefixed_id


@dataclass(frozen=True)
class RetentionPolicyConfig:
    """Configurable per-data-class retention windows with per-tenant overrides (FR-010)."""

    memory_ttl_seconds: float = 3600.0
    expired_preview_retention_days: int = 7
    retired_doc_retention_days: int = 30
    audit_retention_days: int = 90
    tenant_audit_retention_days: Mapping[str, int] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if self.memory_ttl_seconds <= 0:
            raise ValueError("memory_ttl_seconds must be > 0")
        if self.expired_preview_retention_days < 0:
            raise ValueError("expired_preview_retention_days must be >= 0")
        if self.retired_doc_retention_days < 0:
            raise ValueError("retired_doc_retention_days must be >= 0")
        if self.audit_retention_days < 1 or self.audit_retention_days > 3650:
            raise ValueError("audit_retention_days must be within [1, 3650]")

    def audit_days_for_tenant(self, tenant_id: str | None) -> int:
        if tenant_id and tenant_id in self.tenant_audit_retention_days:
            return int(self.tenant_audit_retention_days[tenant_id])
        return self.audit_retention_days


class RetentionAndErasureService:
    """Automated retention sweeps and operator-confirmed physical erasure with tombstone receipts (FR-010, FR-011)."""

    def __init__(
        self,
        *,
        support_store: SqliteSupportStore,
        knowledge_store: SqliteKnowledgeStore | None = None,
        object_store: ObjectStoragePort | None = None,
        policy: RetentionPolicyConfig | None = None,
        clock: Callable[[], datetime] | None = None,
    ) -> None:
        self.support_store = support_store
        self.knowledge_store = knowledge_store
        self.object_store = object_store
        self.policy = policy or RetentionPolicyConfig()
        self._clock = clock or (lambda: datetime.now(timezone.utc))

    @staticmethod
    def _require_operator(auth: RuntimeAuthContext, *, action: str) -> str:
        try:
            role = resolve_product_role(auth.roles)
        except PermissionError as exc:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="permission_denied",
                    retryable=False,
                    safe_message=f"{action} requires operator role.",
                    trace_id=auth.trace_id,
                ),
                internal_reason=f"{action}_no_role",
            ) from exc
        if role != "operator":
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="permission_denied",
                    retryable=False,
                    safe_message=f"{action} is restricted strictly to the operator role.",
                    trace_id=auth.trace_id,
                ),
                internal_reason=f"{action}_operator_required:{role}",
            )
        return role

    def run_retention_cycle(
        self,
        auth: RuntimeAuthContext,
        *,
        tenant_id: str | None = None,
        reason: str = "Scheduled retention cycle",
    ) -> dict[str, Any]:
        """Idempotently purge expired memory, previews, retired docs/blobs, and aged audit events (FR-010)."""
        self._require_operator(auth, action="retention_cycle")
        if not reason.strip():
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="validation_error",
                    retryable=True,
                    safe_message="Retention cycle requires non-empty 'reason'.",
                    trace_id=auth.trace_id,
                )
            )
        now = self._clock()
        now_iso = now.isoformat()
        preview_cutoff = (now - timedelta(days=self.policy.expired_preview_retention_days)).isoformat()
        retired_cutoff = (now - timedelta(days=self.policy.retired_doc_retention_days)).isoformat()
        audit_days = self.policy.audit_days_for_tenant(tenant_id)
        audit_cutoff = (now - timedelta(days=audit_days)).isoformat()

        deleted_turns = self.support_store.purge_expired_memory(cutoff_iso=now_iso, tenant_id=tenant_id)
        deleted_previews = self.support_store.purge_expired_previews(cutoff_iso=preview_cutoff, tenant_id=tenant_id)
        deleted_support_audit = self.support_store.purge_audit_older_than(cutoff_iso=audit_cutoff, tenant_id=tenant_id)

        deleted_docs = 0
        deleted_secs = 0
        deleted_objs = 0
        deleted_k_audit = 0
        if self.knowledge_store is not None:
            retired_rows = self.knowledge_store.list_retired_documents_older_than(
                cutoff_iso=retired_cutoff,
                tenant_id=tenant_id,
            )
            for row in retired_rows:
                res = self.knowledge_store.purge_document_version(
                    tenant_id=row["tenant_id"],
                    product_id=row["product_id"],
                    document_id=row["document_id"],
                    product_version=row["product_version"],
                    locale=row["locale"],
                )
                deleted_docs += int(res["documents"])
                deleted_secs += int(res["sections"])
                obj_key = res.get("object_key")
                if obj_key and self.object_store is not None:
                    if self.object_store.delete_object(tenant_id=row["tenant_id"], object_key=obj_key):
                        deleted_objs += 1
            deleted_k_audit = self.knowledge_store.purge_audit_older_than(cutoff_iso=audit_cutoff, tenant_id=tenant_id)

        tombstone_until = (now + timedelta(days=audit_days)).isoformat()
        scope_tenant = tenant_id or "_all"
        receipt = {
            "receipt_id": stable_prefixed_id("prg", [auth.trace_id, scope_tenant, now_iso]),
            "operation_type": "retention_cycle",
            "trace_id": auth.trace_id,
            "tenant_id": scope_tenant,
            "target_actor_id": None,
            "executed_by": auth.actor_id,
            "reason": reason.strip(),
            "deleted_counts": {
                "documents": deleted_docs,
                "sections": deleted_secs,
                "custodied_objects": deleted_objs,
                "ingestion_jobs": 0,
                "thread_turns": deleted_turns,
                "operation_previews": deleted_previews,
                "audit_events": deleted_support_audit + deleted_k_audit,
            },
            "occurred_at": now_iso,
            "tombstone_retained_until": tombstone_until,
        }
        self.support_store.save_tombstone(receipt)
        self.support_store.append_audit_event(
            {
                "trace_id": auth.trace_id,
                "tenant_id": auth.customer_id,
                "product_id": auth.product_id,
                "actor_id": auth.actor_id,
                "role": "operator",
                "action": "retention_cycle",
                "outcome": "completed",
                "metadata": {"receipt_id": receipt["receipt_id"], "deleted_counts": receipt["deleted_counts"]},
            }
        )
        return receipt

    def execute_erasure(
        self,
        auth: RuntimeAuthContext,
        *,
        scope: str,
        tenant_id: str,
        confirm: bool,
        reason: str,
        target_actor_id: str | None = None,
    ) -> dict[str, Any]:
        """Operator-confirmed physical deletion of tenant or user data retaining only a redacted tombstone (FR-011)."""
        self._require_operator(auth, action="data_erasure")
        clean_scope = scope.strip().lower()
        clean_tenant = tenant_id.strip()
        clean_reason = reason.strip()

        if clean_scope not in {"tenant", "user"}:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="validation_error",
                    retryable=True,
                    safe_message="Erasure 'scope' must be 'tenant' or 'user'.",
                    trace_id=auth.trace_id,
                )
            )
        if not confirm:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="validation_error",
                    retryable=True,
                    safe_message="Explicit confirmation ('confirm': true) is required before physical erasure.",
                    trace_id=auth.trace_id,
                )
            )
        if not clean_tenant or len(clean_reason) < 3:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="validation_error",
                    retryable=True,
                    safe_message="Erasure requires non-empty 'tenant_id' and 'reason' (min length 3).",
                    trace_id=auth.trace_id,
                )
            )
        if clean_scope == "user" and not str(target_actor_id or "").strip():
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="validation_error",
                    retryable=True,
                    safe_message="User-level erasure requires 'target_actor_id'.",
                    trace_id=auth.trace_id,
                )
            )

        now = self._clock()
        now_iso = now.isoformat()
        audit_days = self.policy.audit_days_for_tenant(clean_tenant)
        tombstone_until = (now + timedelta(days=audit_days)).isoformat()

        deleted_docs = 0
        deleted_secs = 0
        deleted_objs = 0
        deleted_jobs = 0
        deleted_k_aud = 0

        if clean_scope == "tenant":
            sup_counts = self.support_store.erase_tenant_data(tenant_id=clean_tenant)
            if self.knowledge_store is not None:
                k_counts = self.knowledge_store.purge_tenant_knowledge(tenant_id=clean_tenant)
                deleted_docs = int(k_counts["documents"])
                deleted_secs = int(k_counts["sections"])
                deleted_jobs = int(k_counts["ingestion_jobs"])
                deleted_k_aud = int(k_counts["audit_events"])
                if self.object_store is not None:
                    for obj_key in k_counts["object_keys"]:
                        if self.object_store.delete_object(tenant_id=clean_tenant, object_key=obj_key):
                            deleted_objs += 1
            op_type = "tenant_offboarding"
            redacted_target = None
        else:
            clean_target = str(target_actor_id).strip()
            sup_counts = self.support_store.erase_user_data(tenant_id=clean_tenant, actor_id=clean_target)
            if self.knowledge_store is not None:
                deleted_k_aud = int(
                    self.knowledge_store.erase_user_audit(tenant_id=clean_tenant, actor_id=clean_target)
                )
            op_type = "user_erasure"
            # Preserve only opaque non-PII actor reference hash in tombstone
            redacted_target = stable_prefixed_id("usr", [clean_tenant, clean_target])

        receipt = {
            "receipt_id": stable_prefixed_id("ers", [auth.trace_id, clean_tenant, op_type, redacted_target or "", now_iso]),
            "operation_type": op_type,
            "trace_id": auth.trace_id,
            "tenant_id": clean_tenant,
            "target_actor_id": redacted_target,
            "executed_by": auth.actor_id,
            "reason": clean_reason,
            "deleted_counts": {
                "documents": deleted_docs,
                "sections": deleted_secs,
                "custodied_objects": deleted_objs,
                "ingestion_jobs": deleted_jobs,
                "thread_turns": int(sup_counts["thread_turns"]),
                "operation_previews": int(sup_counts["operation_previews"]),
                "audit_events": int(sup_counts["audit_events"]) + deleted_k_aud,
            },
            "occurred_at": now_iso,
            "tombstone_retained_until": tombstone_until,
        }
        self.support_store.save_tombstone(receipt)
        return receipt
