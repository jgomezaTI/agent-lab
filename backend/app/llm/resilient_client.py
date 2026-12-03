from __future__ import annotations

from dataclasses import dataclass
import json
import re
import time
from typing import Any, Callable

from backend.app.audit.events import redact_text
from backend.app.llm.models import (
    ModelInvocationTelemetry,
    ModelProfile,
    ModelProfileRegistry,
)
from backend.app.llm.ports import (
    LLMProviderPort,
    LLMRequest,
    ProviderPermanentError,
    ProviderTransientError,
)
from backend.app.llm.prompt_registry import PromptRegistry
from backend.app.llm.sanitizer import EgressBlockedError, PreEgressSanitizer
from backend.app.orchestration.models import stable_prefixed_id

OutputValidator = Callable[[dict[str, Any]], list[str]]

_CODE_FENCE_RE = re.compile(r"^```(?:json)?\s*|\s*```$", re.MULTILINE)
_THINK_BLOCK_RE = re.compile(r"<think>.*?</think>", re.DOTALL | re.IGNORECASE)


class LLMInvocationError(RuntimeError):
    """Raised when an LLM invocation fails closed after exhausting retries/failover."""

    def __init__(
        self,
        message: str,
        *,
        telemetry: ModelInvocationTelemetry,
        attempt_telemetry: tuple[ModelInvocationTelemetry, ...] = (),
    ) -> None:
        super().__init__(message)
        self.telemetry = telemetry
        self.attempt_telemetry = attempt_telemetry or (telemetry,)


@dataclass(frozen=True)
class StructuredLLMResult:
    data: dict[str, Any]
    telemetry: ModelInvocationTelemetry
    attempt_telemetry: tuple[ModelInvocationTelemetry, ...] = ()


class ResilientLLMClient:
    """Provider-neutral LLM client enforcing sanitization, schema validation, retries, and backup failover."""

    def __init__(
        self,
        *,
        providers: dict[str, LLMProviderPort],
        profile_registry: ModelProfileRegistry,
        prompt_registry: PromptRegistry | None = None,
        sanitizer: PreEgressSanitizer | None = None,
        backoff_base_seconds: float = 0.01,
        telemetry_sink: Callable[[ModelInvocationTelemetry], None] | None = None,
    ) -> None:
        self.providers = dict(providers)
        self.profile_registry = profile_registry
        self.prompt_registry = prompt_registry or PromptRegistry()
        self.sanitizer = sanitizer or PreEgressSanitizer()
        self.backoff_base_seconds = max(0.0, backoff_base_seconds)
        self._telemetry_sink = telemetry_sink
        self._seq = 0

    def invoke_structured(
        self,
        *,
        run_id: str,
        trace_id: str,
        role: str,
        risk_tier: str,
        sections: dict[str, Any],
        validator: OutputValidator,
        cancel_check: Callable[[], bool] | None = None,
        remaining_timeout_seconds: float | None = None,
    ) -> StructuredLLMResult:
        call_started = time.monotonic()
        primary = self.profile_registry.resolve(role, risk_tier)
        if cancel_check and cancel_check():
            telemetry = self._record_telemetry(
                run_id=run_id,
                trace_id=trace_id,
                profile=primary,
                model_version=primary.model_name,
                used_backup=False,
                input_tokens=0,
                output_tokens=0,
                latency_ms=0.0,
                format_retries=0,
                transient_retries=0,
                contract_valid=False,
                outcome="cancelled",
                reasoning_summary="Invocation cancelled before outbound request.",
            )
            raise LLMInvocationError("provisioning run cancelled", telemetry=telemetry)

        if remaining_timeout_seconds is not None and remaining_timeout_seconds <= 0:
            telemetry = self._record_telemetry(
                run_id=run_id,
                trace_id=trace_id,
                profile=primary,
                model_version=primary.model_name,
                used_backup=False,
                input_tokens=0,
                output_tokens=0,
                latency_ms=0.0,
                format_retries=0,
                transient_retries=0,
                contract_valid=False,
                outcome="timed_out",
                reasoning_summary="Remaining run timeout exhausted before outbound model request.",
            )
            raise LLMInvocationError("remaining run timeout exceeded", telemetry=telemetry)

        try:
            sanitized = self.sanitizer.sanitize_and_frame(
                role=role,
                sections=sections,
                max_input_tokens=primary.max_input_tokens,
            )
        except EgressBlockedError as exc:
            telemetry = self._record_telemetry(
                run_id=run_id,
                trace_id=trace_id,
                profile=primary,
                model_version=primary.model_name,
                used_backup=False,
                input_tokens=0,
                output_tokens=0,
                latency_ms=0.0,
                format_retries=0,
                transient_retries=0,
                contract_valid=False,
                outcome="egress_blocked",
                reasoning_summary=f"Pre-egress gate blocked call: {exc}",
            )
            raise LLMInvocationError(str(exc), telemetry=telemetry) from exc

        try:
            primary_res = self._execute_with_profile(
                run_id=run_id,
                trace_id=trace_id,
                profile=primary,
                sanitized_text=sanitized.rendered_text,
                validator=validator,
                used_backup=False,
                cancel_check=cancel_check,
                remaining_timeout_seconds=remaining_timeout_seconds,
                call_started=call_started,
            )
            return StructuredLLMResult(
                data=primary_res.data,
                telemetry=primary_res.telemetry,
                attempt_telemetry=(primary_res.telemetry,),
            )
        except LLMInvocationError as primary_err:
            if primary_err.telemetry.outcome not in {"provider_failed", "timed_out"}:
                raise
            if remaining_timeout_seconds is not None:
                rem_after_primary = remaining_timeout_seconds - (time.monotonic() - call_started)
                if rem_after_primary <= 0:
                    raise
            # Single audited failover to a pre-approved, security-evaluated backup ModelProfile
            try:
                backup = self.profile_registry.resolve_backup(primary)
            except (PermissionError, ValueError) as backup_policy_err:
                raise LLMInvocationError(
                    f"primary failed and backup ineligible: {backup_policy_err}",
                    telemetry=primary_err.telemetry,
                    attempt_telemetry=primary_err.attempt_telemetry,
                ) from backup_policy_err

            if backup is None:
                raise

            backup_sanitized = self.sanitizer.sanitize_and_frame(
                role=role,
                sections=sections,
                max_input_tokens=backup.max_input_tokens,
            )
            try:
                backup_res = self._execute_with_profile(
                    run_id=run_id,
                    trace_id=trace_id,
                    profile=backup,
                    sanitized_text=backup_sanitized.rendered_text,
                    validator=validator,
                    used_backup=True,
                    cancel_check=cancel_check,
                    remaining_timeout_seconds=remaining_timeout_seconds,
                    call_started=call_started,
                )
            except LLMInvocationError as backup_err:
                raise LLMInvocationError(
                    str(backup_err),
                    telemetry=backup_err.telemetry,
                    attempt_telemetry=(*primary_err.attempt_telemetry, *backup_err.attempt_telemetry),
                ) from backup_err

            return StructuredLLMResult(
                data=backup_res.data,
                telemetry=backup_res.telemetry,
                attempt_telemetry=(*primary_err.attempt_telemetry, backup_res.telemetry),
            )

    def _execute_with_profile(
        self,
        *,
        run_id: str,
        trace_id: str,
        profile: ModelProfile,
        sanitized_text: str,
        validator: OutputValidator,
        used_backup: bool,
        cancel_check: Callable[[], bool] | None,
        remaining_timeout_seconds: float | None = None,
        call_started: float | None = None,
    ) -> StructuredLLMResult:
        started_ref = call_started if call_started is not None else time.monotonic()

        def _remaining_budget() -> float | None:
            if remaining_timeout_seconds is None:
                return None
            return remaining_timeout_seconds - (time.monotonic() - started_ref)

        provider = self.providers.get(profile.provider)
        if provider is None:
            telemetry = self._record_telemetry(
                run_id=run_id,
                trace_id=trace_id,
                profile=profile,
                model_version=profile.model_name,
                used_backup=used_backup,
                input_tokens=0,
                output_tokens=0,
                latency_ms=0.0,
                format_retries=0,
                transient_retries=0,
                contract_valid=False,
                outcome="provider_failed",
                reasoning_summary=f"Provider '{profile.provider}' is not registered.",
            )
            raise LLMInvocationError(f"provider '{profile.provider}' unavailable", telemetry=telemetry)

        template = self.prompt_registry.get(profile.prompt_template_version)
        total_in = 0
        total_out = 0
        total_latency = 0.0
        transient_retries = 0
        format_retries = 0
        last_model_version = profile.model_name
        repair_hint = ""

        for format_attempt in range(profile.max_format_retries + 1):
            if cancel_check and cancel_check():
                telemetry = self._record_telemetry(
                    run_id=run_id,
                    trace_id=trace_id,
                    profile=profile,
                    model_version=last_model_version,
                    used_backup=used_backup,
                    input_tokens=total_in,
                    output_tokens=total_out,
                    latency_ms=total_latency,
                    format_retries=format_retries,
                    transient_retries=transient_retries,
                    contract_valid=False,
                    outcome="cancelled",
                    reasoning_summary="Cancelled during model retry loop.",
                )
                raise LLMInvocationError("provisioning run cancelled", telemetry=telemetry)

            rem = _remaining_budget()
            if rem is not None and rem <= 0:
                telemetry = self._record_telemetry(
                    run_id=run_id,
                    trace_id=trace_id,
                    profile=profile,
                    model_version=last_model_version,
                    used_backup=used_backup,
                    input_tokens=total_in,
                    output_tokens=total_out,
                    latency_ms=total_latency,
                    format_retries=format_retries,
                    transient_retries=transient_retries,
                    contract_valid=False,
                    outcome="timed_out",
                    reasoning_summary="Remaining run timeout exhausted before model attempt.",
                )
                raise LLMInvocationError("remaining run timeout exceeded", telemetry=telemetry)

            effective_timeout = min(profile.timeout_seconds, rem) if rem is not None else profile.timeout_seconds
            payload_text = sanitized_text if not repair_hint else f"{sanitized_text}\n\nFORMAT_REPAIR_ERRORS: {repair_hint}"
            req = LLMRequest(
                system_prompt=template.system_instructions,
                user_payload=payload_text,
                model_name=profile.model_name,
                max_output_tokens=profile.max_output_tokens,
                temperature=profile.temperature,
                timeout_seconds=max(0.01, effective_timeout),
                role=profile.role,
                json_mode=True,
            )

            response = None
            for trans_attempt in range(profile.max_transient_retries + 1):
                try:
                    response = provider.invoke(req)
                    break
                except ProviderTransientError as exc:
                    rem_retry = _remaining_budget()
                    if trans_attempt < profile.max_transient_retries and (rem_retry is None or rem_retry > 0):
                        transient_retries += 1
                        if self.backoff_base_seconds > 0:
                            sleep_duration = self.backoff_base_seconds * (2**trans_attempt)
                            if rem_retry is not None:
                                sleep_duration = min(sleep_duration, max(0.0, rem_retry))
                            if sleep_duration > 0:
                                time.sleep(sleep_duration)
                        rem_after_sleep = _remaining_budget()
                        if rem_after_sleep is not None and rem_after_sleep <= 0:
                            telemetry = self._record_telemetry(
                                run_id=run_id,
                                trace_id=trace_id,
                                profile=profile,
                                model_version=last_model_version,
                                used_backup=used_backup,
                                input_tokens=total_in,
                                output_tokens=total_out,
                                latency_ms=total_latency,
                                format_retries=format_retries,
                                transient_retries=transient_retries,
                                contract_valid=False,
                                outcome="timed_out",
                                reasoning_summary="Remaining run timeout exhausted during transient retry backoff.",
                            )
                            raise LLMInvocationError("remaining run timeout exceeded", telemetry=telemetry) from exc
                        if rem_after_sleep is not None:
                            req = LLMRequest(
                                system_prompt=req.system_prompt,
                                user_payload=req.user_payload,
                                model_name=req.model_name,
                                max_output_tokens=req.max_output_tokens,
                                temperature=req.temperature,
                                timeout_seconds=max(0.01, min(profile.timeout_seconds, rem_after_sleep)),
                                role=req.role,
                                json_mode=req.json_mode,
                            )
                        continue
                    is_timeout = "timeout" in str(exc).lower() or (rem_retry is not None and rem_retry <= 0)
                    telemetry = self._record_telemetry(
                        run_id=run_id,
                        trace_id=trace_id,
                        profile=profile,
                        model_version=last_model_version,
                        used_backup=used_backup,
                        input_tokens=total_in,
                        output_tokens=total_out,
                        latency_ms=total_latency,
                        format_retries=format_retries,
                        transient_retries=transient_retries,
                        contract_valid=False,
                        outcome="timed_out" if is_timeout else "provider_failed",
                        reasoning_summary=f"Transient provider failure exhausted retries: {exc}",
                    )
                    raise LLMInvocationError(str(exc), telemetry=telemetry) from exc
                except ProviderPermanentError as exc:
                    telemetry = self._record_telemetry(
                        run_id=run_id,
                        trace_id=trace_id,
                        profile=profile,
                        model_version=last_model_version,
                        used_backup=used_backup,
                        input_tokens=total_in,
                        output_tokens=total_out,
                        latency_ms=total_latency,
                        format_retries=format_retries,
                        transient_retries=transient_retries,
                        contract_valid=False,
                        outcome="provider_failed",
                        reasoning_summary=f"Permanent provider error: {exc}",
                    )
                    raise LLMInvocationError(str(exc), telemetry=telemetry) from exc

            assert response is not None
            total_in += response.input_tokens
            total_out += response.output_tokens
            total_latency = round(total_latency + response.latency_ms, 2)
            last_model_version = response.model_version

            parsed, parse_errors = self._parse_and_validate(response.content, validator)
            if not parse_errors and parsed is not None:
                reasoning = redact_text(str(parsed.get("reasoning_summary") or parsed.get("summary") or parsed.get("rationale") or "Structured response validated."))
                telemetry = self._record_telemetry(
                    run_id=run_id,
                    trace_id=trace_id,
                    profile=profile,
                    model_version=last_model_version,
                    used_backup=used_backup,
                    input_tokens=total_in,
                    output_tokens=total_out,
                    latency_ms=total_latency,
                    format_retries=format_retries,
                    transient_retries=transient_retries,
                    contract_valid=True,
                    outcome="succeeded",
                    reasoning_summary=reasoning[:400],
                )
                return StructuredLLMResult(data=parsed, telemetry=telemetry)

            if format_attempt < profile.max_format_retries:
                format_retries += 1
                repair_hint = "; ".join(parse_errors)
                continue

            telemetry = self._record_telemetry(
                run_id=run_id,
                trace_id=trace_id,
                profile=profile,
                model_version=last_model_version,
                used_backup=used_backup,
                input_tokens=total_in,
                output_tokens=total_out,
                latency_ms=total_latency,
                format_retries=format_retries,
                transient_retries=transient_retries,
                contract_valid=False,
                outcome="format_failed",
                reasoning_summary=f"Contract validation failed after {format_retries} repair retries: {'; '.join(parse_errors)}",
            )
            raise LLMInvocationError(f"invalid model output: {'; '.join(parse_errors)}", telemetry=telemetry)

        raise RuntimeError("unreachable")

    @staticmethod
    def _parse_and_validate(raw_content: str, validator: OutputValidator) -> tuple[dict[str, Any] | None, list[str]]:
        stripped = _THINK_BLOCK_RE.sub("", raw_content).strip()
        cleaned = _CODE_FENCE_RE.sub("", stripped).strip()
        try:
            obj = json.loads(cleaned)
        except json.JSONDecodeError as exc:
            return None, [f"JSON decode error: {exc.msg}"]
        if not isinstance(obj, dict):
            return None, ["response root must be a JSON object"]
        errors = validator(obj)
        if errors:
            return None, errors
        return obj, []

    def _record_telemetry(
        self,
        *,
        run_id: str,
        trace_id: str,
        profile: ModelProfile,
        model_version: str,
        used_backup: bool,
        input_tokens: int,
        output_tokens: int,
        latency_ms: float,
        format_retries: int,
        transient_retries: int,
        contract_valid: bool,
        outcome: str,
        reasoning_summary: str,
    ) -> ModelInvocationTelemetry:
        self._seq += 1
        telemetry = ModelInvocationTelemetry(
            invocation_id=stable_prefixed_id("inv", [run_id, self._seq, profile.profile_id, outcome]),
            run_id=run_id,
            trace_id=trace_id,
            role=profile.role,
            model_profile_id=profile.profile_id,
            provider=profile.provider,
            model_version=model_version,
            prompt_template_version=profile.prompt_template_version,
            used_backup_failover=used_backup,
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            estimated_cost_usd=profile.estimate_cost_usd(input_tokens, output_tokens),
            latency_ms=latency_ms,
            format_retry_count=format_retries,
            transient_retry_count=transient_retries,
            contract_valid=contract_valid,
            outcome=outcome,
            reasoning_summary=redact_text(reasoning_summary),
        )
        if self._telemetry_sink is not None:
            self._telemetry_sink(telemetry)
        return telemetry
