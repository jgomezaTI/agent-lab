from __future__ import annotations

from typing import Any, Callable

from backend.app.orchestration.models import ArtifactRevision
from backend.app.provisioning.models import ToolProposal
from backend.app.provisioning.provenance import artifact_id as compute_artifact_id

ModelGeneratorFn = Callable[
    [ToolProposal, dict[str, Any], int, str],
    tuple[dict[str, str], dict[str, str]] | tuple[dict[str, str], dict[str, str], dict[str, Any]],
]

_FORBIDDEN_OVERRIDE_PERM_TOKENS = ("*", "admin", ":write", ":delete", "root", "superuser")
_ALLOWED_MANIFEST_OVERRIDE_KEYS = {"input_schema", "output_schema", "permissions"}


class IncompleteProposalError(ValueError):
    """Raised when the Tool Generator refuses to build from an incomplete proposal."""


class ToolGeneratorAgent:
    """Reference Tool Generator agent conforming to `ToolGeneratorPort`.

    Produces versioned, read-only tool implementations, automated contract/error tests,
    manifest metadata, and provenance. Supports a pluggable LLM generator hook as well as
    revision-based remediation from a synthesized `remediation_brief`.
    """

    def __init__(
        self,
        *,
        agent_id: str = "tool_generator_agent_v1",
        model_generator: ModelGeneratorFn | None = None,
        initial_source_override: str | None = None,
        initial_test_override: str | None = None,
        persist_defect: bool = False,
    ) -> None:
        self.agent_id = agent_id
        self._model_generator = model_generator
        self._initial_source_override = initial_source_override
        self._initial_test_override = initial_test_override
        self._persist_defect = persist_defect

    def generate(
        self,
        *,
        proposal: ToolProposal,
        graph: dict[str, Any],
        source_commit: str,
        revision_number: int,
        previous_revision: ArtifactRevision | None = None,
        remediation_brief: str = "",
        blocking_finding_ids: tuple[str, ...] = (),
    ) -> ArtifactRevision:
        self._validate_proposal_readiness(proposal, graph, source_commit)

        manifest_overrides: dict[str, Any] = {}
        if self._model_generator is not None:
            gen_out = self._model_generator(proposal, graph, revision_number, remediation_brief)
            if len(gen_out) == 3:
                source_files, test_files, manifest_overrides = gen_out  # type: ignore[misc]
            else:
                source_files, test_files = gen_out  # type: ignore[misc]
        elif (revision_number == 1 or self._persist_defect) and (
            self._initial_source_override is not None or self._initial_test_override is not None
        ):
            source_files = {
                "tool_impl.py": (
                    self._initial_source_override
                    if self._initial_source_override is not None
                    else self._render_clean_tool(proposal)
                )
            }
            test_files = {
                "test_tool_impl.py": (
                    self._initial_test_override
                    if self._initial_test_override is not None
                    else self._render_clean_tests(proposal)
                )
            }
        else:
            source_files = {"tool_impl.py": self._render_clean_tool(proposal)}
            test_files = {"test_tool_impl.py": self._render_clean_tests(proposal)}

        art_id = (
            previous_revision.artifact_id
            if previous_revision is not None
            else compute_artifact_id(proposal.proposal_id, source_commit, str(graph["graph_id"]))
        )
        manifest = {
            "name": proposal.name,
            "permissions": list(proposal.permissions),
            "data_sources": list(proposal.data_sources),
            "risk_level": proposal.risk_level,
            "input_schema": dict(proposal.input_schema),
            "output_schema": dict(proposal.output_schema),
            "dependencies": [],
        }
        if manifest_overrides:
            self._apply_manifest_overrides(manifest, manifest_overrides)
        return ArtifactRevision.create(
            artifact_id=art_id,
            artifact_version="0.1.0",
            revision_number=revision_number,
            proposal_id=proposal.proposal_id,
            graph_id=str(graph["graph_id"]),
            source_commit=source_commit,
            source_files=source_files,
            test_files=test_files,
            manifest=manifest,
            created_by=self.agent_id,
            addressed_finding_ids=tuple(blocking_finding_ids),
        )

    @staticmethod
    def _apply_manifest_overrides(manifest: dict[str, Any], overrides: dict[str, Any]) -> None:
        if "risk_level" in overrides and overrides["risk_level"] != manifest["risk_level"]:
            raise ValueError(
                f"manifest_overrides cannot escalate risk_level from {manifest['risk_level']!r} to {overrides['risk_level']!r}"
            )
        if "dependencies" in overrides and overrides["dependencies"]:
            raise ValueError("manifest_overrides cannot add third-party runtime dependencies")
        for key, value in overrides.items():
            if key not in _ALLOWED_MANIFEST_OVERRIDE_KEYS:
                continue
            if key in {"input_schema", "output_schema"}:
                if not isinstance(value, dict) or value.get("type") != "object" or not isinstance(value.get("properties"), dict):
                    raise ValueError(f"manifest_overrides.{key} must be a JSON object schema with properties")
                manifest[key] = dict(value)
            elif key == "permissions":
                if not isinstance(value, list) or not value or not all(isinstance(p, str) and p.strip() for p in value):
                    raise ValueError("manifest_overrides.permissions must be a non-empty list of strings")
                for perm in value:
                    low = perm.lower()
                    if any(tok in low for tok in _FORBIDDEN_OVERRIDE_PERM_TOKENS):
                        raise ValueError(f"manifest_overrides cannot grant excessive or write permission: {perm!r}")
                manifest["permissions"] = list(value)

    @staticmethod
    def _validate_proposal_readiness(proposal: ToolProposal, graph: dict[str, Any], source_commit: str) -> None:
        missing: list[str] = []
        if not proposal.permissions:
            missing.append("permissions")
        if not proposal.data_sources:
            missing.append("data_sources")
        if not proposal.graph_references:
            missing.append("graph_references")
        if not graph.get("graph_id"):
            missing.append("graph_id")
        if not source_commit or not proposal.provenance.get("source_commit"):
            missing.append("source_commit")
        if proposal.assumptions:
            missing.append("unresolved assumptions")
        node_ids = {node.get("id") for node in graph.get("nodes", [])}
        if proposal.graph_references and not set(proposal.graph_references).issubset(node_ids):
            missing.append("valid graph node references")
        if missing:
            raise IncompleteProposalError(
                f"Refusing to generate publishable tool '{proposal.name}'; missing: {', '.join(missing)}"
            )

    @staticmethod
    def _render_clean_tool(proposal: ToolProposal) -> str:
        perm = proposal.permissions[0]
        required_fields = list(proposal.input_schema.get("required", ["course_id"]))
        primary_arg = required_fields[0] if required_fields else "course_id"
        fn_name = proposal.name
        return f'''from __future__ import annotations

from typing import Any

MAX_ITEMS = 100
DEFAULT_TIMEOUT_SECONDS = 5.0
REQUIRED_PERMISSION = "{perm}"


def {fn_name}(
    context: dict[str, Any],
    payload: dict[str, Any],
    connector: Any,
    timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS,
) -> dict[str, Any]:
    """Read-only capability generated from proposal {proposal.proposal_id}."""
    customer_id = str(context.get("customer_id", "")).strip()
    product_id = str(context.get("product_id", "")).strip()
    permissions = set(context.get("permissions", ()))
    if not customer_id or not product_id:
        raise ValueError("authenticated customer_id and product_id are required")
    if REQUIRED_PERMISSION not in permissions:
        raise PermissionError(f"missing required permission: {{REQUIRED_PERMISSION}}")

    {primary_arg} = str(payload.get("{primary_arg}", "")).strip()
    if not {primary_arg}:
        raise ValueError("{primary_arg} is required")

    max_items = int(payload.get("max_items", MAX_ITEMS))
    if max_items < 1 or max_items > MAX_ITEMS:
        raise ValueError(f"max_items must be between 1 and {{MAX_ITEMS}}")
    if timeout_seconds <= 0 or timeout_seconds > 30.0:
        raise ValueError("timeout_seconds must be within (0, 30]")

    records = connector.fetch_{fn_name.removeprefix("get_")}(
        customer_id=customer_id,
        product_id=product_id,
        {primary_arg}={primary_arg},
        limit=max_items,
        timeout_seconds=timeout_seconds,
    )
    return {{
        "customer_id": customer_id,
        "{primary_arg}": {primary_arg},
        "grades": list(records)[:max_items],
    }}
'''

    @staticmethod
    def _render_clean_tests(proposal: ToolProposal) -> str:
        perm = proposal.permissions[0]
        required_fields = list(proposal.input_schema.get("required", ["course_id"]))
        primary_arg = required_fields[0] if required_fields else "course_id"
        fn_name = proposal.name
        method_suffix = fn_name.removeprefix("get_")
        return f'''import unittest

from tool_impl import {fn_name}


class _ApprovedConnector:
    def fetch_{method_suffix}(self, *, customer_id, product_id, {primary_arg}, limit, timeout_seconds):
        return [{{"customer_id": customer_id, "{primary_arg}": {primary_arg}, "score": 95}}][:limit]


class TestGeneratedTool(unittest.TestCase):
    def test_authorized_invocation_returns_scoped_result(self) -> None:
        ctx = {{"customer_id": "cust_alpha", "product_id": "portal_edu", "permissions": ["{perm}"]}}
        result = {fn_name}(ctx, {{"{primary_arg}": "MATH-101", "max_items": 10}}, _ApprovedConnector())
        self.assertEqual(result["customer_id"], "cust_alpha")
        self.assertEqual(result["{primary_arg}"], "MATH-101")
        self.assertEqual(len(result["grades"]), 1)

    def test_missing_permission_raises_permission_error(self) -> None:
        ctx = {{"customer_id": "cust_alpha", "product_id": "portal_edu", "permissions": []}}
        with self.assertRaises(PermissionError):
            {fn_name}(ctx, {{"{primary_arg}": "MATH-101"}}, _ApprovedConnector())

    def test_missing_customer_context_raises_value_error(self) -> None:
        ctx = {{"customer_id": "", "product_id": "portal_edu", "permissions": ["{perm}"]}}
        with self.assertRaises(ValueError):
            {fn_name}(ctx, {{"{primary_arg}": "MATH-101"}}, _ApprovedConnector())

    def test_invalid_bounds_raise_value_error(self) -> None:
        ctx = {{"customer_id": "cust_alpha", "product_id": "portal_edu", "permissions": ["{perm}"]}}
        with self.assertRaises(ValueError):
            {fn_name}(ctx, {{"{primary_arg}": "MATH-101", "max_items": 999}}, _ApprovedConnector())


if __name__ == "__main__":
    unittest.main()
'''
