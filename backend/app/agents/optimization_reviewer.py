from __future__ import annotations

import ast
import time
from typing import Any, Callable

from backend.app.audit.events import redact_text
from backend.app.orchestration.models import (
    ArtifactRevision,
    ReviewFinding,
    ReviewReport,
    stable_prefixed_id,
)
from backend.app.provisioning.models import ToolProposal

ModelReviewerFn = Callable[[str, ArtifactRevision, ToolProposal, dict[str, Any]], ReviewReport]


class OptimizationReviewerAgent:
    """Specialized Optimization & Code Quality Reviewer agent (`ArtifactReviewerPort`).

    Evaluates execution bounds (timeout/limit), unbounded or redundant loops, error
    handling discipline, test coverage of error/edge cases, and non-blocking maintainability
    suggestions.
    """

    reviewer_role = "optimization_reviewer"
    reviewer_kind = "agent"

    def __init__(
        self,
        *,
        agent_id: str = "optimization_reviewer_agent_v1",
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

        combined_source = "\n".join(revision.source_files.values())
        has_timeout_bound = "timeout" in combined_source.lower()
        has_limit_bound = any(tok in combined_source.lower() for tok in ("max_items", "limit", "page_size"))

        if not has_timeout_bound:
            findings.append(
                self._finding(
                    run_id,
                    revision.revision_number,
                    category="optimization",
                    severity="blocking",
                    target="tool_impl.py",
                    rationale="Missing explicit execution timeout parameter/bound for connector calls.",
                    remediation="Accept and enforce a bounded timeout_seconds parameter (e.g. default 5.0s, max 30.0s).",
                    rule_id="OPT-BOUNDS-TIMEOUT",
                )
            )
        if not has_limit_bound:
            findings.append(
                self._finding(
                    run_id,
                    revision.revision_number,
                    category="optimization",
                    severity="blocking",
                    target="tool_impl.py",
                    rationale="Missing explicit response size/pagination limit bound.",
                    remediation="Enforce a bounded max_items/limit cap before returning results.",
                    rule_id="OPT-BOUNDS-LIMIT",
                )
            )

        for path, content in sorted(revision.source_files.items()):
            if not path.endswith(".py"):
                continue
            try:
                tree = ast.parse(content, filename=path)
            except SyntaxError:
                continue

            for node in ast.walk(tree):
                # Unbounded while True loop
                if (
                    isinstance(node, ast.While)
                    and isinstance(node.test, ast.Constant)
                    and node.test.value is True
                ):
                    findings.append(
                        self._finding(
                            run_id,
                            revision.revision_number,
                            category="optimization",
                            severity="blocking",
                            target=f"{path}:{node.lineno}",
                            rationale="Unbounded 'while True' loop risks infinite execution and runaway connector load.",
                            remediation="Replace with a bounded iteration cap or single parameterized paged call.",
                            rule_id="OPT-LOOP-001",
                        )
                    )
                # Bare except or silent exception swallowing
                if isinstance(node, ast.ExceptHandler):
                    if node.type is None:
                        findings.append(
                            self._finding(
                                run_id,
                                revision.revision_number,
                                category="quality",
                                severity="blocking",
                                target=f"{path}:{node.lineno}",
                                rationale="Bare 'except:' handler silently catches and hides system/runtime errors.",
                                remediation="Catch explicit exception types and propagate or surface structured errors.",
                                rule_id="QUAL-ERR-001",
                            )
                        )
                    elif len(node.body) == 1 and isinstance(node.body[0], ast.Pass):
                        findings.append(
                            self._finding(
                                run_id,
                                revision.revision_number,
                                category="quality",
                                severity="blocking",
                                target=f"{path}:{node.lineno}",
                                rationale="Exception handler swallows failures with 'pass'.",
                                remediation="Handle the failure explicitly or re-raise with clear diagnostic context.",
                                rule_id="QUAL-ERR-002",
                            )
                        )
                # Nested loop with connector call inside inner loop (N+1)
                if isinstance(node, ast.For):
                    for child in ast.iter_child_nodes(node):
                        if isinstance(child, ast.For):
                            for inner in ast.walk(child):
                                if isinstance(inner, ast.Call) and isinstance(inner.func, ast.Attribute):
                                    if isinstance(inner.func.value, ast.Name) and inner.func.value.id == "connector":
                                        findings.append(
                                            self._finding(
                                                run_id,
                                                revision.revision_number,
                                                category="optimization",
                                                severity="blocking",
                                                target=f"{path}:{inner.lineno}",
                                                rationale="Redundant connector call inside nested loops (N+1 query risk).",
                                                remediation="Batch or hoist connector lookup outside the nested loop.",
                                                rule_id="OPT-NPLUS1-001",
                                            )
                                        )
                                        break
                # Advisory quality checks: missing docstring or return annotation on public function
                if isinstance(node, ast.FunctionDef) and not node.name.startswith("_"):
                    if ast.get_docstring(node) is None:
                        findings.append(
                            self._finding(
                                run_id,
                                revision.revision_number,
                                category="quality",
                                severity="advisory",
                                target=f"{path}:{node.lineno}",
                                rationale=f"Public handler '{node.name}' is missing a docstring.",
                                remediation="Add a concise docstring describing inputs, bounds, and error contract.",
                                rule_id="QUAL-DOC-001",
                            )
                        )
                    if node.returns is None:
                        findings.append(
                            self._finding(
                                run_id,
                                revision.revision_number,
                                category="quality",
                                severity="advisory",
                                target=f"{path}:{node.lineno}",
                                rationale=f"Public handler '{node.name}' is missing an explicit return type annotation.",
                                remediation="Annotate return type (e.g. '-> dict[str, Any]') for static clarity.",
                                rule_id="QUAL-TYPE-001",
                            )
                        )

        # Test coverage of contract error/permission cases
        combined_tests = "\n".join(revision.test_files.values())
        if "assertRaises" not in combined_tests and "pytest.raises" not in combined_tests:
            findings.append(
                self._finding(
                    run_id,
                    revision.revision_number,
                    category="testing",
                    severity="blocking",
                    target="test_tool_impl.py",
                    rationale="Generated tests lack negative/error-path assertions (e.g. missing permission or invalid input).",
                    remediation="Add unit tests using assertRaises for PermissionError and ValueError edge cases.",
                    rule_id="TEST-COV-001",
                )
            )

        elapsed_ms = round((time.monotonic() - started) * 1000.0, 2)
        blocking = [f for f in findings if f.severity == "blocking"]
        advisory = [f for f in findings if f.severity == "advisory"]
        verdict = "approved" if not blocking else "changes_requested"
        summary = (
            f"Optimization & quality review passed with {len(advisory)} advisory suggestion(s)."
            if not blocking
            else f"Optimization & quality review flagged {len(blocking)} blocking and {len(advisory)} advisory finding(s)."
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
        run_id: str,
        rev_num: int,
        *,
        category: str,
        severity: str,
        target: str,
        rationale: str,
        remediation: str,
        rule_id: str,
    ) -> ReviewFinding:
        return ReviewFinding(
            finding_id=stable_prefixed_id("find", [run_id, rev_num, target, rule_id, rationale]),
            category=category,
            severity=severity,
            target=target,
            rationale=redact_text(rationale),
            remediation=redact_text(remediation),
            rule_id=rule_id,
        )
