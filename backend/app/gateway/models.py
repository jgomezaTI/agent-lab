from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
import hashlib
import re
from typing import Any, Mapping
import urllib.parse

VALID_TRANSPORT_TYPES = frozenset({"mcp_http", "rest", "internal"})
VALID_SERVER_STATUSES = frozenset({"active", "degraded", "disabled", "revoked"})
VALID_CAPABILITY_STATUSES = frozenset({"active", "disabled", "revoked"})
VALID_QUOTA_ROLES = frozenset({"end_user", "customer_admin", "operator", "*"})

_SERVER_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_.-]{2,63}$")
_TOOL_NAME_RE = re.compile(r"^[a-z0-9][a-z0-9_.-]{1,63}$")
_VERSION_TOKEN_RE = re.compile(r"^v[0-9]+_[a-f0-9]{12}$")
_POLICY_ID_RE = re.compile(r"^qpol_[a-f0-9]{16}$")


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def next_version_token(current: str | None, *seed_parts: Any) -> str:
    rev = 1
    if current and current.startswith("v") and "_" in current:
        try:
            rev = int(current.split("_", 1)[0][1:]) + 1
        except ValueError:
            rev = 1
    digest = hashlib.sha256("|".join(str(p) for p in (rev, *seed_parts)).encode("utf-8")).hexdigest()[:12]
    return f"v{rev}_{digest}"


def make_policy_id(tenant_id: str, product_id: str, agent_id: str, actor_id: str, role: str) -> str:
    digest = hashlib.sha256(f"{tenant_id}|{product_id}|{agent_id}|{actor_id}|{role}".encode("utf-8")).hexdigest()[:16]
    return f"qpol_{digest}"


@dataclass(frozen=True)
class RegisteredUpstreamServer:
    """Allowlisted upstream server registered in the Unified MCP Gateway (FR-001, FR-002, FR-005)."""

    server_id: str
    display_name: str
    transport_type: str
    target_audience: str
    allowed_tenants: tuple[str, ...]
    allowed_products: tuple[str, ...]
    allowed_tools: tuple[str, ...]
    status: str = "active"
    endpoint_url: str | None = None
    timeout_seconds: float = 5.0
    cb_failure_threshold: int = 3
    cb_cooldown_seconds: float = 30.0
    version_token: str = ""
    updated_by: str = "operator"
    updated_at: str = field(default_factory=utc_now_iso)

    def __post_init__(self) -> None:
        if not _SERVER_ID_RE.match(self.server_id):
            raise ValueError(f"invalid server_id: {self.server_id!r}")
        if len(self.display_name.strip()) < 2:
            raise ValueError("display_name must have length >= 2")
        if self.transport_type not in VALID_TRANSPORT_TYPES:
            raise ValueError(f"invalid transport_type: {self.transport_type!r}")
        if self.transport_type in {"mcp_http", "rest"}:
            if not self.endpoint_url:
                raise ValueError(f"endpoint_url is required for transport_type={self.transport_type!r}")
            parsed = urllib.parse.urlsplit(self.endpoint_url)
            if parsed.scheme not in {"http", "https"} or not parsed.netloc:
                raise ValueError(f"invalid endpoint_url: {self.endpoint_url!r}")
        if len(self.target_audience.strip()) < 3:
            raise ValueError("target_audience must have length >= 3")
        if not self.allowed_tenants or not self.allowed_products:
            raise ValueError("allowed_tenants and allowed_products must be non-empty")
        for tool in self.allowed_tools:
            if not _TOOL_NAME_RE.match(tool):
                raise ValueError(f"invalid tool name in allowed_tools: {tool!r}")
        if self.status not in VALID_SERVER_STATUSES:
            raise ValueError(f"invalid server status: {self.status!r}")
        if not (0.05 <= float(self.timeout_seconds) <= 30.0):
            raise ValueError("timeout_seconds must be within [0.05, 30.0]")
        if int(self.cb_failure_threshold) < 1:
            raise ValueError("cb_failure_threshold must be >= 1")
        if float(self.cb_cooldown_seconds) < 0.1:
            raise ValueError("cb_cooldown_seconds must be >= 0.1")
        if not self.version_token:
            object.__setattr__(self, "version_token", next_version_token(None, self.server_id, self.updated_at))
        if not _VERSION_TOKEN_RE.match(self.version_token):
            raise ValueError(f"invalid version_token: {self.version_token!r}")

    def to_dict(self) -> dict[str, Any]:
        return {
            "server_id": self.server_id,
            "display_name": self.display_name,
            "transport_type": self.transport_type,
            "endpoint_url": self.endpoint_url,
            "target_audience": self.target_audience,
            "allowed_tenants": list(self.allowed_tenants),
            "allowed_products": list(self.allowed_products),
            "allowed_tools": list(self.allowed_tools),
            "status": self.status,
            "timeout_seconds": float(self.timeout_seconds),
            "cb_failure_threshold": int(self.cb_failure_threshold),
            "cb_cooldown_seconds": float(self.cb_cooldown_seconds),
            "version_token": self.version_token,
            "updated_by": self.updated_by,
            "updated_at": self.updated_at,
        }


@dataclass(frozen=True)
class GatewayCapability:
    """Uniform capability entry exposed across MCP, REST, and internal transports (FR-001)."""

    capability_id: str
    server_id: str
    tool_name: str
    transport_type: str
    description: str
    input_schema: Mapping[str, Any]
    required_permissions: tuple[str, ...] = ()
    allowed_roles: tuple[str, ...] = ("end_user", "customer_admin", "operator")
    estimated_cost_usd: float = 0.0
    status: str = "active"
    version_token: str = ""
    updated_at: str = field(default_factory=utc_now_iso)

    def __post_init__(self) -> None:
        if not _SERVER_ID_RE.match(self.server_id):
            raise ValueError(f"invalid server_id: {self.server_id!r}")
        if not _TOOL_NAME_RE.match(self.tool_name):
            raise ValueError(f"invalid tool_name: {self.tool_name!r}")
        if self.capability_id != f"{self.server_id}:{self.tool_name}":
            raise ValueError("capability_id must equal '{server_id}:{tool_name}'")
        if self.transport_type not in VALID_TRANSPORT_TYPES:
            raise ValueError(f"invalid transport_type: {self.transport_type!r}")
        if self.status not in VALID_CAPABILITY_STATUSES:
            raise ValueError(f"invalid capability status: {self.status!r}")
        if float(self.estimated_cost_usd) < 0.0:
            raise ValueError("estimated_cost_usd must be >= 0.0")
        if not self.version_token:
            object.__setattr__(self, "version_token", next_version_token(None, self.capability_id, self.updated_at))
        if not _VERSION_TOKEN_RE.match(self.version_token):
            raise ValueError(f"invalid version_token: {self.version_token!r}")

    def to_dict(self) -> dict[str, Any]:
        return {
            "capability_id": self.capability_id,
            "server_id": self.server_id,
            "tool_name": self.tool_name,
            "transport_type": self.transport_type,
            "description": self.description,
            "input_schema": dict(self.input_schema),
            "required_permissions": list(self.required_permissions),
            "allowed_roles": list(self.allowed_roles),
            "estimated_cost_usd": float(self.estimated_cost_usd),
            "status": self.status,
            "version_token": self.version_token,
            "updated_at": self.updated_at,
        }


@dataclass(frozen=True)
class GatewayQuotaPolicy:
    """Scoped rate, concurrency, call, token, and cost budget ceiling (FR-004)."""

    policy_id: str
    tenant_id: str
    product_id: str
    agent_id: str
    role: str
    max_requests_per_minute: int
    max_concurrent_requests: int
    max_daily_calls: int
    max_daily_cost_usd: float
    actor_id: str = "*"
    max_daily_tokens: int | None = None
    version_token: str = ""
    updated_at: str = field(default_factory=utc_now_iso)

    def __post_init__(self) -> None:
        if not _POLICY_ID_RE.match(self.policy_id):
            raise ValueError(f"invalid policy_id: {self.policy_id!r}")
        if self.role not in VALID_QUOTA_ROLES:
            raise ValueError(f"invalid quota role: {self.role!r}")
        if int(self.max_requests_per_minute) < 1:
            raise ValueError("max_requests_per_minute must be >= 1")
        if int(self.max_concurrent_requests) < 1:
            raise ValueError("max_concurrent_requests must be >= 1")
        if int(self.max_daily_calls) < 1:
            raise ValueError("max_daily_calls must be >= 1")
        if self.max_daily_tokens is not None and int(self.max_daily_tokens) < 1:
            raise ValueError("max_daily_tokens must be >= 1 when set")
        if float(self.max_daily_cost_usd) < 0.0:
            raise ValueError("max_daily_cost_usd must be >= 0.0")
        if not self.version_token:
            object.__setattr__(self, "version_token", next_version_token(None, self.policy_id, self.updated_at))

    def to_dict(self) -> dict[str, Any]:
        return {
            "policy_id": self.policy_id,
            "tenant_id": self.tenant_id,
            "product_id": self.product_id,
            "agent_id": self.agent_id,
            "actor_id": self.actor_id,
            "role": self.role,
            "max_requests_per_minute": int(self.max_requests_per_minute),
            "max_concurrent_requests": int(self.max_concurrent_requests),
            "max_daily_calls": int(self.max_daily_calls),
            "max_daily_tokens": int(self.max_daily_tokens) if self.max_daily_tokens is not None else None,
            "max_daily_cost_usd": float(self.max_daily_cost_usd),
            "version_token": self.version_token,
            "updated_at": self.updated_at,
        }


@dataclass(frozen=True)
class GatewayInvocationResult:
    """Uniform capability invocation response envelope."""

    trace_id: str
    server_id: str
    capability_id: str
    tool_name: str
    transport_type: str
    outcome: str
    latency_ms: float
    estimated_cost_usd: float
    result: dict[str, Any]

    def to_dict(self) -> dict[str, Any]:
        return {
            "trace_id": self.trace_id,
            "server_id": self.server_id,
            "capability_id": self.capability_id,
            "tool_name": self.tool_name,
            "transport_type": self.transport_type,
            "outcome": self.outcome,
            "latency_ms": round(self.latency_ms, 3),
            "estimated_cost_usd": round(self.estimated_cost_usd, 6),
            "result": dict(self.result),
        }
