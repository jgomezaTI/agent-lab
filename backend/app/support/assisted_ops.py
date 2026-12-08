from __future__ import annotations

import csv
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import io
import json
import threading
import time
from typing import Any, Callable
import uuid

from backend.app.knowledge.models import resolve_product_role
from backend.app.mcp.auth import RuntimeAuthContext
from backend.app.mcp.errors import RuntimeErrorException, SemanticRuntimeError

from .config import SupportPolicyConfig
from .ports import AssistedProductAdapterPort
from .store import SqliteSupportStore, stable_prefixed_id, utc_now_iso

ALLOWED_ASSISTED_ROLES = frozenset({"customer_admin", "operator"})
EXCLUDED_WORKFLOW_KEYWORDS = ("convalid", "homolog", "irreversible", "delete_all", "wipe")


def _canonical_sha256(obj: Any) -> str:
    raw = json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


class InMemoryAssistedProductAdapter:
    """Reference bounded product adapter for `batch_course_enrollment_update` (FR-012, FR-013)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.enrollments: dict[tuple[str, str, str, str], dict[str, Any]] = {
            ("cust_alpha", "portal_edu", "stu_01", "MATH-101"): {"status": "enrolled", "section": "A"},
            ("cust_alpha", "portal_edu", "stu_02", "MATH-101"): {"status": "pending", "section": "A"},
        }
        self.apply_call_count: int = 0

    def validate_row(
        self,
        *,
        tenant_id: str,
        product_id: str,
        workflow_name: str,
        row: dict[str, Any],
    ) -> tuple[bool, str, dict[str, Any]]:
        if workflow_name != "batch_course_enrollment_update":
            return False, f"unsupported assisted workflow: {workflow_name}", {}
        student_id = str(row.get("student_id", "")).strip()
        course_id = str(row.get("course_id", "")).strip()
        new_status = str(row.get("status", "")).strip().lower()
        section = str(row.get("section", "A")).strip().upper() or "A"

        if not student_id:
            return False, "student_id is required", {}
        if not course_id:
            return False, "course_id is required", {}
        if new_status not in {"enrolled", "pending", "withdrawn"}:
            return False, f"invalid enrollment status '{new_status}' (allowed: enrolled, pending, withdrawn)", {}
        return True, "", {
            "student_id": student_id,
            "course_id": course_id,
            "status": new_status,
            "section": section,
        }

    def compute_state_fingerprint(
        self,
        *,
        tenant_id: str,
        product_id: str,
        workflow_name: str,
        valid_rows: list[dict[str, Any]],
    ) -> str:
        with self._lock:
            snapshot = []
            for row in sorted(valid_rows, key=lambda r: (r["student_id"], r["course_id"])):
                key = (tenant_id, product_id, row["student_id"], row["course_id"])
                snapshot.append({"key": list(key), "current": self.enrollments.get(key)})
        return _canonical_sha256({"workflow": workflow_name, "snapshot": snapshot})

    def apply_batch(
        self,
        *,
        tenant_id: str,
        product_id: str,
        workflow_name: str,
        valid_rows: list[dict[str, Any]],
        trace_id: str,
    ) -> dict[str, Any]:
        succeeded: list[dict[str, Any]] = []
        failed: list[dict[str, Any]] = []
        unchanged: list[dict[str, Any]] = []

        with self._lock:
            self.apply_call_count += 1
            for row in valid_rows:
                key = (tenant_id, product_id, row["student_id"], row["course_id"])
                desired = {"status": row["status"], "section": row["section"]}
                current = self.enrollments.get(key)
                if current == desired:
                    unchanged.append(dict(row))
                else:
                    self.enrollments[key] = desired
                    succeeded.append(dict(row))

        return {
            "succeeded": succeeded,
            "failed": failed,
            "unchanged": unchanged,
        }


class AssistedOperationService:
    """Confirmation-gated assisted operations with upfront caps, dry-run preview, anti-drift & idempotency."""

    def __init__(
        self,
        *,
        store: SqliteSupportStore,
        adapter: AssistedProductAdapterPort,
        config: SupportPolicyConfig | None = None,
        clock: Callable[[], datetime] | None = None,
    ) -> None:
        self.store = store
        self.adapter = adapter
        self.config = config or SupportPolicyConfig()
        self._clock = clock or (lambda: datetime.now(timezone.utc))

    def _require_assisted_role(self, auth: RuntimeAuthContext, *, action: str) -> str:
        try:
            role = resolve_product_role(auth.roles)
        except PermissionError as exc:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="permission_denied",
                    retryable=False,
                    safe_message="Assisted operations require customer_admin or operator role.",
                    trace_id=auth.trace_id,
                ),
                internal_reason=str(exc),
            ) from exc
        if role not in ALLOWED_ASSISTED_ROLES:
            self.store.append_audit_event(
                {
                    "trace_id": auth.trace_id,
                    "tenant_id": auth.customer_id,
                    "product_id": auth.product_id,
                    "actor_id": auth.actor_id,
                    "role": role,
                    "action": action,
                    "outcome": "denied",
                    "metadata": {"reason": "assisted_ops_role_denied"},
                }
            )
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="permission_denied",
                    retryable=False,
                    safe_message="Assisted operations are restricted to customer_admin and operator roles.",
                    trace_id=auth.trace_id,
                ),
                internal_reason="assisted_ops_role_denied",
            )
        return role

    def _parse_rows(
        self,
        *,
        input_format: str,
        payload: str | list[dict[str, Any]],
        trace_id: str,
    ) -> list[dict[str, Any]]:
        raw_bytes = (
            payload.encode("utf-8")
            if isinstance(payload, str)
            else json.dumps(payload, ensure_ascii=False).encode("utf-8")
        )
        if len(raw_bytes) > self.config.max_upload_bytes:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="validation_error",
                    retryable=True,
                    safe_message=(
                        f"Batch payload exceeds maximum size ({self.config.max_upload_bytes} bytes); "
                        "split the batch into smaller chunks."
                    ),
                    trace_id=trace_id,
                    hint={"max_upload_bytes": self.config.max_upload_bytes, "action": "split_batch"},
                ),
                internal_reason="upload_size_exceeded",
            )

        rows: list[dict[str, Any]]
        if input_format == "json":
            parsed = json.loads(payload) if isinstance(payload, str) else payload
            if not isinstance(parsed, list) or not all(isinstance(r, dict) for r in parsed):
                raise RuntimeErrorException(
                    SemanticRuntimeError(
                        category="validation_error",
                        retryable=True,
                        safe_message="JSON batch payload must be an array of row objects.",
                        trace_id=trace_id,
                    ),
                    internal_reason="invalid_json_batch",
                )
            rows = list(parsed)
        elif input_format == "csv":
            if not isinstance(payload, str):
                raise RuntimeErrorException(
                    SemanticRuntimeError(
                        category="validation_error",
                        retryable=True,
                        safe_message="CSV batch payload must be a string.",
                        trace_id=trace_id,
                    ),
                    internal_reason="invalid_csv_type",
                )
            reader = csv.DictReader(io.StringIO(payload.strip()))
            rows = [dict(r) for r in reader]
        else:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="validation_error",
                    retryable=True,
                    safe_message=f"Unsupported input_format: {input_format!r} (expected 'json' or 'csv').",
                    trace_id=trace_id,
                ),
                internal_reason="unsupported_input_format",
            )

        if not rows:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="validation_error",
                    retryable=True,
                    safe_message="Batch payload contains zero rows.",
                    trace_id=trace_id,
                ),
                internal_reason="empty_batch",
            )
        if len(rows) > self.config.max_batch_rows:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="validation_error",
                    retryable=True,
                    safe_message=(
                        f"Batch contains {len(rows)} rows, exceeding max_batch_rows={self.config.max_batch_rows}; "
                        "please split the file into smaller batches."
                    ),
                    trace_id=trace_id,
                    hint={"max_batch_rows": self.config.max_batch_rows, "observed_rows": len(rows), "action": "split_batch"},
                ),
                internal_reason="max_batch_rows_exceeded",
            )
        return rows

    def create_preview(
        self,
        auth: RuntimeAuthContext,
        *,
        workflow_name: str,
        input_format: str,
        payload: str | list[dict[str, Any]],
    ) -> dict[str, Any]:
        started = time.monotonic()
        role = self._require_assisted_role(auth, action="operation_preview")

        low_wf = workflow_name.lower()
        if any(kw in low_wf for kw in EXCLUDED_WORKFLOW_KEYWORDS):
            self.store.append_audit_event(
                {
                    "trace_id": auth.trace_id,
                    "tenant_id": auth.customer_id,
                    "product_id": auth.product_id,
                    "actor_id": auth.actor_id,
                    "role": role,
                    "action": "operation_preview",
                    "outcome": "escalated_excluded_mvp",
                    "metadata": {"workflow_name": workflow_name},
                }
            )
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="permission_denied",
                    retryable=False,
                    safe_message=(
                        f"Workflow '{workflow_name}' is excluded from automated MVP operations "
                        "(high-risk or automatic convalidation); escalate to a human operator."
                    ),
                    trace_id=auth.trace_id,
                    hint={"action": "escalate_to_human_operator"},
                ),
                internal_reason=f"excluded_mvp_workflow:{workflow_name}",
            )

        rows = self._parse_rows(input_format=input_format, payload=payload, trace_id=auth.trace_id)
        valid_rows: list[dict[str, Any]] = []
        invalid_rows: list[dict[str, Any]] = []

        for idx, raw_row in enumerate(rows, 1):
            ok, err_reason, normalized = self.adapter.validate_row(
                tenant_id=auth.customer_id,
                product_id=auth.product_id,
                workflow_name=workflow_name,
                row=raw_row,
            )
            if ok:
                valid_rows.append(normalized)
            else:
                invalid_rows.append({"row_index": idx, "raw_row": raw_row, "error_reason": err_reason})

        fingerprint = self.adapter.compute_state_fingerprint(
            tenant_id=auth.customer_id,
            product_id=auth.product_id,
            workflow_name=workflow_name,
            valid_rows=valid_rows,
        )
        now = self._clock()
        expires_at = (now + timedelta(seconds=self.config.preview_ttl_seconds)).isoformat()
        digest = _canonical_sha256(
            {
                "tenant_id": auth.customer_id,
                "product_id": auth.product_id,
                "workflow_name": workflow_name,
                "authorized_actor_id": auth.actor_id,
                "valid_rows": valid_rows,
                "expected_state_fingerprint": fingerprint,
            }
        )
        preview_id = stable_prefixed_id(
            "prev", [auth.customer_id, auth.product_id, auth.actor_id, digest, now.isoformat(), uuid.uuid4().hex[:8]]
        )

        preview = {
            "preview_id": preview_id,
            "preview_digest": digest,
            "tenant_id": auth.customer_id,
            "product_id": auth.product_id,
            "workflow_name": workflow_name,
            "authorized_actor_id": auth.actor_id,
            "valid_rows": valid_rows,
            "invalid_rows": invalid_rows,
            "expected_state_fingerprint": fingerprint,
            "status": "pending_confirmation",
            "expires_at": expires_at,
            "receipt": None,
        }
        self.store.save_preview(preview)
        self.store.append_audit_event(
            {
                "trace_id": auth.trace_id,
                "tenant_id": auth.customer_id,
                "product_id": auth.product_id,
                "actor_id": auth.actor_id,
                "role": role,
                "action": "operation_preview",
                "outcome": "pending_confirmation",
                "latency_ms": round((time.monotonic() - started) * 1000.0, 3),
                "metadata": {
                    "preview_id": preview_id,
                    "preview_digest": digest,
                    "workflow_name": workflow_name,
                    "valid_count": len(valid_rows),
                    "invalid_count": len(invalid_rows),
                },
            }
        )
        return preview

    def confirm_preview(
        self,
        auth: RuntimeAuthContext,
        *,
        preview_id: str,
        preview_digest: str,
    ) -> dict[str, Any]:
        started = time.monotonic()
        role = self._require_assisted_role(auth, action="operation_confirm")

        preview = self.store.get_preview(
            tenant_id=auth.customer_id,
            product_id=auth.product_id,
            preview_id=preview_id,
        )
        if preview is None:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="tool_unavailable",
                    retryable=False,
                    safe_message="Operation preview not found in authorized scope.",
                    trace_id=auth.trace_id,
                ),
                internal_reason=f"preview_not_found:{preview_id}",
            )

        # Same authenticated actor binding (FR-012, FR-013, SC-005)
        if preview["authorized_actor_id"] != auth.actor_id:
            self.store.append_audit_event(
                {
                    "trace_id": auth.trace_id,
                    "tenant_id": auth.customer_id,
                    "product_id": auth.product_id,
                    "actor_id": auth.actor_id,
                    "role": role,
                    "action": "operation_confirm",
                    "outcome": "denied",
                    "metadata": {"preview_id": preview_id, "reason": "actor_mismatch"},
                }
            )
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="permission_denied",
                    retryable=False,
                    safe_message="Only the exact actor who created the preview may confirm execution.",
                    trace_id=auth.trace_id,
                ),
                internal_reason="confirm_actor_mismatch",
            )

        if not hmac.compare_digest(str(preview["preview_digest"]), str(preview_digest)):
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="validation_error",
                    retryable=False,
                    safe_message="preview_digest does not match the stored dry-run preview.",
                    trace_id=auth.trace_id,
                ),
                internal_reason="preview_digest_mismatch",
            )

        # Idempotent replay on duplicate confirmation submissions (FR-013, SC-010)
        if preview["status"] == "executed" and preview.get("receipt") is not None:
            self.store.append_audit_event(
                {
                    "trace_id": auth.trace_id,
                    "tenant_id": auth.customer_id,
                    "product_id": auth.product_id,
                    "actor_id": auth.actor_id,
                    "role": role,
                    "action": "operation_confirm",
                    "outcome": "idempotent_replay",
                    "latency_ms": round((time.monotonic() - started) * 1000.0, 3),
                    "metadata": {"preview_id": preview_id},
                }
            )
            return dict(preview["receipt"])

        if preview["status"] in {"cancelled", "expired", "stale_conflict"}:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="connector_error",
                    retryable=False,
                    safe_message=f"Preview cannot be confirmed because its status is '{preview['status']}'.",
                    trace_id=auth.trace_id,
                    hint={"preview_status": preview["status"]},
                ),
                internal_reason=f"preview_terminal_status:{preview['status']}",
            )

        expires_dt = datetime.fromisoformat(preview["expires_at"])
        if self._clock() > expires_dt:
            self.store.update_preview_status(
                tenant_id=auth.customer_id,
                product_id=auth.product_id,
                preview_id=preview_id,
                status="expired",
            )
            self.store.append_audit_event(
                {
                    "trace_id": auth.trace_id,
                    "tenant_id": auth.customer_id,
                    "product_id": auth.product_id,
                    "actor_id": auth.actor_id,
                    "role": role,
                    "action": "operation_confirm",
                    "outcome": "expired",
                    "metadata": {"preview_id": preview_id},
                }
            )
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="timeout",
                    retryable=False,
                    safe_message="Operation preview expired before confirmation; generate a fresh preview.",
                    trace_id=auth.trace_id,
                    hint={"preview_status": "expired"},
                ),
                internal_reason="preview_expired",
            )

        if not preview["valid_rows"]:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="validation_error",
                    retryable=False,
                    safe_message="Preview contains zero valid rows to apply.",
                    trace_id=auth.trace_id,
                ),
                internal_reason="zero_valid_rows",
            )

        # Anti-drift check: re-compute underlying product state fingerprint before writing (SC-010)
        current_fp = self.adapter.compute_state_fingerprint(
            tenant_id=auth.customer_id,
            product_id=auth.product_id,
            workflow_name=preview["workflow_name"],
            valid_rows=preview["valid_rows"],
        )
        if not hmac.compare_digest(current_fp, preview["expected_state_fingerprint"]):
            self.store.update_preview_status(
                tenant_id=auth.customer_id,
                product_id=auth.product_id,
                preview_id=preview_id,
                status="stale_conflict",
            )
            self.store.append_audit_event(
                {
                    "trace_id": auth.trace_id,
                    "tenant_id": auth.customer_id,
                    "product_id": auth.product_id,
                    "actor_id": auth.actor_id,
                    "role": role,
                    "action": "operation_confirm",
                    "outcome": "stale_conflict",
                    "metadata": {"preview_id": preview_id},
                }
            )
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="connector_error",
                    retryable=False,
                    safe_message=(
                        "Underlying product records changed since preview was generated (stale_state_conflict); "
                        "no mutations were applied. Please generate a new preview."
                    ),
                    trace_id=auth.trace_id,
                    hint={"conflict": "stale_state_conflict", "preview_status": "stale_conflict"},
                ),
                internal_reason="stale_state_conflict",
            )

        outcome = self.adapter.apply_batch(
            tenant_id=auth.customer_id,
            product_id=auth.product_id,
            workflow_name=preview["workflow_name"],
            valid_rows=preview["valid_rows"],
            trace_id=auth.trace_id,
        )
        executed_at = utc_now_iso()
        receipt = {
            "receipt_id": stable_prefixed_id("rcpt", [preview_id, preview_digest, executed_at]),
            "preview_id": preview_id,
            "preview_digest": preview_digest,
            "workflow_name": preview["workflow_name"],
            "trace_id": auth.trace_id,
            "executed_by": auth.actor_id,
            "executed_at": executed_at,
            "succeeded": outcome.get("succeeded", []),
            "failed": outcome.get("failed", []),
            "unchanged": outcome.get("unchanged", []),
        }
        self.store.update_preview_status(
            tenant_id=auth.customer_id,
            product_id=auth.product_id,
            preview_id=preview_id,
            status="executed",
            receipt=receipt,
        )
        self.store.append_audit_event(
            {
                "trace_id": auth.trace_id,
                "tenant_id": auth.customer_id,
                "product_id": auth.product_id,
                "actor_id": auth.actor_id,
                "role": role,
                "action": "operation_confirm",
                "outcome": "executed",
                "latency_ms": round((time.monotonic() - started) * 1000.0, 3),
                "metadata": {
                    "preview_id": preview_id,
                    "receipt_id": receipt["receipt_id"],
                    "succeeded_count": len(receipt["succeeded"]),
                    "failed_count": len(receipt["failed"]),
                    "unchanged_count": len(receipt["unchanged"]),
                },
            }
        )
        return receipt

    def cancel_preview(
        self,
        auth: RuntimeAuthContext,
        *,
        preview_id: str,
        reason: str = "Cancelled by actor.",
    ) -> dict[str, Any]:
        role = self._require_assisted_role(auth, action="operation_cancel")
        preview = self.store.get_preview(
            tenant_id=auth.customer_id,
            product_id=auth.product_id,
            preview_id=preview_id,
        )
        if preview is None:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="tool_unavailable",
                    retryable=False,
                    safe_message="Operation preview not found in authorized scope.",
                    trace_id=auth.trace_id,
                ),
                internal_reason=f"cancel_preview_not_found:{preview_id}",
            )
        if preview["authorized_actor_id"] != auth.actor_id and role != "operator":
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="permission_denied",
                    retryable=False,
                    safe_message="Only the preview owner or an operator may cancel this preview.",
                    trace_id=auth.trace_id,
                ),
                internal_reason="cancel_actor_mismatch",
            )
        if preview["status"] == "executed":
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="validation_error",
                    retryable=False,
                    safe_message="Cannot cancel a preview that has already been executed.",
                    trace_id=auth.trace_id,
                ),
                internal_reason="cancel_already_executed",
            )
        self.store.update_preview_status(
            tenant_id=auth.customer_id,
            product_id=auth.product_id,
            preview_id=preview_id,
            status="cancelled",
        )
        self.store.append_audit_event(
            {
                "trace_id": auth.trace_id,
                "tenant_id": auth.customer_id,
                "product_id": auth.product_id,
                "actor_id": auth.actor_id,
                "role": role,
                "action": "operation_cancel",
                "outcome": "cancelled",
                "metadata": {"preview_id": preview_id, "reason": reason},
            }
        )
        return {"preview_id": preview_id, "status": "cancelled", "trace_id": auth.trace_id}
