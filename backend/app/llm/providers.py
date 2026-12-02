from __future__ import annotations

import json
import os
import time
from typing import Any, Callable
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from backend.app.llm.ports import (
    LLMRequest,
    LLMResponse,
    ProviderPermanentError,
    ProviderTransientError,
)


class OpenAICompatibleProvider:
    """Stdlib HTTP adapter for OpenAI-compatible `/v1/chat/completions` endpoints."""

    provider_name = "openai_compatible"

    def __init__(
        self,
        *,
        base_url: str | None = None,
        api_key_env: str = "AGENTLAB_LLM_API_KEY",
    ) -> None:
        self.base_url = (base_url or os.environ.get("AGENTLAB_LLM_BASE_URL", "https://api.openai.com/v1")).rstrip("/")
        self.api_key_env = api_key_env

    def invoke(self, request: LLMRequest) -> LLMResponse:
        api_key = os.environ.get(self.api_key_env, "").strip()
        if not api_key:
            raise ProviderPermanentError(f"missing LLM credentials in environment variable '{self.api_key_env}'")

        body: dict[str, Any] = {
            "model": request.model_name,
            "temperature": request.temperature,
            "max_tokens": request.max_output_tokens,
            "messages": [
                {"role": "system", "content": request.system_prompt},
                {"role": "user", "content": request.user_payload},
            ],
        }
        if request.json_mode:
            body["response_format"] = {"type": "json_object"}

        req = Request(
            url=f"{self.base_url}/chat/completions",
            data=json.dumps(body).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {api_key}",
            },
            method="POST",
        )
        started = time.monotonic()
        try:
            with urlopen(req, timeout=request.timeout_seconds) as resp:
                raw = json.loads(resp.read().decode("utf-8"))
        except HTTPError as exc:
            if exc.code in {408, 429, 500, 502, 503, 504}:
                raise ProviderTransientError(f"provider HTTP {exc.code}") from exc
            raise ProviderPermanentError(f"provider HTTP {exc.code}") from exc
        except (URLError, TimeoutError) as exc:
            raise ProviderTransientError(f"provider network/timeout error: {type(exc).__name__}") from exc

        latency_ms = round((time.monotonic() - started) * 1000.0, 2)
        content = raw["choices"][0]["message"]["content"]
        usage = raw.get("usage", {})
        return LLMResponse(
            content=content,
            model_version=str(raw.get("model") or request.model_name),
            input_tokens=int(usage.get("prompt_tokens", 0)),
            output_tokens=int(usage.get("completion_tokens", 0)),
            latency_ms=latency_ms,
        )


class GeminiProvider:
    """Stdlib HTTP adapter for Gemini `generateContent` REST endpoints."""

    provider_name = "gemini"

    def __init__(
        self,
        *,
        base_url: str = "https://generativelanguage.googleapis.com/v1beta",
        api_key_env: str = "AGENTLAB_GEMINI_API_KEY",
        fallback_api_key_env: str = "AGENTLAB_LLM_API_KEY",
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.api_key_env = api_key_env
        self.fallback_api_key_env = fallback_api_key_env

    def resolve_api_key(self) -> str:
        primary = os.environ.get(self.api_key_env, "").strip()
        if primary:
            return primary
        return os.environ.get(self.fallback_api_key_env, "").strip()

    def invoke(self, request: LLMRequest) -> LLMResponse:
        api_key = self.resolve_api_key()
        if not api_key:
            raise ProviderPermanentError(
                f"missing Gemini credentials in environment variables '{self.api_key_env}' or '{self.fallback_api_key_env}'"
            )

        body: dict[str, Any] = {
            "system_instruction": {"parts": [{"text": request.system_prompt}]},
            "contents": [{"role": "user", "parts": [{"text": request.user_payload}]}],
            "generationConfig": {
                "temperature": request.temperature,
                "maxOutputTokens": request.max_output_tokens,
            },
        }
        if request.json_mode:
            body["generationConfig"]["responseMimeType"] = "application/json"

        req = Request(
            url=f"{self.base_url}/models/{request.model_name}:generateContent",
            data=json.dumps(body).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "x-goog-api-key": api_key,
            },
            method="POST",
        )
        started = time.monotonic()
        try:
            with urlopen(req, timeout=request.timeout_seconds) as resp:
                raw = json.loads(resp.read().decode("utf-8"))
        except HTTPError as exc:
            if exc.code in {408, 429, 500, 502, 503, 504}:
                raise ProviderTransientError(f"gemini HTTP {exc.code}") from exc
            raise ProviderPermanentError(f"gemini HTTP {exc.code}") from exc
        except (URLError, TimeoutError) as exc:
            raise ProviderTransientError(f"gemini network/timeout error: {type(exc).__name__}") from exc

        latency_ms = round((time.monotonic() - started) * 1000.0, 2)
        candidates = raw.get("candidates") or []
        if not candidates:
            raise ProviderPermanentError("gemini returned empty candidates")
        parts = candidates[0].get("content", {}).get("parts", [])
        text = "".join(str(p.get("text", "")) for p in parts)
        usage = raw.get("usageMetadata", {})
        return LLMResponse(
            content=text,
            model_version=str(raw.get("modelVersion") or request.model_name),
            input_tokens=int(usage.get("promptTokenCount", 0)),
            output_tokens=int(usage.get("candidatesTokenCount", 0)),
            latency_ms=latency_ms,
        )


StubHandler = Callable[[LLMRequest, int], LLMResponse | dict[str, Any] | str]


class StubLLMProvider:
    """Deterministic offline provider supporting scripted responses and fault injection."""

    provider_name = "stub"

    def __init__(
        self,
        *,
        handler: StubHandler | None = None,
        scripted_responses: list[Any] | None = None,
        provider_name: str = "stub",
    ) -> None:
        self.provider_name = provider_name
        self._handler = handler
        self._script = list(scripted_responses or [])
        self.calls: list[LLMRequest] = []

    def invoke(self, request: LLMRequest) -> LLMResponse:
        call_index = len(self.calls)
        self.calls.append(request)

        if self._handler is not None:
            result = self._handler(request, call_index)
        elif call_index < len(self._script):
            result = self._script[call_index]
        else:
            raise ProviderPermanentError("stub provider has no more scripted responses")

        if isinstance(result, BaseException):
            raise result
        if isinstance(result, LLMResponse):
            return result
        if isinstance(result, dict):
            content = json.dumps(result)
        else:
            content = str(result)
        est_in = max(16, len(request.user_payload) // 4)
        est_out = max(16, len(content) // 4)
        return LLMResponse(
            content=content,
            model_version=request.model_name,
            input_tokens=est_in,
            output_tokens=est_out,
            latency_ms=1.5,
        )


def build_provider_from_env() -> OpenAICompatibleProvider | GeminiProvider:
    """Instantiate a live LLM provider adapter strictly from external environment variables."""
    provider_kind = os.environ.get("AGENTLAB_LLM_PROVIDER", "openai_compatible").strip().lower()
    base_url = os.environ.get("AGENTLAB_LLM_BASE_URL", "").strip()
    if provider_kind == "openai_compatible":
        return OpenAICompatibleProvider(
            base_url=base_url or None,
            api_key_env="AGENTLAB_LLM_API_KEY",
        )
    if provider_kind == "gemini":
        return GeminiProvider(
            base_url=base_url or "https://generativelanguage.googleapis.com/v1beta",
            api_key_env="AGENTLAB_GEMINI_API_KEY",
            fallback_api_key_env="AGENTLAB_LLM_API_KEY",
        )
    raise ValueError(
        f"unsupported AGENTLAB_LLM_PROVIDER: {provider_kind!r} (expected 'openai_compatible' or 'gemini')"
    )
