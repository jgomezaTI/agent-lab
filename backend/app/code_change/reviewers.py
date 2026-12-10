from __future__ import annotations

import json
import re
import time
from typing import Any, Protocol

from backend.app.audit.events import redact_text

from .models import LlmCallTelemetry, ReviewVerdict, VerificationReport


class CodeDiffReviewerPort(Protocol):
    """Port for Security and Optimization diff reviewers (FR-004)."""

    reviewer_name: str
    estimated_cost_usd: float

    def review(
        self,
        *,
        summary: str,
        unified_diff: str,
        tier1_report: VerificationReport | None,
        tier2_report: VerificationReport | None,
        iteration: int,
    ) -> tuple[ReviewVerdict, LlmCallTelemetry]:
        ...


class DeterministicSecurityDiffReviewer:
    """Offline deterministic SecurityReviewer double checking residual security anti-patterns."""

    reviewer_name = "security_reviewer"

    def __init__(self, *, model_name: str = "deterministic_security_v1", cost_usd: float = 0.002) -> None:
        self.model_name = model_name
        self.estimated_cost_usd = float(cost_usd)

    def review(
        self,
        *,
        summary: str,
        unified_diff: str,
        tier1_report: VerificationReport | None,
        tier2_report: VerificationReport | None,
        iteration: int,
    ) -> tuple[ReviewVerdict, LlmCallTelemetry]:
        t0 = time.perf_counter()
        findings: list[str] = []
        added_lines = [line[1:] for line in unified_diff.splitlines() if line.startswith("+") and not line.startswith("+++")]
        joined = "\n".join(added_lines)

        if re.search(r"(?i)verify\s*=\s*False|CURLOPT_SSL_VERIFYPEER\s*,\s*false", joined):
            findings.append("TLS certificate verification disabled in added code")
        if re.search(r"(?i)chmod\s*\([^)]*0?777|0o777", joined):
            findings.append("Overly permissive 0777 file mode detected")
        if re.search(r"(?i)innerHTML\s*=|dangerouslySetInnerHTML", joined):
            findings.append("Potential XSS sink (innerHTML / dangerouslySetInnerHTML) without sanitization")

        verdict = "rejected" if findings else "approved"
        latency_ms = (time.perf_counter() - t0) * 1000.0
        prompt_tokens = max(50, len(unified_diff) // 4)
        completion_tokens = 45
        return (
            ReviewVerdict(
                reviewer_name=self.reviewer_name,
                verdict=verdict,
                summary="Security review passed with no findings" if not findings else "; ".join(findings),
                findings=tuple(findings),
                cost_usd=self.estimated_cost_usd,
                latency_ms=latency_ms,
            ),
            LlmCallTelemetry(
                role="security_reviewer",
                model_name=self.model_name,
                iteration=iteration,
                prompt_tokens=prompt_tokens,
                completion_tokens=completion_tokens,
                cost_usd=self.estimated_cost_usd,
                latency_ms=latency_ms,
            ),
        )


class DeterministicOptimizationDiffReviewer:
    """Offline deterministic OptimizationReviewer double checking query/loop anti-patterns."""

    reviewer_name = "optimization_reviewer"

    def __init__(self, *, model_name: str = "deterministic_optimization_v1", cost_usd: float = 0.0015) -> None:
        self.model_name = model_name
        self.estimated_cost_usd = float(cost_usd)

    def review(
        self,
        *,
        summary: str,
        unified_diff: str,
        tier1_report: VerificationReport | None,
        tier2_report: VerificationReport | None,
        iteration: int,
    ) -> tuple[ReviewVerdict, LlmCallTelemetry]:
        t0 = time.perf_counter()
        findings: list[str] = []
        added_lines = [line[1:] for line in unified_diff.splitlines() if line.startswith("+") and not line.startswith("+++")]
        joined = "\n".join(added_lines)

        if re.search(r"(?i)SELECT\s+\*\s+FROM\s+\w+\s*(?:;|\")", joined):
            findings.append("Unbounded SELECT * without explicit column list or LIMIT")
        if re.search(r"\bwhile\s+True\s*:", joined) and "break" not in joined:
            findings.append("Potential unbounded loop without break guard")

        verdict = "changes_requested" if findings else "approved"
        latency_ms = (time.perf_counter() - t0) * 1000.0
        prompt_tokens = max(50, len(unified_diff) // 4)
        completion_tokens = 40
        return (
            ReviewVerdict(
                reviewer_name=self.reviewer_name,
                verdict=verdict,
                summary="Optimization review passed" if not findings else "; ".join(findings),
                findings=tuple(findings),
                cost_usd=self.estimated_cost_usd,
                latency_ms=latency_ms,
            ),
            LlmCallTelemetry(
                role="optimization_reviewer",
                model_name=self.model_name,
                iteration=iteration,
                prompt_tokens=prompt_tokens,
                completion_tokens=completion_tokens,
                cost_usd=self.estimated_cost_usd,
                latency_ms=latency_ms,
            ),
        )


class LlmDiffReviewerAdapter:
    """Live LLM adapter wrapping `ResilientLLMClient` (003/LiteLLM) with pre-LLM redaction."""

    def __init__(
        self,
        *,
        reviewer_name: str,
        llm_client: Any,
        model_name: str = "litellm_reviewer",
        estimated_cost_usd: float = 0.01,
    ) -> None:
        self.reviewer_name = reviewer_name
        self.llm_client = llm_client
        self.model_name = model_name
        self.estimated_cost_usd = float(estimated_cost_usd)

    def review(
        self,
        *,
        summary: str,
        unified_diff: str,
        tier1_report: VerificationReport | None,
        tier2_report: VerificationReport | None,
        iteration: int,
    ) -> tuple[ReviewVerdict, LlmCallTelemetry]:
        t0 = time.perf_counter()
        redacted_diff = redact_text(unified_diff)[:6000]
        prompt = (
            f"Role: {self.reviewer_name}. Return strict JSON with keys verdict "
            f"(approved|changes_requested|rejected), summary, findings (list of strings).\n"
            f"Request: {redact_text(summary)}\n"
            f"Tier1: {tier1_report.status if tier1_report else 'none'}\n"
            f"Diff:\n{redacted_diff}"
        )
        response = self.llm_client.generate_text(
            role=self.reviewer_name,
            prompt=prompt,
        )
        latency_ms = (time.perf_counter() - t0) * 1000.0
        raw_text = str(getattr(response, "text", response))
        cost_usd = float(getattr(response, "cost_usd", self.estimated_cost_usd))
        prompt_tokens = int(getattr(response, "prompt_tokens", len(prompt) // 4))
        completion_tokens = int(getattr(response, "completion_tokens", len(raw_text) // 4))
        model_used = str(getattr(response, "model_name", self.model_name))

        try:
            parsed = json.loads(raw_text)
            verdict = str(parsed.get("verdict", "changes_requested"))
            if verdict not in {"approved", "changes_requested", "rejected"}:
                verdict = "changes_requested"
            rev_summary = redact_text(str(parsed.get("summary", "LLM review completed")))
            findings = tuple(redact_text(str(x)) for x in parsed.get("findings", ()))
        except Exception:
            verdict = "changes_requested"
            rev_summary = "Reviewer returned non-JSON output; escalating fail-closed"
            findings = ("malformed_llm_reviewer_output",)

        return (
            ReviewVerdict(
                reviewer_name=self.reviewer_name,
                verdict=verdict,
                summary=rev_summary,
                findings=findings,
                cost_usd=cost_usd,
                latency_ms=latency_ms,
            ),
            LlmCallTelemetry(
                role=self.reviewer_name,
                model_name=model_used,
                iteration=iteration,
                prompt_tokens=prompt_tokens,
                completion_tokens=completion_tokens,
                cost_usd=cost_usd,
                latency_ms=latency_ms,
            ),
        )
