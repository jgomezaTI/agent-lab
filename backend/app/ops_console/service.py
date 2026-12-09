from __future__ import annotations

import base64
import hashlib
from typing import Any

from backend.app.audit.events import AuditEvent
from backend.app.gateway.service import McpGatewayService
from backend.app.knowledge.models import resolve_product_role
from backend.app.knowledge.service import KnowledgeService
from backend.app.mcp.auth import RuntimeAuthContext
from backend.app.mcp.errors import RuntimeErrorException, SemanticRuntimeError
from backend.app.observability.metrics import MetricsRegistry
from backend.app.observability.siem import AsyncBoundedSiemDispatcher
from backend.app.storage.sqlite_store import ConflictError, FourEyesViolationError, NotFoundError
from backend.app.support.store import SqliteSupportStore

from .forensics import ForensicTraceCorrelator


class OpsConsoleService:
    """RBAC-governed Governance Operations Console aggregating 003-007 queues with optimistic concurrency (FR-006..FR-010)."""

    def __init__(
        self,
        *,
        provisioning_store: Any | None = None,
        knowledge_service: KnowledgeService | None = None,
        gateway_service: McpGatewayService | None = None,
        support_store: SqliteSupportStore | None = None,
        runtime_store: Any | None = None,
        forensics: ForensicTraceCorrelator | None = None,
        metrics: MetricsRegistry | None = None,
        siem: AsyncBoundedSiemDispatcher | None = None,
    ) -> None:
        self.provisioning_store = provisioning_store
        self.knowledge_service = knowledge_service
        self.gateway_service = gateway_service
        self.support_store = support_store
        self.runtime_store = runtime_store
        self.metrics = metrics or MetricsRegistry(service_name="ops-console")
        self.siem = siem
        self.forensics = forensics or ForensicTraceCorrelator(
            provisioning_store=provisioning_store,
            gateway_store=gateway_service.store if gateway_service is not None else None,
            knowledge_store=knowledge_service.store if knowledge_service is not None else None,
            runtime_store=runtime_store,
            support_store=support_store,
            siem=siem,
        )

    @staticmethod
    def _effective_role(auth: RuntimeAuthContext) -> str:
        if "operator" in auth.roles or "runtime_operator" in auth.roles:
            return "operator"
        return resolve_product_role(auth.roles)

    def _require_console_role(self, auth: RuntimeAuthContext, *, action: str) -> str:
        role = self._effective_role(auth)
        if role not in {"operator", "customer_admin"}:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="permission_denied",
                    retryable=False,
                    safe_message=f"Operations Console action '{action}' denies end_user access by default.",
                    trace_id=auth.trace_id,
                ),
                internal_reason=f"ops_console_role_denied:{role}",
            )
        return role

    def _emit_cross_tenant_denied(self, auth: RuntimeAuthContext, *, target_tenant: str, item_id: str) -> None:
        if self.siem is not None:
            self.siem.emit_event(
                severity="high",
                category="cross_tenant_denied",
                plane="ops_console",
                trace_id=auth.trace_id,
                tenant_id=auth.customer_id,
                product_id=auth.product_id,
                actor_id=auth.actor_id,
                summary=f"Ops Console cross-tenant access denied for {auth.customer_id} targeting {item_id}",
                metadata={"target_tenant": target_tenant, "item_id": item_id},
            )

    def list_review_queues(self, auth: RuntimeAuthContext) -> dict[str, Any]:
        role = self._require_console_role(auth, action="list_review_queues")
        tenant_filter = None if role == "operator" else auth.customer_id

        tool_proposals: list[dict[str, Any]] = []
        if self.provisioning_store is not None:
            runs = self.provisioning_store.list_runs(
                customer_ids={tenant_filter} if tenant_filter else None,
            )
            for run in runs:
                if run.state not in {"review", "published", "approved", "rejected"}:
                    continue
                digest = run.latest_revision.package_digest if run.latest_revision else run.run_id
                actions = ["approve", "reject"] if run.state == "review" else []
                tool_proposals.append(
                    {
                        "item_id": run.run_id,
                        "item_type": "tool_proposal",
                        "tenant_id": run.customer_id,
                        "product_id": run.product_id,
                        "title": run.request_text or run.proposal_id or run.run_id,
                        "status": run.state,
                        "version_token": digest,
                        "findings": [f"risk_tier={run.risk_tier}", f"state={run.state}"],
                        "available_actions": actions,
                        "created_at": run.started_at,
                    }
                )

        quarantined_docs: list[dict[str, Any]] = []
        unreadable_docs: list[dict[str, Any]] = []
        document_versions: list[dict[str, Any]] = []
        if self.knowledge_service is not None:
            docs = self.knowledge_service.store.list_documents_by_status(tenant_id=tenant_filter)
            for doc in docs:
                composite_id = f"{doc.document_id}:{doc.product_version}:{doc.locale}"
                if doc.lifecycle_status == "quarantined_suspicious":
                    quarantined_docs.append(
                        {
                            "item_id": composite_id,
                            "item_type": "quarantined_document",
                            "tenant_id": doc.tenant_id,
                            "product_id": doc.product_id,
                            "title": doc.title,
                            "status": doc.lifecycle_status,
                            "version_token": doc.updated_at,
                            "findings": list(doc.security_findings) or ["prompt_injection_flagged"],
                            "available_actions": ["release_after_remediation", "retire"],
                            "created_at": doc.created_at,
                        }
                    )
                elif doc.lifecycle_status == "failed_unreadable":
                    unreadable_docs.append(
                        {
                            "item_id": composite_id,
                            "item_type": "unreadable_document",
                            "tenant_id": doc.tenant_id,
                            "product_id": doc.product_id,
                            "title": doc.title,
                            "status": doc.lifecycle_status,
                            "version_token": doc.updated_at,
                            "findings": ["unreadable_or_corrupt_source"],
                            "available_actions": ["release_after_remediation", "retire"],
                            "created_at": doc.created_at,
                        }
                    )
                elif doc.lifecycle_status in {"published", "retired"}:
                    document_versions.append(
                        {
                            "item_id": composite_id,
                            "item_type": "published_document" if doc.lifecycle_status == "published" else "retired_document",
                            "tenant_id": doc.tenant_id,
                            "product_id": doc.product_id,
                            "title": doc.title,
                            "status": doc.lifecycle_status,
                            "version_token": doc.updated_at,
                            "findings": [f"format={doc.source_format}", f"classification={doc.classification}"],
                            "available_actions": ["retire"] if doc.lifecycle_status == "published" else [],
                            "created_at": doc.created_at,
                        }
                    )

        assisted_previews: list[dict[str, Any]] = []
        if self.support_store is not None:
            sql = "SELECT * FROM operation_previews"
            params: tuple[Any, ...] = ()
            if tenant_filter:
                sql += " WHERE tenant_id = ?"
                params = (tenant_filter,)
            sql += " ORDER BY updated_at DESC LIMIT 100"
            with self.support_store._lock:
                rows = self.support_store._conn.execute(sql, params).fetchall()
            for r in rows:
                assisted_previews.append(
                    {
                        "item_id": r["preview_id"],
                        "item_type": "assisted_operation_preview",
                        "tenant_id": r["tenant_id"],
                        "product_id": r["product_id"],
                        "title": r["workflow_name"],
                        "status": r["status"],
                        "version_token": r["preview_digest"],
                        "findings": [f"actor={r['authorized_actor_id']}", f"expires_at={r['expires_at']}"],
                        "available_actions": [],
                        "created_at": r["created_at"],
                    }
                )

        registered_servers: list[dict[str, Any]] = []
        registered_capabilities: list[dict[str, Any]] = []
        if self.gateway_service is not None:
            for srv in self.gateway_service.store.list_servers(tenant_id=tenant_filter):
                registered_servers.append(
                    {
                        "item_id": srv.server_id,
                        "item_type": "registered_server",
                        "tenant_id": srv.allowed_tenants[0],
                        "product_id": srv.allowed_products[0],
                        "title": srv.display_name,
                        "status": srv.status,
                        "version_token": srv.version_token,
                        "findings": [f"transport={srv.transport_type}", f"tools={len(srv.allowed_tools)}"],
                        "available_actions": ["disable_server", "revoke_server", "enable_server"] if role == "operator" else [],
                        "created_at": srv.updated_at,
                    }
                )
            allowed_srv_ids = {s["item_id"] for s in registered_servers}
            for cap in self.gateway_service.store.list_capabilities():
                if cap.server_id not in allowed_srv_ids:
                    continue
                registered_capabilities.append(
                    {
                        "item_id": cap.capability_id,
                        "item_type": "capability",
                        "tenant_id": tenant_filter or "*",
                        "product_id": "*",
                        "title": cap.tool_name,
                        "status": cap.status,
                        "version_token": cap.version_token,
                        "findings": [f"server={cap.server_id}", f"transport={cap.transport_type}"],
                        "available_actions": ["disable_tool", "revoke_tool", "enable_tool"] if role == "operator" else [],
                        "created_at": cap.updated_at,
                    }
                )

        return {
            "trace_id": auth.trace_id,
            "role": role,
            "tenant_scope": "*" if role == "operator" else auth.customer_id,
            "queues": {
                "tool_proposals": tool_proposals,
                "quarantined_documents": quarantined_docs,
                "unreadable_documents": unreadable_docs,
                "document_versions": document_versions,
                "assisted_operation_previews": assisted_previews,
                "registered_servers": registered_servers,
                "capabilities": registered_capabilities,
            },
        }

    def submit_decision(
        self,
        auth: RuntimeAuthContext,
        *,
        item_type: str,
        item_id: str,
        action: str,
        expected_version_token: str,
        reason: str,
        tenant_id: str | None = None,
        product_id: str | None = None,
        remediated_content_base64: str | None = None,
    ) -> dict[str, Any]:
        role = self._require_console_role(auth, action="submit_decision")
        clean_reason = str(reason).strip()
        if len(clean_reason) < 3:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="validation_error",
                    retryable=True,
                    safe_message="Governance decisions require a mandatory 'reason' (min length 3).",
                    trace_id=auth.trace_id,
                )
            )
        if not str(expected_version_token).strip():
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="validation_error",
                    retryable=True,
                    safe_message="Governance decisions require 'expected_version_token' for optimistic concurrency.",
                    trace_id=auth.trace_id,
                )
            )

        if item_type == "tool_proposal":
            if self.provisioning_store is None:
                raise RuntimeErrorException(
                    SemanticRuntimeError(
                        category="tool_unavailable",
                        retryable=False,
                        safe_message="Provisioning store is not configured.",
                        trace_id=auth.trace_id,
                    )
                )
            if action not in {"approve", "reject"}:
                raise RuntimeErrorException(
                    SemanticRuntimeError(
                        category="validation_error",
                        retryable=True,
                        safe_message="Tool proposal supports 'approve' or 'reject'.",
                        trace_id=auth.trace_id,
                    )
                )
            run = self.provisioning_store.get_run(item_id)
            if run is None:
                raise RuntimeErrorException(
                    SemanticRuntimeError(
                        category="tool_unavailable",
                        retryable=False,
                        safe_message=f"Tool proposal '{item_id}' not found.",
                        trace_id=auth.trace_id,
                    )
                )
            if role == "customer_admin" and run.customer_id != auth.customer_id:
                self._emit_cross_tenant_denied(auth, target_tenant=run.customer_id, item_id=item_id)
                raise RuntimeErrorException(
                    SemanticRuntimeError(
                        category="permission_denied",
                        retryable=False,
                        safe_message="Cannot decide on tool proposals belonging to another tenant.",
                        trace_id=auth.trace_id,
                    )
                )
            try:
                decision_rec, _idempotent_replay = self.provisioning_store.record_human_decision_atomic(
                    run_id=item_id,
                    expected_digest=expected_version_token,
                    decision="approved" if action == "approve" else "rejected",
                    decided_by=auth.actor_id,
                    rationale=clean_reason,
                    enforce_four_eyes=(run.risk_tier == "high"),
                )
            except ConflictError as exc:
                raise RuntimeErrorException(
                    SemanticRuntimeError(
                        category="validation_error",
                        retryable=False,
                        safe_message=str(exc),
                        trace_id=auth.trace_id,
                    ),
                    internal_reason="stale_state_conflict",
                ) from exc
            except (ValueError, FourEyesViolationError) as exc:
                msg = str(exc)
                if "conflict" in msg.lower() or "digest" in msg.lower() or "already" in msg.lower() or "state" in msg.lower():
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=False,
                            safe_message=msg,
                            trace_id=auth.trace_id,
                        ),
                        internal_reason="stale_state_conflict",
                    ) from exc
                raise RuntimeErrorException(
                    SemanticRuntimeError(
                        category="permission_denied",
                        retryable=False,
                        safe_message=msg,
                        trace_id=auth.trace_id,
                    )
                ) from exc
            except NotFoundError as exc:
                raise RuntimeErrorException(
                    SemanticRuntimeError(
                        category="tool_unavailable",
                        retryable=False,
                        safe_message=str(exc),
                        trace_id=auth.trace_id,
                    )
                ) from exc
            ev_id = f"paud_{hashlib.sha256(f'{auth.trace_id}|{item_id}|{decision_rec.decision}|{auth.actor_id}'.encode('utf-8')).hexdigest()[:16]}"
            self.provisioning_store.append_audit_event(
                AuditEvent(
                    event_id=ev_id,
                    trace_id=auth.trace_id,
                    actor=auth.actor_id,
                    customer_id=run.customer_id,
                    product_id=run.product_id,
                    action=f"ops_tool_proposal_{action}",
                    resource_type="tool_proposal",
                    resource_id=item_id,
                    outcome=decision_rec.decision,
                    metadata={"reason": clean_reason, "role": role, "expected_digest": expected_version_token},
                )
            )
            return {
                "status": decision_rec.decision,
                "item_type": item_type,
                "item_id": item_id,
                "decided_by": auth.actor_id,
                "reason": clean_reason,
                "trace_id": auth.trace_id,
            }

        if item_type in {"quarantined_document", "unreadable_document", "published_document"}:
            if self.knowledge_service is None:
                raise RuntimeErrorException(
                    SemanticRuntimeError(
                        category="tool_unavailable",
                        retryable=False,
                        safe_message="Knowledge service is not configured.",
                        trace_id=auth.trace_id,
                    )
                )
            parts = item_id.split(":")
            if len(parts) != 3:
                raise RuntimeErrorException(
                    SemanticRuntimeError(
                        category="validation_error",
                        retryable=True,
                        safe_message="Document item_id must use format 'document_id:product_version:locale'.",
                        trace_id=auth.trace_id,
                    )
                )
            doc_id, prod_ver, loc = parts
            target_tenant = auth.customer_id if role == "customer_admin" else (tenant_id or auth.customer_id)
            if role == "customer_admin" and tenant_id and tenant_id != auth.customer_id:
                self._emit_cross_tenant_denied(auth, target_tenant=tenant_id, item_id=item_id)
                raise RuntimeErrorException(
                    SemanticRuntimeError(
                        category="permission_denied",
                        retryable=False,
                        safe_message="Cross-tenant document disposition is forbidden.",
                        trace_id=auth.trace_id,
                    )
                )
            target_product = product_id or auth.product_id

            if action == "retire":
                try:
                    updated_doc = self.knowledge_service.store.transition_document_status(
                        tenant_id=target_tenant,
                        product_id=target_product,
                        document_id=doc_id,
                        product_version=prod_ver,
                        locale=loc,
                        expected_updated_at=expected_version_token,
                        new_status="retired",
                    )
                except FileNotFoundError as exc:
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="tool_unavailable",
                            retryable=False,
                            safe_message=str(exc),
                            trace_id=auth.trace_id,
                        )
                    ) from exc
                except ValueError as exc:
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=False,
                            safe_message=str(exc),
                            trace_id=auth.trace_id,
                        ),
                        internal_reason="stale_state_conflict",
                    ) from exc
                self.knowledge_service._audit(
                    trace_id=auth.trace_id,
                    tenant_id=target_tenant,
                    product_id=target_product,
                    actor_id=auth.actor_id,
                    role=role,
                    action="ops_retire_document",
                    outcome="retired",
                    metadata={"item_id": item_id, "reason": clean_reason},
                )
                return {
                    "status": "retired",
                    "item_type": item_type,
                    "item_id": item_id,
                    "version_token": updated_doc.updated_at,
                    "trace_id": auth.trace_id,
                }

            if action == "release_after_remediation":
                rem_bytes: bytes | None = None
                if remediated_content_base64:
                    try:
                        rem_bytes = base64.b64decode(remediated_content_base64, validate=True)
                    except Exception as exc:
                        raise RuntimeErrorException(
                            SemanticRuntimeError(
                                category="validation_error",
                                retryable=True,
                                safe_message="remediated_content_base64 must be valid base64.",
                                trace_id=auth.trace_id,
                            )
                        ) from exc
                try:
                    res = self.knowledge_service.release_quarantined_version(
                        tenant_id=target_tenant,
                        product_id=target_product,
                        document_id=doc_id,
                        product_version=prod_ver,
                        locale=loc,
                        expected_updated_at=expected_version_token,
                        actor_id=auth.actor_id,
                        actor_role=role,
                        trace_id=auth.trace_id,
                        reason=clean_reason,
                        remediated_bytes=rem_bytes,
                    )
                except FileNotFoundError as exc:
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="tool_unavailable",
                            retryable=False,
                            safe_message=str(exc),
                            trace_id=auth.trace_id,
                        )
                    ) from exc
                except ValueError as exc:
                    is_conflict = "stale_state_conflict" in str(exc)
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=not is_conflict,
                            safe_message=str(exc),
                            trace_id=auth.trace_id,
                        ),
                        internal_reason="stale_state_conflict" if is_conflict else "invalid_remediation_release",
                    ) from exc
                return {
                    "status": "published",
                    "item_type": item_type,
                    "item_id": item_id,
                    "section_count": res["section_count"],
                    "version_token": res["document"]["updated_at"],
                    "trace_id": auth.trace_id,
                }

            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="validation_error",
                    retryable=True,
                    safe_message=f"Unsupported action '{action}' for {item_type}.",
                    trace_id=auth.trace_id,
                )
            )

        if item_type == "registered_server":
            if self.gateway_service is None:
                raise RuntimeErrorException(
                    SemanticRuntimeError(
                        category="tool_unavailable",
                        retryable=False,
                        safe_message="Gateway service is not configured.",
                        trace_id=auth.trace_id,
                    )
                )
            status_map = {"disable_server": "disabled", "revoke_server": "revoked", "enable_server": "active"}
            if action not in status_map:
                raise RuntimeErrorException(
                    SemanticRuntimeError(
                        category="validation_error",
                        retryable=True,
                        safe_message=f"Unsupported server action '{action}'.",
                        trace_id=auth.trace_id,
                    )
                )
            updated = self.gateway_service.update_server_status(
                auth,
                server_id=item_id,
                new_status=status_map[action],
                expected_version_token=expected_version_token,
                reason=clean_reason,
            )
            return {
                "status": updated.status,
                "item_type": item_type,
                "item_id": item_id,
                "version_token": updated.version_token,
                "trace_id": auth.trace_id,
            }

        if item_type == "capability":
            if self.gateway_service is None:
                raise RuntimeErrorException(
                    SemanticRuntimeError(
                        category="tool_unavailable",
                        retryable=False,
                        safe_message="Gateway service is not configured.",
                        trace_id=auth.trace_id,
                    )
                )
            status_map = {"disable_tool": "disabled", "revoke_tool": "revoked", "enable_tool": "active"}
            if action not in status_map:
                raise RuntimeErrorException(
                    SemanticRuntimeError(
                        category="validation_error",
                        retryable=True,
                        safe_message=f"Unsupported capability action '{action}'.",
                        trace_id=auth.trace_id,
                    )
                )
            updated_cap = self.gateway_service.update_capability_status(
                auth,
                capability_id=item_id,
                new_status=status_map[action],
                expected_version_token=expected_version_token,
                reason=clean_reason,
            )
            return {
                "status": updated_cap.status,
                "item_type": item_type,
                "item_id": item_id,
                "version_token": updated_cap.version_token,
                "trace_id": auth.trace_id,
            }

        raise RuntimeErrorException(
            SemanticRuntimeError(
                category="validation_error",
                retryable=True,
                safe_message=f"Unsupported item_type '{item_type}'.",
                trace_id=auth.trace_id,
            )
        )
