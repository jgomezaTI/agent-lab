import ast
from pathlib import Path
import unittest

from backend.app.audit.events import InMemoryAuditSink
from backend.app.capabilities.registry import InMemoryCapabilityRegistry
from backend.app.capabilities.service import CapabilityService
from backend.app.policies.context import RequestContext
from backend.app.services.guarded_operations import (
    InMemoryCapabilityRequestQueue,
    discover_or_queue_capability,
)

REPO_ROOT = Path(__file__).resolve().parents[3]


class TestRuntimeBoundary(unittest.TestCase):
    def test_runtime_packages_never_import_control_plane_or_repo_mapper(self) -> None:
        forbidden_prefixes = (
            "backend.app.orchestration",
            "backend.app.agents",
            "backend.app.llm",
            "backend.app.provisioning",
            "backend.app.storage",
            "backend.app.api",
            "backend.app.evals",
            "backend.app.support",
            "backend.app.ops_console",
            "backend.app.repo_registry",
            "backend.app.code_change",
            "backend.app.pr_governance",
            "backend.app.web_api",
            "orchestration",
            "agents",
            "llm",
            "provisioning",
            "storage",
            "api",
            "evals",
            "support",
            "ops_console",
            "repo_registry",
            "code_change",
            "pr_governance",
            "web_api",
            "repository_mapper",
        )
        runtime_dirs = [
            REPO_ROOT / "backend" / "app" / "mcp",
            REPO_ROOT / "backend" / "app" / "capabilities",
            REPO_ROOT / "backend" / "app" / "connectors",
            REPO_ROOT / "backend" / "app" / "knowledge",
            REPO_ROOT / "backend" / "app" / "gateway",
            REPO_ROOT / "backend" / "app" / "observability",
            REPO_ROOT / "backend" / "app" / "pilot_bridge",
            REPO_ROOT / "backend" / "app" / "vault",
        ]
        for directory in runtime_dirs:
            self.assertTrue(directory.exists(), msg=f"Expected runtime directory {directory}")
            for py_file in sorted(directory.rglob("*.py")):
                tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
                for node in ast.walk(tree):
                    if isinstance(node, ast.Import):
                        for alias in node.names:
                            self.assertFalse(
                                alias.name.startswith(forbidden_prefixes),
                                msg=f"Forbidden control-plane import {alias.name} in {py_file}",
                            )
                    elif isinstance(node, ast.ImportFrom):
                        module = node.module or ""
                        self.assertFalse(
                            module.startswith(forbidden_prefixes),
                            msg=f"Forbidden control-plane import from {module} in {py_file}",
                        )

    def test_missing_runtime_capability_queues_request_without_inline_generation(self) -> None:
        registry = InMemoryCapabilityRegistry()
        discovery = CapabilityService(registry)
        queue = InMemoryCapabilityRequestQueue()
        audit = InMemoryAuditSink()
        ctx = RequestContext(
            actor_id="end_user_1",
            customer_id="cust_alpha",
            product_id="portal_edu",
            environment="sandbox",
            permissions=frozenset({"grades:read"}),
            trace_id="trace_missing_cap",
        )
        result = discover_or_queue_capability(
            discovery=discovery,
            context=ctx,
            capability_name="get_attendance_report",
            request_queue=queue,
            audit=audit,
        )
        self.assertEqual(result["status"], "pending_provisioning")
        self.assertEqual(len(queue.requests), 1)
        self.assertEqual(queue.requests[0].requested_capability, "get_attendance_report")
        self.assertEqual(len(audit.by_trace("trace_missing_cap")), 1)
        self.assertEqual(registry.discover(ctx), [])


if __name__ == "__main__":
    unittest.main()
