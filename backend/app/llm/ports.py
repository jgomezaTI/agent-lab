from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol


class ProviderTransientError(RuntimeError):
    """Retryable provider error (e.g., HTTP 429, 502, 503, transient network timeout)."""


class ProviderPermanentError(RuntimeError):
    """Non-retryable provider error (e.g., invalid auth, model unavailable, unsupported request)."""


@dataclass(frozen=True)
class LLMRequest:
    system_prompt: str
    user_payload: str
    model_name: str
    max_output_tokens: int
    temperature: float
    timeout_seconds: float
    role: str
    json_mode: bool = True


@dataclass(frozen=True)
class LLMResponse:
    content: str
    model_version: str
    input_tokens: int
    output_tokens: int
    latency_ms: float


class LLMProviderPort(Protocol):
    provider_name: str

    def invoke(self, request: LLMRequest) -> LLMResponse: ...
