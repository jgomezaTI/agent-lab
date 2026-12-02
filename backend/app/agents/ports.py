from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Protocol

from backend.app.orchestration.models import (
    ArtifactRevision,
    ConsolidatedGateDecision,
    OrchestratorDecision,
    ProvisioningRun,
    ReviewReport,
)
from backend.app.provisioning.models import ToolProposal


@dataclass(frozen=True)
class SandboxResult:
    passed: bool
    returncode: int
    stdout: str
    stderr: str
    timed_out: bool
    duration_ms: float


@dataclass(frozen=True)
class OrchestratorContext:
    run: ProvisioningRun
    proposal: ToolProposal
    graph: dict[str, Any]
    available_optional_reviewers: tuple[str, ...]
    latest_revision: ArtifactRevision | None = None
    latest_gate: ConsolidatedGateDecision | None = None
    step_number: int = 1


class OrchestratorAgentPort(Protocol):
    agent_id: str

    def decide_next_action(self, context: OrchestratorContext) -> OrchestratorDecision: ...


class ToolGeneratorPort(Protocol):
    agent_id: str

    def generate(
        self,
        *,
        proposal: ToolProposal,
        graph: dict[str, Any],
        source_commit: str,
        revision_number: int,
        previous_revision: ArtifactRevision | None = None,
        remediation_brief: str = "",
        blocking_finding_ids: tuple[str, ...] = (),
    ) -> ArtifactRevision: ...


class ArtifactReviewerPort(Protocol):
    reviewer_role: str
    reviewer_kind: str

    def review(
        self,
        *,
        run_id: str,
        revision: ArtifactRevision,
        proposal: ToolProposal,
        graph: dict[str, Any],
    ) -> ReviewReport: ...


class SandboxRunnerPort(Protocol):
    def run_tests(
        self,
        *,
        source_files: dict[str, str],
        test_files: dict[str, str],
        timeout_seconds: float,
    ) -> SandboxResult: ...
