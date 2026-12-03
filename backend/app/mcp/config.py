from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class RuntimePolicyConfig:
    """Configurable protection and operational bounds for the Governed MCP Runtime."""

    runtime_id: str = "agentlab_mcp_runtime_v1"
    expected_audience: str = "agentlab-mcp-runtime"
    clock_skew_seconds: int = 30
    max_calls_per_trace: int = 10
    max_identical_failures: int = 2
    tool_timeout_seconds: float = 10.0
    default_max_items: int = 100
    default_max_payload_bytes: int = 65536
    caller_rate_limit_rpm: int = 60
    customer_tool_rate_limit_rpm: int = 120
    connector_rate_limit_rpm: int = 120
    cb_failure_threshold: int = 5
    cb_cooldown_seconds: float = 30.0
    cache_ttl_seconds: float = 60.0
    cache_max_entries: int = 1000

    def __post_init__(self) -> None:
        if not self.runtime_id.strip():
            raise ValueError("runtime_id must be non-empty")
        if not self.expected_audience.strip():
            raise ValueError("expected_audience must be non-empty")
        if self.clock_skew_seconds < 0 or self.clock_skew_seconds > 300:
            raise ValueError("clock_skew_seconds must be within [0, 300]")
        if self.max_calls_per_trace < 1:
            raise ValueError("max_calls_per_trace must be >= 1")
        if self.max_identical_failures < 1:
            raise ValueError("max_identical_failures must be >= 1")
        if self.tool_timeout_seconds <= 0 or self.tool_timeout_seconds > 30.0:
            raise ValueError("tool_timeout_seconds must be within (0, 30]")
        if self.default_max_items < 1 or self.default_max_items > 10000:
            raise ValueError("default_max_items must be within [1, 10000]")
        if self.default_max_payload_bytes < 256 or self.default_max_payload_bytes > 1048576:
            raise ValueError("default_max_payload_bytes must be within [256, 1048576]")
        for rpm_field in ("caller_rate_limit_rpm", "customer_tool_rate_limit_rpm", "connector_rate_limit_rpm"):
            if getattr(self, rpm_field) < 1:
                raise ValueError(f"{rpm_field} must be >= 1")
        if self.cb_failure_threshold < 1:
            raise ValueError("cb_failure_threshold must be >= 1")
        if self.cb_cooldown_seconds <= 0:
            raise ValueError("cb_cooldown_seconds must be > 0")
        if self.cache_ttl_seconds <= 0:
            raise ValueError("cache_ttl_seconds must be > 0")
        if self.cache_max_entries < 1:
            raise ValueError("cache_max_entries must be >= 1")
