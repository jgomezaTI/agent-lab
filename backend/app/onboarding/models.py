from __future__ import annotations

from dataclasses import dataclass
import re
from typing import Any, Mapping

VALID_ISOLATION_TIERS = frozenset({"shared_operational_mcp", "dedicated_product_mcp"})
VALID_CLASSIFICATIONS = frozenset({"public", "internal", "confidential", "restricted"})
VALID_ROLES = frozenset({"end_user", "customer_admin", "operator"})
VALID_SOURCE_FORMATS = frozenset({"markdown", "text", "latex"})
VALID_TRANSPORT_TYPES = frozenset({"mcp_http", "rest", "internal"})
_PRODUCT_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_.-]{2,63}$")

_MANUAL_ALLOWED_KEYS = frozenset(
    {"document_id", "product_version", "locale", "title", "classification", "source_format", "content_markdown"}
)
_GATEWAY_SERVER_ALLOWED_KEYS = frozenset(
    {"server_id", "display_name", "transport_type", "endpoint_url", "target_audience", "allowed_tools"}
)
_CAPABILITY_ALLOWED_KEYS = frozenset(
    {"tool_name", "description", "input_schema", "required_permissions", "allowed_roles", "estimated_cost_usd"}
)


@dataclass(frozen=True)
class ProductOnboardingManifest:
    """Declarative manifest for zero-code-change onboarding of additional products (008 FR-008..FR-010, SC-006)."""

    product_id: str
    tenant_id: str
    display_name: str
    isolation_tier: str
    role_ceilings: Mapping[str, tuple[str, ...]]
    manuals: tuple[dict[str, Any], ...]
    gateway_server: dict[str, Any]
    capabilities: tuple[dict[str, Any], ...]
    quota_policy: dict[str, Any] | None = None

    def __post_init__(self) -> None:
        if not _PRODUCT_ID_RE.match(self.product_id):
            raise ValueError(f"invalid product_id: {self.product_id!r}")
        if len(self.tenant_id.strip()) < 2:
            raise ValueError("tenant_id must have length >= 2")
        if len(self.display_name.strip()) < 2:
            raise ValueError("display_name must have length >= 2")
        if self.isolation_tier not in VALID_ISOLATION_TIERS:
            raise ValueError(f"invalid isolation_tier: {self.isolation_tier!r}")
        for role, classes in self.role_ceilings.items():
            if role not in VALID_ROLES:
                raise ValueError(f"invalid role in role_ceilings: {role!r}")
            for cls_name in classes:
                if cls_name not in VALID_CLASSIFICATIONS:
                    raise ValueError(f"invalid classification '{cls_name}' in role_ceilings[{role!r}]")
        if not self.manuals:
            raise ValueError("manuals must be non-empty")
        for idx, manual in enumerate(self.manuals):
            if not isinstance(manual, Mapping):
                raise ValueError(f"manuals[{idx}] must be an object")
            extra_m = sorted(set(manual.keys()) - _MANUAL_ALLOWED_KEYS)
            if extra_m:
                raise ValueError(f"manuals[{idx}] has unexpected fields: {', '.join(extra_m)}")
            for req_m in _MANUAL_ALLOWED_KEYS:
                if req_m not in manual or not str(manual[req_m]).strip():
                    raise ValueError(f"manuals[{idx}] missing required field '{req_m}'")
            if str(manual["classification"]) not in VALID_CLASSIFICATIONS:
                raise ValueError(f"manuals[{idx}] has invalid classification: {manual['classification']!r}")
            if str(manual["source_format"]) not in VALID_SOURCE_FORMATS:
                raise ValueError(f"manuals[{idx}] has invalid source_format: {manual['source_format']!r}")
            if len(str(manual["document_id"]).strip()) < 3:
                raise ValueError(f"manuals[{idx}].document_id must have length >= 3")
            if len(str(manual["content_markdown"]).strip()) < 5:
                raise ValueError(f"manuals[{idx}].content_markdown must have length >= 5")

        if not isinstance(self.gateway_server, Mapping):
            raise ValueError("gateway_server must be an object")
        extra_s = sorted(set(self.gateway_server.keys()) - _GATEWAY_SERVER_ALLOWED_KEYS)
        if extra_s:
            raise ValueError(f"gateway_server has unexpected fields: {', '.join(extra_s)}")
        for req_s in ("server_id", "display_name", "transport_type", "target_audience", "allowed_tools"):
            if req_s not in self.gateway_server:
                raise ValueError(f"gateway_server missing required field '{req_s}'")
        if not _PRODUCT_ID_RE.match(str(self.gateway_server["server_id"])):
            raise ValueError(f"invalid gateway_server.server_id: {self.gateway_server['server_id']!r}")
        if str(self.gateway_server["transport_type"]) not in VALID_TRANSPORT_TYPES:
            raise ValueError(f"invalid gateway_server.transport_type: {self.gateway_server['transport_type']!r}")
        if not isinstance(self.gateway_server["allowed_tools"], (list, tuple)) or not self.gateway_server["allowed_tools"]:
            raise ValueError("gateway_server.allowed_tools must be a non-empty list")

        if not self.capabilities:
            raise ValueError("capabilities must be non-empty")
        for idx, cap in enumerate(self.capabilities):
            if not isinstance(cap, Mapping):
                raise ValueError(f"capabilities[{idx}] must be an object")
            extra_c = sorted(set(cap.keys()) - _CAPABILITY_ALLOWED_KEYS)
            if extra_c:
                raise ValueError(f"capabilities[{idx}] has unexpected fields: {', '.join(extra_c)}")
            for req_c in ("tool_name", "description", "input_schema"):
                if req_c not in cap:
                    raise ValueError(f"capabilities[{idx}] missing required field '{req_c}'")
            if not isinstance(cap["input_schema"], Mapping):
                raise ValueError(f"capabilities[{idx}].input_schema must be an object")
            if "allowed_roles" in cap:
                for role_c in cap["allowed_roles"]:
                    if str(role_c) not in VALID_ROLES:
                        raise ValueError(f"capabilities[{idx}] has invalid role: {role_c!r}")
            if "estimated_cost_usd" in cap and float(cap["estimated_cost_usd"]) < 0.0:
                raise ValueError(f"capabilities[{idx}].estimated_cost_usd must be >= 0")

    @classmethod
    def from_dict(cls, data: Mapping[str, Any]) -> "ProductOnboardingManifest":
        allowed = frozenset(
            {
                "product_id",
                "tenant_id",
                "display_name",
                "isolation_tier",
                "role_ceilings",
                "manuals",
                "gateway_server",
                "capabilities",
                "quota_policy",
            }
        )
        extra = sorted(set(data.keys()) - allowed)
        if extra:
            raise ValueError(f"ProductOnboardingManifest has unexpected fields: {', '.join(extra)}")
        rc_raw = data.get("role_ceilings") or {}
        if not isinstance(rc_raw, Mapping):
            raise ValueError("role_ceilings must be an object")
        role_ceilings = {str(k): tuple(str(x) for x in v) for k, v in rc_raw.items()}
        return cls(
            product_id=str(data["product_id"]),
            tenant_id=str(data["tenant_id"]),
            display_name=str(data["display_name"]),
            isolation_tier=str(data["isolation_tier"]),
            role_ceilings=role_ceilings,
            manuals=tuple(dict(m) for m in (data.get("manuals") or [])),
            gateway_server=dict(data["gateway_server"]),
            capabilities=tuple(dict(c) for c in (data.get("capabilities") or [])),
            quota_policy=dict(data["quota_policy"]) if data.get("quota_policy") else None,
        )
