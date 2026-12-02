from __future__ import annotations

from typing import Any

from backend.app.capabilities.registry import InMemoryCapabilityRegistry
from backend.app.orchestration.models import ProvisioningRun, stable_prefixed_id
from .drift import detect_drift
from .models import GeneratedArtifact


class PublicationDenied(PermissionError):
    pass


class MockPublisher:
    def __init__(self) -> None:
        self.deployments: list[dict[str, Any]] = []

    def publish(self, artifact: GeneratedArtifact, customer_id: str, runtime_id: str, transport: str = "mcp") -> dict[str, Any]:
        if not artifact.is_approved():
            raise PublicationDenied("only approved artifacts can be published")
        artifact.lifecycle_state = "published"
        deployment = {
            "deployment_id": f"deployment_{len(self.deployments) + 1}",
            "artifact_id": artifact.artifact_id,
            "customer_id": customer_id,
            "runtime_id": runtime_id,
            "transport": transport,
            "status": "active",
        }
        self.deployments.append(deployment)
        return deployment

    def publish_run_artifact(
        self,
        run: ProvisioningRun,
        *,
        runtime_id: str,
        registry: InMemoryCapabilityRegistry | None = None,
        current_graph_id: str | None = None,
        current_source_commit: str | None = None,
        transport: str = "mcp",
    ) -> dict[str, Any]:
        if run.state != "approved":
            raise PublicationDenied(f"only approved provisioning runs can be published (current: {run.state!r})")
        revision = run.latest_revision
        gate = run.latest_gate
        human = run.human_decision
        if revision is None or gate is None or human is None:
            raise PublicationDenied("missing revision, gate decision, or human approval decision")
        if human.decision != "approved":
            raise PublicationDenied("cannot publish a rejected artifact")
        if gate.outcome != "ready_for_human_review" or gate.blocking_findings or not (
            gate.passed_deterministic and gate.passed_agent_reviews
        ):
            raise PublicationDenied("cannot publish artifact with failing checks or blocking findings")
        if (
            human.artifact_id != revision.artifact_id
            or human.revision_number != revision.revision_number
            or human.package_digest != revision.package_digest
            or gate.package_digest != revision.package_digest
            or human.gate_id != gate.gate_id
        ):
            raise PublicationDenied("human approval does not match the exact active revision digest and gate")

        if current_graph_id or current_source_commit:
            drift_signals = detect_drift(
                {
                    "graph_id": current_graph_id or revision.graph_id,
                    "repository": {"commit": current_source_commit or revision.source_commit},
                },
                {
                    "provenance": {
                        "graph_id": revision.graph_id,
                        "source_commit": revision.source_commit,
                    }
                },
            )
            if drift_signals:
                raise PublicationDenied(f"publication blocked due to source drift: {'; '.join(drift_signals)}")

        run.state = "published"
        capability_id = stable_prefixed_id(
            "cap", [run.customer_id, run.product_id, run.environment, revision.manifest["name"], revision.artifact_id]
        )

        # Keep CapabilityRegistry entry strictly compliant with contracts/capability-registry.schema.json
        registry_entry = {
            "capability_id": capability_id,
            "name": revision.manifest["name"],
            "artifact_id": revision.artifact_id,
            "customer_id": run.customer_id,
            "product_id": run.product_id,
            "environment": run.environment,
            "permissions": list(revision.manifest["permissions"]),
            "transport": transport,
            "status": "active",
            "source_commit": revision.source_commit,
            "graph_id": revision.graph_id,
        }
        if registry is not None:
            registry.register(registry_entry)

        # Store full immutable provenance on the deployment record keyed by artifact_id
        deployment = {
            "deployment_id": f"deployment_{len(self.deployments) + 1}",
            "capability_id": capability_id,
            "artifact_id": revision.artifact_id,
            "artifact_version": revision.artifact_version,
            "revision_number": revision.revision_number,
            "package_digest": revision.package_digest,
            "run_id": run.run_id,
            "trace_id": run.trace_id,
            "proposal_id": revision.proposal_id,
            "graph_id": revision.graph_id,
            "source_commit": revision.source_commit,
            "customer_id": run.customer_id,
            "product_id": run.product_id,
            "environment": run.environment,
            "runtime_id": runtime_id,
            "transport": transport,
            "status": "active",
            "reports": [r.to_dict() for r in gate.reports],
            "human_decision": human.to_dict(),
        }
        self.deployments.append(deployment)
        return deployment
