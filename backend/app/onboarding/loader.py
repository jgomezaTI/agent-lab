from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
import json
from pathlib import Path
from typing import Any

from backend.app.gateway.service import McpGatewayService
from backend.app.knowledge.service import KnowledgeService
from backend.app.mcp.auth import RuntimeAuthContext

from .models import ProductOnboardingManifest


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


@dataclass(frozen=True)
class OnboardingReceipt:
    """Structured receipt emitted after declarative onboarding of a product without core agent code edits."""

    product_id: str
    tenant_id: str
    isolation_tier: str
    role_ceilings_applied: dict[str, list[str]]
    ingested_documents: tuple[str, ...]
    gateway_server_id: str
    registered_capabilities: tuple[str, ...]
    quota_policy_id: str | None
    onboarded_at: str = field(default_factory=_utc_now_iso)

    def to_dict(self) -> dict[str, Any]:
        return {
            "product_id": self.product_id,
            "tenant_id": self.tenant_id,
            "isolation_tier": self.isolation_tier,
            "role_ceilings_applied": self.role_ceilings_applied,
            "ingested_documents": list(self.ingested_documents),
            "gateway_server_id": self.gateway_server_id,
            "registered_capabilities": list(self.registered_capabilities),
            "quota_policy_id": self.quota_policy_id,
            "onboarded_at": self.onboarded_at,
        }


class DeclarativeProductOnboarder:
    """Onboards additional products purely from a validated `ProductOnboardingManifest` (008 FR-008..FR-010, SC-006)."""

    def __init__(
        self,
        *,
        knowledge_service: KnowledgeService,
        gateway_service: McpGatewayService,
    ) -> None:
        self.knowledge_service = knowledge_service
        self.gateway_service = gateway_service

    @staticmethod
    def load_manifest(path: str | Path) -> ProductOnboardingManifest:
        raw = json.loads(Path(path).read_text(encoding="utf-8"))
        if not isinstance(raw, dict):
            raise ValueError("product onboarding manifest JSON root must be an object")
        return ProductOnboardingManifest.from_dict(raw)

    def onboard(
        self,
        auth: RuntimeAuthContext,
        manifest: ProductOnboardingManifest,
    ) -> OnboardingReceipt:
        # 1. Apply per-(tenant_id, product_id) role classification ceilings (C1, FR-008)
        self.knowledge_service.set_product_role_ceilings(
            tenant_id=manifest.tenant_id,
            product_id=manifest.product_id,
            role_ceilings=manifest.role_ceilings,
        )

        # 2. Ingest all declared manuals under the manifest's (tenant_id, product_id) namespace
        ingested_docs: list[str] = []
        for manual in manifest.manuals:
            self.knowledge_service.ingest_document(
                document_id=str(manual["document_id"]),
                tenant_id=manifest.tenant_id,
                product_id=manifest.product_id,
                product_version=str(manual["product_version"]),
                locale=str(manual["locale"]),
                title=str(manual["title"]),
                classification=str(manual["classification"]),
                source_format=str(manual["source_format"]),
                source_uri=f"manifest://{manifest.product_id}/{manual['document_id']}.md",
                raw_bytes=str(manual["content_markdown"]).encode("utf-8"),
                owner=auth.actor_id,
                actor_role="operator",
                trace_id=auth.trace_id,
                publish=True,
            )
            ingested_docs.append(str(manual["document_id"]))

        # 3. Register Gateway upstream server strictly scoped to (manifest.tenant_id, manifest.product_id)
        srv = manifest.gateway_server
        registered_server = self.gateway_service.register_server(
            auth,
            server_id=str(srv["server_id"]),
            display_name=str(srv["display_name"]),
            transport_type=str(srv["transport_type"]),
            target_audience=str(srv["target_audience"]),
            allowed_tenants=(manifest.tenant_id,),
            allowed_products=(manifest.product_id,),
            allowed_tools=tuple(str(t) for t in srv["allowed_tools"]),
            endpoint_url=srv.get("endpoint_url"),
        )

        # 4. Register declared capabilities
        registered_caps: list[str] = []
        for cap in manifest.capabilities:
            created = self.gateway_service.register_capability(
                auth,
                server_id=registered_server.server_id,
                tool_name=str(cap["tool_name"]),
                description=str(cap["description"]),
                input_schema=dict(cap["input_schema"]),
                required_permissions=tuple(str(p) for p in (cap.get("required_permissions") or ())),
                allowed_roles=tuple(str(r) for r in (cap.get("allowed_roles") or ("end_user", "customer_admin", "operator"))),
                estimated_cost_usd=float(cap.get("estimated_cost_usd", 0.0)),
            )
            registered_caps.append(created.capability_id)

        # 5. Optional product quota policy
        quota_policy_id: str | None = None
        if manifest.quota_policy:
            qp = manifest.quota_policy
            pol = self.gateway_service.upsert_quota_policy(
                auth,
                tenant_id=manifest.tenant_id,
                product_id=manifest.product_id,
                agent_id=str(qp.get("agent_id", "*")),
                role=str(qp.get("role", "end_user")),
                max_requests_per_minute=int(qp.get("max_requests_per_minute", 60)),
                max_concurrent_requests=int(qp.get("max_concurrent_requests", 20)),
                max_daily_calls=int(qp.get("max_daily_calls", 1000)),
                max_daily_cost_usd=float(qp.get("max_daily_cost_usd", 10.0)),
                actor_id=str(qp.get("actor_id", "*")),
                max_daily_tokens=int(qp["max_daily_tokens"]) if qp.get("max_daily_tokens") is not None else None,
            )
            quota_policy_id = pol.policy_id

        return OnboardingReceipt(
            product_id=manifest.product_id,
            tenant_id=manifest.tenant_id,
            isolation_tier=manifest.isolation_tier,
            role_ceilings_applied={k: list(v) for k, v in manifest.role_ceilings.items()},
            ingested_documents=tuple(ingested_docs),
            gateway_server_id=registered_server.server_id,
            registered_capabilities=tuple(registered_caps),
            quota_policy_id=quota_policy_id,
        )
