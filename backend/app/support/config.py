from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class SupportPolicyConfig:
    """Configurable bounds for Autonomous Support Agent, Assisted Operations, and Channel Memory."""

    service_id: str = "agentlab_support_agent_v1"
    expected_audience: str = "agentlab-support-api"
    max_knowledge_refinements: int = 2
    max_operational_calls: int = 4
    max_context_tokens: int = 2048
    default_top_k: int = 5
    turn_timeout_seconds: float = 8.0
    max_manual_bytes: int = 5 * 1024 * 1024
    max_upload_bytes: int = 1024 * 1024
    max_batch_rows: int = 100
    preview_ttl_seconds: float = 300.0
    memory_ttl_seconds: float = 3600.0
    max_turns: int = 10

    def __post_init__(self) -> None:
        if self.max_knowledge_refinements < 0 or self.max_knowledge_refinements > 5:
            raise ValueError("max_knowledge_refinements must be within [0, 5]")
        if self.max_operational_calls < 1 or self.max_operational_calls > 20:
            raise ValueError("max_operational_calls must be within [1, 20]")
        if self.max_context_tokens < 64:
            raise ValueError("max_context_tokens must be >= 64")
        if self.default_top_k < 1 or self.default_top_k > 20:
            raise ValueError("default_top_k must be within [1, 20]")
        if self.turn_timeout_seconds <= 0:
            raise ValueError("turn_timeout_seconds must be > 0")
        if self.max_upload_bytes < 64:
            raise ValueError("max_upload_bytes must be >= 64")
        if self.max_batch_rows < 1:
            raise ValueError("max_batch_rows must be >= 1")
        if self.preview_ttl_seconds <= 0:
            raise ValueError("preview_ttl_seconds must be > 0")
        if self.memory_ttl_seconds <= 0:
            raise ValueError("memory_ttl_seconds must be > 0")
        if self.max_turns < 1:
            raise ValueError("max_turns must be >= 1")
