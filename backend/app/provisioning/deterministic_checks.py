from __future__ import annotations

import ast
import re
import time
from typing import Any

from backend.app.agents.ports import ArtifactReviewerPort, SandboxRunnerPort
from backend.app.audit.events import redact_text
from backend.app.orchestration.models import (
    ArtifactRevision,
    ReviewFinding,
    ReviewReport,
    stable_prefixed_id,
)
from backend.app.orchestration.sandbox import SubprocessSandboxRunner
from backend.app.provisioning.models import ToolProposal
from backend.app.provisioning.validation import validate_tool_proposal

BANNED_MODULES = {
    "subprocess",
    "socket",
    "urllib",
    "http",
    "requests",
    "httpx",
    "shutil",
    "ctypes",
    "pty",
    "paramiko",
}
BANNED_BUILTINS = {"eval", "exec", "compile", "__import__", "open"}
BANNED_ATTR_CALLS = {
    ("os", "system"),
    ("os", "popen"),
    ("os", "execv"),
    ("os", "execve"),
    ("os", "remove"),
    ("os", "unlink"),
    ("pathlib", "Path"),
}

_SQL_KEYWORD_RE = re.compile(r"(?i)\b(SELECT|INSERT|UPDATE|DELETE|DROP|ALTER)\b.+\b(FROM|INTO|SET|TABLE|WHERE)\b")
_SECRET_LITERAL_PATTERNS = (
    re.compile(r"\b(?:ghp|gho|ghs|ghu)_[A-Za-z0-9_]{12,}\b"),
    re.compile(r"\bgithub_pat_[A-Za-z0-9_]{12,}\b"),
    re.compile(r"\bsk-[A-Za-z0-9_-]{16,}\b"),
    re.compile(r"\bAKIA[0-9A-Z]{16}\b"),
    re.compile(r"\bAIza[0-9A-Za-z_-]{20,}\b"),
    re.compile(r"(?i)\bBearer\s+[A-Za-z0-9._\-]{8,}"),
)
_SECRET_VAR_RE = re.compile(r"(?i)(secret|token|password|passwd|api_?key|credential|private_key)")


class ContractValidationReviewer:
    reviewer_role = "contract_validation"
    reviewer_kind = "deterministic"

    def review(
        self,
        *,
        run_id: str,
        revision: ArtifactRevision,
        proposal: ToolProposal,
        graph: dict[str, Any],
    ) -> ReviewReport:
        started = time.monotonic()
        findings: list[ReviewFinding] = []

        for idx, err in enumerate(validate_tool_proposal(proposal, graph), start=1):
            findings.append(
                ReviewFinding(
                    finding_id=stable_prefixed_id("find", [run_id, revision.revision_number, "contract", idx, err]),
                    category="contract",
                    severity="blocking",
                    target="manifest",
                    rationale=err,
                    remediation="Align proposal and artifact manifest with required contract fields and graph references.",
                    rule_id="DET-CONTRACT-001",
                )
            )

        if revision.manifest.get("name") != proposal.name:
            findings.append(
                ReviewFinding(
                    finding_id=stable_prefixed_id("find", [run_id, revision.revision_number, "manifest_name"]),
                    category="contract",
                    severity="blocking",
                    target="manifest.name",
                    rationale="Artifact manifest name does not match proposal name.",
                    remediation=f"Set manifest.name to '{proposal.name}'.",
                    rule_id="DET-CONTRACT-002",
                )
            )

        if revision.manifest.get("risk_level") != "read_only":
            findings.append(
                ReviewFinding(
                    finding_id=stable_prefixed_id("find", [run_id, revision.revision_number, "manifest_risk"]),
                    category="contract",
                    severity="blocking",
                    target="manifest.risk_level",
                    rationale="Only read_only tools are permitted in this release.",
                    remediation="Restrict tool contract and manifest risk_level to 'read_only'.",
                    rule_id="DET-CONTRACT-003",
                )
            )

        if revision.graph_id != graph.get("graph_id") or revision.source_commit != proposal.provenance.get("source_commit"):
            findings.append(
                ReviewFinding(
                    finding_id=stable_prefixed_id("find", [run_id, revision.revision_number, "provenance"]),
                    category="contract",
                    severity="blocking",
                    target="provenance",
                    rationale="Artifact revision provenance does not match graph_id or proposal source_commit.",
                    remediation="Regenerate artifact linked to the exact graph_id and source_commit.",
                    rule_id="DET-CONTRACT-004",
                )
            )

        elapsed_ms = round((time.monotonic() - started) * 1000.0, 2)
        verdict = "approved" if not findings else "changes_requested"
        summary = (
            "Contract and provenance validation passed."
            if not findings
            else f"Contract validation failed with {len(findings)} blocking finding(s)."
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
            summary=summary,
            duration_ms=elapsed_ms,
        )


class StaticSafetyReviewer:
    reviewer_role = "static_safety"
    reviewer_kind = "deterministic"

    def review(
        self,
        *,
        run_id: str,
        revision: ArtifactRevision,
        proposal: ToolProposal,
        graph: dict[str, Any],
    ) -> ReviewReport:
        started = time.monotonic()
        findings: list[ReviewFinding] = []

        for file_path, content in sorted(revision.source_files.items()):
            findings.extend(self._inspect_file(run_id, revision.revision_number, file_path, content))
        for file_path, content in sorted(revision.test_files.items()):
            findings.extend(self._inspect_file(run_id, revision.revision_number, file_path, content))

        elapsed_ms = round((time.monotonic() - started) * 1000.0, 2)
        verdict = "approved" if not findings else "rejected"
        summary = (
            "Static AST safety and secret hygiene checks passed."
            if not findings
            else f"Static safety check blocked artifact with {len(findings)} violation(s)."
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

    def _inspect_file(self, run_id: str, rev_num: int, file_path: str, content: str) -> list[ReviewFinding]:
        findings: list[ReviewFinding] = []

        # Secret pattern scan
        for idx, pattern in enumerate(_SECRET_LITERAL_PATTERNS, start=1):
            if pattern.search(content):
                findings.append(
                    ReviewFinding(
                        finding_id=stable_prefixed_id("find", [run_id, rev_num, file_path, "secret_pat", idx]),
                        category="deterministic_safety",
                        severity="blocking",
                        target=file_path,
                        rationale="Hardcoded credential or token pattern detected in generated file.",
                        remediation="Remove hardcoded secrets; rely on runtime-managed credentials via approved connectors.",
                        rule_id="DET-SAFE-SECRET",
                    )
                )

        if not file_path.endswith(".py"):
            return findings

        try:
            tree = ast.parse(content, filename=file_path)
        except SyntaxError as exc:
            findings.append(
                ReviewFinding(
                    finding_id=stable_prefixed_id("find", [run_id, rev_num, file_path, "syntax"]),
                    category="deterministic_safety",
                    severity="blocking",
                    target=f"{file_path}:{exc.lineno or 1}",
                    rationale=f"Python syntax error: {exc.msg}",
                    remediation="Fix syntax error so static safety analysis and tests can execute.",
                    rule_id="DET-SAFE-SYNTAX",
                )
            )
            return findings

        imported_aliases: dict[str, str] = {}
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    root_mod = alias.name.split(".", 1)[0]
                    imported_aliases[alias.asname or root_mod] = root_mod
                    if root_mod in BANNED_MODULES:
                        findings.append(
                            self._make_safety_finding(
                                run_id,
                                rev_num,
                                f"{file_path}:{node.lineno}",
                                f"Disallowed module import '{alias.name}' (shell/network/filesystem primitive).",
                                "Remove banned module and call only approved customer connector interfaces.",
                                "DET-SAFE-IMPORT",
                            )
                        )
            elif isinstance(node, ast.ImportFrom):
                root_mod = (node.module or "").split(".", 1)[0]
                if root_mod in BANNED_MODULES:
                    findings.append(
                        self._make_safety_finding(
                            run_id,
                            rev_num,
                            f"{file_path}:{node.lineno}",
                            f"Disallowed import from '{node.module}'.",
                            "Remove banned import and use approved customer connector interfaces.",
                            "DET-SAFE-IMPORT",
                        )
                    )
            elif isinstance(node, ast.Call):
                if isinstance(node.func, ast.Name) and node.func.id in BANNED_BUILTINS:
                    findings.append(
                        self._make_safety_finding(
                            run_id,
                            rev_num,
                            f"{file_path}:{node.lineno}",
                            f"Forbidden builtin call '{node.func.id}()'.",
                            "Remove dynamic code execution or unrestricted filesystem calls.",
                            "DET-SAFE-BUILTIN",
                        )
                    )
                elif isinstance(node.func, ast.Attribute) and isinstance(node.func.value, ast.Name):
                    mod = imported_aliases.get(node.func.value.id, node.func.value.id)
                    if (mod, node.func.attr) in BANNED_ATTR_CALLS:
                        findings.append(
                            self._make_safety_finding(
                                run_id,
                                rev_num,
                                f"{file_path}:{node.lineno}",
                                f"Forbidden call '{mod}.{node.func.attr}()'.",
                                "Remove OS/filesystem invocation and use approved read-only connectors.",
                                "DET-SAFE-OS",
                            )
                        )
            elif isinstance(node, ast.JoinedStr):
                literal_text = "".join(v.value for v in node.values if isinstance(v, ast.Constant) and isinstance(v.value, str))
                if _SQL_KEYWORD_RE.search(literal_text):
                    findings.append(
                        self._make_safety_finding(
                            run_id,
                            rev_num,
                            f"{file_path}:{node.lineno}",
                            "Raw SQL string interpolation (f-string) detected.",
                            "Eliminate raw SQL generation; use approved parameterized API or repository methods.",
                            "DET-SAFE-SQL",
                        )
                    )
            elif isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Mod, ast.Add)):
                left = node.left.value if isinstance(node.left, ast.Constant) and isinstance(node.left.value, str) else ""
                if left and _SQL_KEYWORD_RE.search(left):
                    findings.append(
                        self._make_safety_finding(
                            run_id,
                            rev_num,
                            f"{file_path}:{node.lineno}",
                            "Raw SQL string concatenation/formatting detected.",
                            "Eliminate raw SQL generation; use approved parameterized API or repository methods.",
                            "DET-SAFE-SQL",
                        )
                    )
            elif isinstance(node, ast.Assign):
                if isinstance(node.value, ast.Constant) and isinstance(node.value.value, str) and len(node.value.value) >= 8:
                    for target in node.targets:
                        if isinstance(target, ast.Name) and _SECRET_VAR_RE.search(target.id):
                            findings.append(
                                self._make_safety_finding(
                                    run_id,
                                    rev_num,
                                    f"{file_path}:{node.lineno}",
                                    f"Hardcoded secret-like assignment to '{target.id}'.",
                                    "Remove literal credentials from generated source code.",
                                    "DET-SAFE-SECRET",
                                )
                            )
        return findings

    @staticmethod
    def _make_safety_finding(
        run_id: str, rev_num: int, target: str, rationale: str, remediation: str, rule_id: str
    ) -> ReviewFinding:
        return ReviewFinding(
            finding_id=stable_prefixed_id("find", [run_id, rev_num, target, rule_id, rationale]),
            category="deterministic_safety",
            severity="blocking",
            target=target,
            rationale=rationale,
            remediation=remediation,
            rule_id=rule_id,
        )


class SandboxTestsReviewer:
    reviewer_role = "sandbox_tests"
    reviewer_kind = "deterministic"

    def __init__(
        self,
        *,
        sandbox: SandboxRunnerPort | None = None,
        timeout_seconds: float = 15.0,
    ) -> None:
        self.sandbox = sandbox or SubprocessSandboxRunner()
        self.timeout_seconds = timeout_seconds

    def review(
        self,
        *,
        run_id: str,
        revision: ArtifactRevision,
        proposal: ToolProposal,
        graph: dict[str, Any],
    ) -> ReviewReport:
        result = self.sandbox.run_tests(
            source_files=revision.source_files,
            test_files=revision.test_files,
            timeout_seconds=self.timeout_seconds,
        )
        if result.passed:
            return ReviewReport(
                report_id=stable_prefixed_id("rep", [run_id, revision.revision_number, self.reviewer_role]),
                run_id=run_id,
                artifact_id=revision.artifact_id,
                revision_number=revision.revision_number,
                package_digest=revision.package_digest,
                reviewer_role=self.reviewer_role,
                reviewer_kind=self.reviewer_kind,
                verdict="approved",
                findings=(),
                summary="Isolated sandbox unit tests passed.",
                duration_ms=result.duration_ms,
            )

        rule_id = "DET-TEST-TIMEOUT" if result.timed_out else "DET-TEST-FAIL"
        detail = redact_text((result.stderr or result.stdout or "sandbox test execution failed").strip())
        finding = ReviewFinding(
            finding_id=stable_prefixed_id("find", [run_id, revision.revision_number, rule_id]),
            category="testing",
            severity="blocking",
            target="test_files",
            rationale=f"Isolated sandbox test execution failed (exit={result.returncode}): {detail[:400]}",
            remediation="Fix failing implementation or unit tests so all tests pass within the sandbox timeout.",
            rule_id=rule_id,
        )
        return ReviewReport(
            report_id=stable_prefixed_id("rep", [run_id, revision.revision_number, self.reviewer_role]),
            run_id=run_id,
            artifact_id=revision.artifact_id,
            revision_number=revision.revision_number,
            package_digest=revision.package_digest,
            reviewer_role=self.reviewer_role,
            reviewer_kind=self.reviewer_kind,
            verdict="changes_requested",
            findings=(finding,),
            summary=f"Sandbox tests failed (exit={result.returncode}).",
            duration_ms=result.duration_ms,
        )


def build_deterministic_reviewers(
    *,
    sandbox: SandboxRunnerPort | None = None,
    sandbox_timeout_seconds: float = 15.0,
) -> list[ArtifactReviewerPort]:
    return [
        ContractValidationReviewer(),
        StaticSafetyReviewer(),
        SandboxTestsReviewer(sandbox=sandbox, timeout_seconds=sandbox_timeout_seconds),
    ]
