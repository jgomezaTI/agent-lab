from __future__ import annotations

import json
from pathlib import Path
import unittest

REPO_ROOT = Path(__file__).resolve().parents[3]
CONTRACTS_DIR = REPO_ROOT / "contracts"
SPEC_CONTRACTS_DIR = REPO_ROOT / "specs" / "004-real-mcp-runtime" / "contracts"

EXPECTED_CONTRACTS = (
    "deployed-tool-package.schema.json",
    "operational-connector-binding.schema.json",
    "semantic-runtime-error.schema.json",
    "mcp-runtime-api.openapi.json",
)

EXPECTED_ERROR_CATEGORIES = {
    "authentication_failed",
    "permission_denied",
    "tool_unavailable",
    "validation_error",
    "payload_too_large",
    "timeout",
    "rate_limited",
    "quota_exceeded",
    "circuit_open",
    "egress_blocked",
    "connector_error",
    "integrity_violation",
    "cancelled",
    "internal_error",
}


class TestRuntimeContracts(unittest.TestCase):
    def test_canonical_contracts_exist_and_match_spec_contracts(self) -> None:
        for name in EXPECTED_CONTRACTS:
            canonical = CONTRACTS_DIR / name
            spec_copy = SPEC_CONTRACTS_DIR / name
            self.assertTrue(canonical.exists(), msg=f"Missing canonical contract: {canonical}")
            self.assertTrue(spec_copy.exists(), msg=f"Missing spec contract: {spec_copy}")
            self.assertEqual(
                json.loads(canonical.read_text(encoding="utf-8")),
                json.loads(spec_copy.read_text(encoding="utf-8")),
                msg=f"Contract drift detected between {canonical} and {spec_copy}",
            )

    def test_deployed_tool_package_schema_constraints(self) -> None:
        schema = json.loads((CONTRACTS_DIR / "deployed-tool-package.schema.json").read_text(encoding="utf-8"))
        self.assertEqual(schema["$schema"], "https://json-schema.org/draft/2020-12/schema")
        self.assertFalse(schema["additionalProperties"])
        for req in ("package_id", "artifact_id", "name", "version", "package_digest", "manifest", "approval_decision"):
            self.assertIn(req, schema["required"])
        self.assertIn("runtime_metadata", schema["properties"])
        self.assertEqual(schema["properties"]["approval_decision"]["properties"]["decision"]["const"], "approved")

    def test_operational_connector_binding_schema_constraints(self) -> None:
        schema = json.loads(
            (CONTRACTS_DIR / "operational-connector-binding.schema.json").read_text(encoding="utf-8")
        )
        self.assertFalse(schema["additionalProperties"])
        self.assertEqual(schema["properties"]["secret_ref"]["pattern"], "^secret://[A-Za-z0-9._/-]+$")
        method_enum = schema["properties"]["allowed_methods"]["additionalProperties"]["properties"]["http_method"][
            "enum"
        ]
        self.assertEqual(set(method_enum), {"GET", "HEAD"})

    def test_semantic_error_and_openapi_contracts_are_consistent(self) -> None:
        err_schema = json.loads((CONTRACTS_DIR / "semantic-runtime-error.schema.json").read_text(encoding="utf-8"))
        openapi = json.loads((CONTRACTS_DIR / "mcp-runtime-api.openapi.json").read_text(encoding="utf-8"))

        self.assertEqual(openapi["openapi"], "3.1.0")
        self.assertEqual(set(err_schema["properties"]["category"]["enum"]), EXPECTED_ERROR_CATEGORIES)
        oa_err_enum = set(
            openapi["components"]["schemas"]["SemanticRuntimeError"]["properties"]["category"]["enum"]
        )
        self.assertEqual(oa_err_enum, EXPECTED_ERROR_CATEGORIES)

        schemas = openapi["components"]["schemas"]

        def _check_refs(node: object) -> None:
            if isinstance(node, dict):
                if "$ref" in node:
                    ref = str(node["$ref"])
                    self.assertTrue(ref.startswith("#/components/schemas/"), msg=f"Unexpected ref: {ref}")
                    self.assertIn(ref.split("/")[-1], schemas, msg=f"Broken $ref: {ref}")
                for value in node.values():
                    _check_refs(value)
            elif isinstance(node, list):
                for item in node:
                    _check_refs(item)

        _check_refs(openapi)

        expected_paths = {
            "/mcp",
            "/v1/runtime/health",
            "/v1/runtime/tools",
            "/v1/runtime/tools/{name}/invoke",
            "/v1/runtime/capabilities/requests",
            "/v1/runtime/deployments/activate",
            "/v1/runtime/deployments/{name}/revoke",
            "/v1/runtime/deployments/{name}/rollback",
            "/v1/runtime/deployments/{name}/deprecate",
            "/v1/runtime/audit/{trace_id}",
        }
        self.assertEqual(set(openapi["paths"].keys()), expected_paths)
        for path, ops in openapi["paths"].items():
            for method, op in ops.items():
                if method == "post":
                    self.assertIn("requestBody", op, msg=f"POST {path} missing requestBody")


if __name__ == "__main__":
    unittest.main()
