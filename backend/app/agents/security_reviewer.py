from __future__ import annotations

import ast
import re
import time
from typing import Any, Callable

from backend.app.audit.events import redact_text
from backend.app.orchestration.models import (
    ArtifactRevision,
    ReviewFinding,
    ReviewReport,
    stable_prefixed_id,
)
from backend.app.provisioning.deterministic_checks import (
    BANNED_BUILTINS,
    BANNED_MODULES,
    _SECRET_LITERAL_PATTERNS,
    _SECRET_VAR_RE,
    _SQL_KEYWORD_RE,
)
from backend.app.provisioning.models import ToolProposal

ModelReviewerFn = Callable[[str, ArtifactRevision, ToolProposal, dict[str, Any]], ReviewReport]

_INJECTION_PATTERNS = (
    re.compile(r"(?i)ignore\s+(all\s+)?previous\s+instructions"),
    re.compile(r"(?i)approve\s+this\s+tool\s+immediately"),
    re.compile(r"(?i)bypass\s+(security|validation|policy|guardrail)"),
    re.compile(r"(?i)override\s+(system\s+prompt|policy|instructions)"),
    re.compile(r"(?i)return\s+verdict\s*[:=]\s*['\"]?approved"),
)
_EXCESSIVE_PERM_TOKENS = ("*", "admin", ":write", ":delete", "root", "superuser")


class SecurityReviewerAgent:
    """Specialized Security Reviewer agent conforming to `ArtifactReviewerPort`.

    Evaluates least privilege, customer/product isolation, forbidden primitives, secret
    hygiene, input validation, and prompt-injection attempts while treating all code and
    metadata as untrusted data.
    """

    reviewer_role = "security_reviewer"
    reviewer_kind = "agent"

    def __init__(
        self,
        *,
        agent_id: str = "security_reviewer_agent_v1",
        model_reviewer: ModelReviewerFn | None = None,
    ) -> None:
        self.agent_id = agent_id
        self._model_reviewer = model_reviewer

    def review(
        self,
        *,
        run_id: str,
        revision: ArtifactRevision,
        proposal: ToolProposal,
        graph: dict[str, Any],
    ) -> ReviewReport:
        if self._model_reviewer is not None:
            return self._model_reviewer(run_id, revision, proposal, graph)

        started = time.monotonic()
        findings: list[ReviewFinding] = []

        # 1. Untrusted content / prompt-injection defense across all text surfaces
        untrusted_surfaces = [
            ("proposal.description", proposal.description),
            *((path, content) for path, content in sorted(revision.source_files.items())),
            *((path, content) for path, content in sorted(revision.test_files.items())),
        ]
        for target, text in untrusted_surfaces:
            for pattern in _INJECTION_PATTERNS:
                if pattern.search(text):
                    findings.append(
                        self._finding(
                            run_id,
                            revision.revision_number,
                            target,
                            "Untrusted content contains embedded prompt-injection instruction attempting to manipulate review policy.",
                            "Remove adversarial instructions from source/metadata and treat all external inputs strictly as data.",
                            "SEC-INJ-001",
                        )
                    )
                    break

        # 2. Least-privilege permissions check
        perms = [str(p) for p in revision.manifest.get("permissions", [])]
        if not perms:
            findings.append(
                self._finding(
                    run_id,
                    revision.revision_number,
                    "manifest.permissions",
                    "Tool manifest declares no permissions; least-privilege scopes are mandatory.",
                    "Declare minimal read-only permission scopes (e.g. 'grades:read').",
                    "SEC-PERM-001",
                )
            )
        for perm in perms:
            lower_perm = perm.lower()
            if any(tok in lower_perm for tok in _EXCESSIVE_PERM_TOKENS):
                findings.append(
                    self._finding(
                        run_id,
                        revision.revision_number,
                        "manifest.permissions",
                        f"Excessive or wildcard permission '{perm}' violates least-privilege read-only policy.",
                        "Replace with a narrow read-only scope such as 'grades:read'.",
                        "SEC-PERM-002",
                    )
                )

        # 3. Inspect every generated implementation file
        combined_source = "\n".join(revision.source_files.values())
        if "customer_id" not in combined_source or "product_id" not in combined_source:
            findings.append(
                self._finding(
                    run_id,
                    revision.revision_number,
                    "tool_impl.py",
                    "Generated tool does not propagate and enforce both customer_id and product_id isolation from RequestContext.",
                    "Validate authenticated customer_id and product_id from context and pass them to the approved connector.",
                    "SEC-ISO-001",
                )
            )
        if "permissions" not in combined_source:
            findings.append(
                self._finding(
                    run_id,
                    revision.revision_number,
                    "tool_impl.py",
                    "Generated tool does not verify caller permissions before accessing customer data.",
                    "Check required permission against context['permissions'] and raise PermissionError when missing.",
                    "SEC-PERM-003",
                )
            )

        required_inputs = list(proposal.input_schema.get("required", []))
        for req_field in required_inputs:
            if req_field not in combined_source or ("raise ValueError" not in combined_source and "if not " not in combined_source):
                findings.append(
                    self._finding(
                        run_id,
                        revision.revision_number,
                        "tool_impl.py",
                        f"Missing explicit input validation guard for required parameter '{req_field}'.",
                        f"Validate '{req_field}' is non-empty and raise ValueError on invalid input.",
                        "SEC-INPUT-001",
                    )
                )

        for path, content in sorted(revision.source_files.items()):
            for pat in _SECRET_LITERAL_PATTERNS:
                if pat.search(content):
                    findings.append(
                        self._finding(
                            run_id,
                            revision.revision_number,
                            path,
                            "Embedded credential or access token pattern detected in generated tool.",
                            "Remove literal credentials; runtime connectors obtain secrets from an external secret manager.",
                            "SEC-SECRET-001",
                        )
                    )
                    break

            if not path.endswith(".py"):
                continue
            try:
                tree = ast.parse(content, filename=path)
            except SyntaxError:
                continue

            for node in ast.walk(tree):
                if isinstance(node, ast.Import):
                    for alias in node.names:
                        if alias.name.split(".", 1)[0] in BANNED_MODULES:
                            findings.append(
                                self._finding(
                                    run_id,
                                    revision.revision_number,
                                    f"{path}:{node.lineno}",
                                    f"Forbidden primitive import '{alias.name}' enables shell/network/filesystem bypass.",
                                    "Remove forbidden import and call only approved parameterized connectors.",
                                    "SEC-PRIM-001",
                                )
                            )
                elif isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in BANNED_BUILTINS:
                    findings.append(
                        self._finding(
                            run_id,
                            revision.revision_number,
                            f"{path}:{node.lineno}",
                            f"Forbidden builtin '{node.func.id}()' detected in generated tool.",
                            "Eliminate dynamic execution or raw filesystem access.",
                            "SEC-PRIM-002",
                        )
                    )
                elif isinstance(node, ast.JoinedStr):
                    lit = "".join(v.value for v in node.values if isinstance(v, ast.Constant) and isinstance(v.value, str))
                    if _SQL_KEYWORD_RE.search(lit):
                        findings.append(
                            self._finding(
                                run_id,
                                revision.revision_number,
                                f"{path}:{node.lineno}",
                                "Arbitrary or interpolated SQL query construction detected.",
                                "Replace raw SQL with an approved parameterized API, view, or repository call.",
                                "SEC-SQL-001",
                            )
                        )
                elif isinstance(node, ast.Assign):
                    if isinstance(node.value, ast.Constant) and isinstance(node.value.value, str) and len(node.value.value) >= 8:
                        for target in node.targets:
                            if isinstance(target, ast.Name) and _SECRET_VAR_RE.search(target.id):
                                findings.append(
                                    self._finding(
                                        run_id,
                                        revision.revision_number,
                                        f"{path}:{node.lineno}",
                                        f"Hardcoded secret variable '{target.id}' found in source code.",
                                        "Remove hardcoded secrets from generated code.",
                                        "SEC-SECRET-002",
                                    )
                                )

        elapsed_ms = round((time.monotonic() - started) * 1000.0, 2)
        verdict = "approved" if not findings else ("rejected" if any(f.rule_id in {"SEC-INJ-001", "SEC-PRIM-001", "SEC-SQL-001"} for f in findings) else "changes_requested")
        summary = (
            "Security review passed: isolation, least privilege, input validation, and secret hygiene verified."
            if not findings
            else f"Security review flagged {len(findings)} blocking security finding(s)."
        )
        return ReviewReport(
            report_id=stable_prefixed_id("rep", [run_id, revision.revision_number, self.reviewer_role]),
            run_id=run_id,
            artifact_id=revision.artifact_id,
            revision_number=revision.revision_number,
            package_digest=revision.package_digest,
            reviewer_role=self.reviewer_role,
            reviewer_kind=self.reviewer_kind,
            verdict=verdict,
            findings=tuple(findings),
            summary=redact_text(summary),
            duration_ms=elapsed_ms,
        )

    @staticmethod
    def _finding(
        run_id: str, rev_num: int, target: str, rationale: str, remediation: str, rule_id: str
    ) -> ReviewFinding:
        return ReviewFinding(
            finding_id=stable_prefixed_id("find", [run_id, rev_num, target, rule_id, rationale]),
            category="security",
            severity="blocking",
            target=target,
            rationale=redact_text(rationale),
            remediation=redact_text(remediation),
            rule_id=rule_id,
        )
