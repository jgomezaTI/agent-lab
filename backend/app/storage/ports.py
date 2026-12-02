from __future__ import annotations

from typing import Any, Protocol

from backend.app.audit.events import AuditEvent
from backend.app.llm.models import ModelInvocationTelemetry
from backend.app.orchestration.models import HumanApprovalDecision, ProvisioningRun
from backend.app.provisioning.models import ToolProposal


class ProvisioningStorePort(Protocol):
    def save_run(
        self,
        run: ProvisioningRun,
        *,
        proposal: ToolProposal | None = None,
        graph: dict[str, Any] | None = None,
        checkpoint_stage: str | None = None,
        pending_remediation_brief: str = "",
        pending_finding_ids: tuple[str, ...] = (),
    ) -> None: ...

    def get_run(self, run_id: str) -> ProvisioningRun | None: ...

    def get_run_bundle(self, run_id: str) -> dict[str, Any] | None: ...

    def list_runs(
        self,
        *,
        customer_ids: set[str] | None = None,
        product_ids: set[str] | None = None,
        states: set[str] | None = None,
    ) -> list[ProvisioningRun]: ...

    def record_human_decision_atomic(
        self,
        *,
        run_id: str,
        expected_digest: str,
        decision: str,
        decided_by: str,
        rationale: str,
        enforce_four_eyes: bool,
        now_iso: str | None = None,
    ) -> tuple[HumanApprovalDecision, bool]: ...

    def append_telemetry(self, telemetry: ModelInvocationTelemetry) -> None: ...

    def get_telemetry(self, run_id: str) -> list[ModelInvocationTelemetry]: ...

    def append_audit_event(self, event: AuditEvent) -> None: ...

    def list_audit_events(self, trace_id: str) -> list[dict[str, Any]]: ...
