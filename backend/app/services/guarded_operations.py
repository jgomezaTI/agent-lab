from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

from backend.app.audit.events import AuditEvent
from backend.app.policies.context import RequestContext
from backend.app.policies.engine import PolicyEngine


def guarded_read(
    context: RequestContext,
    policy: PolicyEngine,
    audit: Any,
    resource_id: str,
    permission: str,
    operation: Any,
) -> dict[str, object]:
    try:
        policy.authorize(context, {permission})
        result = operation()
        audit.append(
            AuditEvent(
                "event_allow",
                context.trace_id,
                context.actor_id,
                context.customer_id,
                context.product_id,
                "tool.invoke",
                "tool",
                resource_id,
                "allowed",
                {"permission": permission},
            )
        )
        return result
    except Exception as error:
        audit.append(
            AuditEvent(
                "event_deny",
                context.trace_id,
                context.actor_id,
                context.customer_id,
                context.product_id,
                "tool.invoke",
                "tool",
                resource_id,
                "denied",
                {"permission": permission, "error": str(error)},
            )
        )
        raise


@dataclass(frozen=True)
class PendingCapabilityRequest:
    request_id: str
    trace_id: str
    actor_id: str
    customer_id: str
    product_id: str
    environment: str
    requested_capability: str
    status: str = "pending_provisioning"
    created_at: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())


class InMemoryCapabilityRequestQueue:
    """Runtime-side queue recording missing capabilities without triggering code generation."""

    def __init__(self) -> None:
        self.requests: list[PendingCapabilityRequest] = []

    def enqueue(self, context: RequestContext, requested_capability: str) -> PendingCapabilityRequest:
        context.require()
        req = PendingCapabilityRequest(
            request_id=f"capreq_{len(self.requests) + 1}",
            trace_id=context.trace_id,
            actor_id=context.actor_id,
            customer_id=context.customer_id,
            product_id=context.product_id,
            environment=context.environment,
            requested_capability=requested_capability,
        )
        self.requests.append(req)
        return req


def discover_or_queue_capability(
    *,
    discovery: Any,
    context: RequestContext,
    capability_name: str,
    request_queue: InMemoryCapabilityRequestQueue,
    audit: Any | None = None,
) -> dict[str, Any]:
    """Discover an approved runtime tool or enqueue a pending control-plane request."""
    context.require()
    matches = discovery.discover(context, name=capability_name)
    if matches:
        return {"status": "available", "capability": matches[0]}

    pending = request_queue.enqueue(context, capability_name)
    if audit is not None:
        audit.append(
            AuditEvent(
                event_id=f"event_capreq_{pending.request_id}",
                trace_id=context.trace_id,
                actor=context.actor_id,
                customer_id=context.customer_id,
                product_id=context.product_id,
                action="capability.request_queued",
                resource_type="capability_request",
                resource_id=pending.request_id,
                outcome="queued",
                metadata={"requested_capability": capability_name, "environment": context.environment},
            )
        )
    return {"status": "pending_provisioning", "request": pending}
