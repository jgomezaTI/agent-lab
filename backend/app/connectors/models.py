from __future__ import annotations

from dataclasses import dataclass, field
import re
from typing import Any
from urllib.parse import urlsplit

VALID_ENVIRONMENTS = frozenset({"local", "sandbox", "staging", "production"})
VALID_CONNECTOR_TYPES = frozenset({"http_api", "read_only_view", "parameterized_service"})
VALID_HTTP_METHODS = frozenset({"GET", "HEAD"})
_SECRET_REF_RE = re.compile(r"^secret://[A-Za-z0-9._/-]+$")


@dataclass(frozen=True)
class ConnectorMethodSpec:
    http_method: str
    path_template: str
    query_params: tuple[str, ...] = ()
    items_field: str = ""
    total_field: str = ""

    def __post_init__(self) -> None:
        if self.http_method not in VALID_HTTP_METHODS:
            raise ValueError(f"unsupported connector http_method: {self.http_method!r}")
        if not self.path_template.startswith("/"):
            raise ValueError(f"path_template must start with '/': {self.path_template!r}")

    def to_dict(self) -> dict[str, Any]:
        out: dict[str, Any] = {
            "http_method": self.http_method,
            "path_template": self.path_template,
        }
        if self.query_params:
            out["query_params"] = list(self.query_params)
        if self.items_field:
            out["items_field"] = self.items_field
        if self.total_field:
            out["total_field"] = self.total_field
        return out

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "ConnectorMethodSpec":
        return cls(
            http_method=str(data["http_method"]).upper(),
            path_template=str(data["path_template"]),
            query_params=tuple(str(p) for p in data.get("query_params", ())),
            items_field=str(data.get("items_field", "")),
            total_field=str(data.get("total_field", "")),
        )


@dataclass(frozen=True)
class OperationalConnectorBinding:
    binding_id: str
    customer_id: str
    product_id: str
    environment: str
    interface_name: str
    connector_type: str
    base_url: str
    allowed_domains: tuple[str, ...]
    allowed_methods: dict[str, ConnectorMethodSpec]
    secret_ref: str
    auth_header_name: str = "X-Connector-Api-Key"
    auth_scheme: str = ""
    timeout_seconds: float = 10.0
    rate_limit_rpm: int = 120
    cb_failure_threshold: int = 5
    cb_cooldown_seconds: float = 30.0
    allow_insecure_local_http: bool = False
    local_test_hosts: tuple[str, ...] = ()

    def __post_init__(self) -> None:
        if len(self.binding_id) < 6:
            raise ValueError("binding_id must have length >= 6")
        for req in ("customer_id", "product_id", "interface_name"):
            if not getattr(self, req).strip():
                raise ValueError(f"{req} must be non-empty")
        if len(self.interface_name) < 2:
            raise ValueError("interface_name must have length >= 2")
        if self.environment not in VALID_ENVIRONMENTS:
            raise ValueError(f"unsupported environment: {self.environment!r}")
        if self.connector_type not in VALID_CONNECTOR_TYPES:
            raise ValueError(f"unsupported connector_type: {self.connector_type!r}")
        parsed = urlsplit(self.base_url)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            raise ValueError(f"invalid base_url: {self.base_url!r}")
        if not self.allowed_domains:
            raise ValueError("allowed_domains must contain at least one domain")
        if not self.allowed_methods:
            raise ValueError("allowed_methods must contain at least one method")
        if not _SECRET_REF_RE.match(self.secret_ref):
            raise ValueError("secret_ref must match ^secret://[A-Za-z0-9._/-]+$ (never embed literal secrets)")
        if self.timeout_seconds <= 0 or self.timeout_seconds > 30.0:
            raise ValueError("timeout_seconds must be within (0, 30]")
        if self.rate_limit_rpm < 1 or self.rate_limit_rpm > 100000:
            raise ValueError("rate_limit_rpm must be within [1, 100000]")
        if self.cb_failure_threshold < 1 or self.cb_failure_threshold > 100:
            raise ValueError("cb_failure_threshold must be within [1, 100]")
        if self.cb_cooldown_seconds <= 0 or self.cb_cooldown_seconds > 600.0:
            raise ValueError("cb_cooldown_seconds must be within (0, 600]")
        if self.environment in {"staging", "production"}:
            if self.allow_insecure_local_http:
                raise ValueError("allow_insecure_local_http is forbidden in staging/production")
            if self.local_test_hosts:
                raise ValueError("local_test_hosts is forbidden in staging/production")
            if parsed.scheme != "https":
                raise ValueError("staging/production connectors must use https:// base_url")

    def to_dict(self) -> dict[str, Any]:
        return {
            "binding_id": self.binding_id,
            "customer_id": self.customer_id,
            "product_id": self.product_id,
            "environment": self.environment,
            "interface_name": self.interface_name,
            "connector_type": self.connector_type,
            "base_url": self.base_url,
            "allowed_domains": list(self.allowed_domains),
            "allowed_methods": {k: v.to_dict() for k, v in self.allowed_methods.items()},
            "secret_ref": self.secret_ref,
            "auth_header_name": self.auth_header_name,
            "auth_scheme": self.auth_scheme,
            "timeout_seconds": self.timeout_seconds,
            "rate_limit_rpm": self.rate_limit_rpm,
            "cb_failure_threshold": self.cb_failure_threshold,
            "cb_cooldown_seconds": self.cb_cooldown_seconds,
            "allow_insecure_local_http": self.allow_insecure_local_http,
            "local_test_hosts": list(self.local_test_hosts),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "OperationalConnectorBinding":
        raw_methods = data.get("allowed_methods", {})
        methods = {
            name: (spec if isinstance(spec, ConnectorMethodSpec) else ConnectorMethodSpec.from_dict(spec))
            for name, spec in raw_methods.items()
        }
        return cls(
            binding_id=str(data["binding_id"]),
            customer_id=str(data["customer_id"]),
            product_id=str(data["product_id"]),
            environment=str(data["environment"]),
            interface_name=str(data["interface_name"]),
            connector_type=str(data["connector_type"]),
            base_url=str(data["base_url"]),
            allowed_domains=tuple(str(d).lower() for d in data.get("allowed_domains", ())),
            allowed_methods=methods,
            secret_ref=str(data["secret_ref"]),
            auth_header_name=str(data.get("auth_header_name", "X-Connector-Api-Key")),
            auth_scheme=str(data.get("auth_scheme", "")),
            timeout_seconds=float(data.get("timeout_seconds", 10.0)),
            rate_limit_rpm=int(data.get("rate_limit_rpm", 120)),
            cb_failure_threshold=int(data.get("cb_failure_threshold", 5)),
            cb_cooldown_seconds=float(data.get("cb_cooldown_seconds", 30.0)),
            allow_insecure_local_http=bool(data.get("allow_insecure_local_http", False)),
            local_test_hosts=tuple(str(h).lower() for h in data.get("local_test_hosts", ())),
        )


@dataclass(frozen=True)
class ConnectorResponse:
    """Structured result returned from an operational customer connector."""

    data: Any
    status_code: int = 200
    no_store: bool = False
    total_available: int | None = None
    headers: dict[str, str] = field(default_factory=dict)
