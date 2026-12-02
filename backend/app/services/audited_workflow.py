from __future__ import annotations

from typing import Any

from backend.app.audit.events import AuditEvent
from backend.app.policies.context import RequestContext


def _event(context: RequestContext, action: str, resource_type: str, resource_id: str, outcome: str, metadata: dict[str, Any] | None = None) -> AuditEvent:
    return AuditEvent(
        event_id=f"event_{len(resource_id)}_{action.replace('.', '_')}",
        trace_id=context.trace_id,
        actor=context.actor_id,
        customer_id=context.customer_id,
        product_id=context.product_id,
        action=action,
        resource_type=resource_type,
        resource_id=resource_id,
        outcome=outcome,
        metadata=metadata or {},
    )


class AuditedDiscovery:
    def __init__(self, discovery: Any, audit: Any) -> None:
        self.discovery = discovery
        self.audit = audit

    def discover(self, context: RequestContext, name: str | None = None) -> list[dict[str, Any]]:
        result = self.discovery.discover(context, name)
        self.audit.append(_event(context, "capability.discovery", "capability", name or "*", "allowed", {"count": len(result)}))
        return result


class AuditedProposal:
    def __init__(self, builder: Any, audit: Any) -> None:
        self.builder = builder
        self.audit = audit

    def build(self, context: RequestContext, request_text: str, graph: dict[str, Any], source_commit: str, product_id: str) -> Any:
        proposal = self.builder(request_text, graph, source_commit, context.customer_id, product_id)
        self.audit.append(_event(context, "proposal.created", "proposal", proposal.proposal_id, "allowed", {"name": proposal.name}))
        return proposal


class AuditedPublication:
    def __init__(self, publisher: Any, audit: Any) -> None:
        self.publisher = publisher
        self.audit = audit

    def publish(self, context: RequestContext, artifact: Any, runtime_id: str, transport: str = "mcp") -> dict[str, Any]:
        try:
            result = self.publisher.publish(artifact, context.customer_id, runtime_id, transport)
        except Exception as error:
            self.audit.append(_event(context, "artifact.publication", "artifact", artifact.artifact_id, "denied", {"error": str(error)}))
            raise
        self.audit.append(_event(context, "artifact.publication", "artifact", artifact.artifact_id, "allowed", {"transport": transport}))
        return result


class AuditedMultiAgentProvisioningService:
    """Wraps ProvisioningRunner, human approval/rejection, and governed publication with AuditSink."""

    def __init__(self, *, runner: Any, publisher: Any, audit: Any) -> None:
        self.runner = runner
        self.publisher = publisher
        self.audit = audit
        self._event_seq = 0

    def _append(
        self,
        *,
        context: RequestContext,
        action: str,
        resource_type: str,
        resource_id: str,
        outcome: str,
        metadata: dict[str, Any],
        agent_id: str = "",
        latency_ms: float | None = None,
    ) -> None:
        self._event_seq += 1
        self.audit.append(
            AuditEvent(
                event_id=f"event_{self._event_seq:04d}_{action.replace('.', '_')}",
                trace_id=context.trace_id,
                actor=context.actor_id,
                customer_id=context.customer_id,
                product_id=context.product_id,
                action=action,
                resource_type=resource_type,
                resource_id=resource_id,
                outcome=outcome,
                metadata=metadata,
                agent_id=agent_id,
                latency_ms=latency_ms,
            )
        )

    def execute_provisioning(
        self,
        *,
        context: RequestContext,
        proposal: Any,
        graph: dict[str, Any],
        source_commit: str,
        policy: Any | None = None,
    ) -> Any:
        context.require()

        def on_event(action: str, metadata: dict[str, Any]) -> None:
            outcome = "denied" if action == "provisioning.escalated" or metadata.get("guardrail_status") == "rejected_by_guardrail" else "allowed"
            resource_id = str(metadata.get("artifact_id") or metadata.get("run_id") or proposal.proposal_id)
            self._append(
                context=context,
                action=action,
                resource_type="provisioning_run",
                resource_id=resource_id,
                outcome=outcome,
                metadata=metadata,
                agent_id=str(metadata.get("agent_id") or metadata.get("reviewer_role") or ""),
                latency_ms=metadata.get("duration_ms"),
            )

        return self.runner.run(
            proposal=proposal,
            graph=graph,
            customer_id=context.customer_id,
            product_id=context.product_id,
            environment=context.environment,
            source_commit=source_commit,
            trace_id=context.trace_id,
            policy=policy,
            on_event=on_event,
        )

    def approve_revision(
        self,
        *,
        context: RequestContext,
        run: Any,
        expected_digest: str,
        rationale: str = "Approved after review.",
    ) -> Any:
        from backend.app.provisioning.artifacts import approve_artifact_revision

        try:
            decision = approve_artifact_revision(
                run,
                approver=context.actor_id,
                expected_digest=expected_digest,
                rationale=rationale,
            )
        except Exception as error:
            self._append(
                context=context,
                action="human.approval",
                resource_type="artifact_revision",
                resource_id=run.latest_revision.artifact_id if run.latest_revision else run.run_id,
                outcome="denied",
                metadata={"run_id": run.run_id, "error": str(error)},
            )
            raise
        self._append(
            context=context,
            action="human.approval",
            resource_type="artifact_revision",
            resource_id=decision.artifact_id,
            outcome="allowed",
            metadata=decision.to_dict(),
        )
        return decision

    def reject_revision(
        self,
        *,
        context: RequestContext,
        run: Any,
        expected_digest: str,
        rationale: str,
    ) -> Any:
        from backend.app.provisioning.artifacts import reject_artifact_revision

        decision = reject_artifact_revision(
            run,
            approver=context.actor_id,
            expected_digest=expected_digest,
            rationale=rationale,
        )
        self._append(
            context=context,
            action="human.rejection",
            resource_type="artifact_revision",
            resource_id=decision.artifact_id,
            outcome="denied",
            metadata=decision.to_dict(),
        )
        return decision

    def publish_run(
        self,
        *,
        context: RequestContext,
        run: Any,
        runtime_id: str,
        registry: Any | None = None,
        current_graph_id: str | None = None,
        current_source_commit: str | None = None,
        transport: str = "mcp",
    ) -> dict[str, Any]:
        try:
            deployment = self.publisher.publish_run_artifact(
                run,
                runtime_id=runtime_id,
                registry=registry,
                current_graph_id=current_graph_id,
                current_source_commit=current_source_commit,
                transport=transport,
            )
        except Exception as error:
            self._append(
                context=context,
                action="artifact.publication",
                resource_type="artifact_revision",
                resource_id=run.latest_revision.artifact_id if run.latest_revision else run.run_id,
                outcome="denied",
                metadata={"run_id": run.run_id, "runtime_id": runtime_id, "error": str(error)},
            )
            raise
        self._append(
            context=context,
            action="artifact.publication",
            resource_type="artifact_revision",
            resource_id=deployment["artifact_id"],
            outcome="allowed",
            metadata={
                "run_id": run.run_id,
                "deployment_id": deployment["deployment_id"],
                "revision_number": deployment["revision_number"],
                "package_digest": deployment["package_digest"],
                "transport": transport,
            },
        )
        return deployment
