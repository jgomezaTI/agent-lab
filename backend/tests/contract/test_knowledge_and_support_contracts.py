from __future__ import annotations

import json
from pathlib import Path
import unittest

REPO_ROOT = Path(__file__).resolve().parents[3]
CONTRACTS_DIR = REPO_ROOT / "contracts"
SPEC_CONTRACTS_DIR = REPO_ROOT / "specs" / "005-knowledge-mcp-and-support-agent" / "contracts"

EXPECTED_CONTRACTS = (
    "knowledge-document.schema.json",
    "operation-preview.schema.json",
    "support-response.schema.json",
    "knowledge-mcp-api.openapi.json",
    "support-agent-api.openapi.json",
)


class TestKnowledgeAndSupportContracts(unittest.TestCase):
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

    def test_knowledge_and_support_json_schemas(self) -> None:
        kd = json.loads((CONTRACTS_DIR / "knowledge-document.schema.json").read_text(encoding="utf-8"))
        self.assertFalse(kd["additionalProperties"])
        self.assertEqual(
            set(kd["properties"]["classification"]["enum"]),
            {"public", "internal", "confidential", "restricted"},
        )
        self.assertEqual(
            set(kd["properties"]["lifecycle_status"]["enum"]),
            {"draft", "ingested", "failed_unreadable", "quarantined_suspicious", "published", "retired"},
        )
        self.assertIn("created_at", kd["properties"])
        self.assertIn("updated_at", kd["properties"])

        prev = json.loads((CONTRACTS_DIR / "operation-preview.schema.json").read_text(encoding="utf-8"))
        self.assertFalse(prev["additionalProperties"])
        self.assertEqual(
            set(prev["properties"]["status"]["enum"]),
            {"pending_confirmation", "executed", "cancelled", "expired", "stale_conflict"},
        )

        resp = json.loads((CONTRACTS_DIR / "support-response.schema.json").read_text(encoding="utf-8"))
        self.assertFalse(resp["additionalProperties"])
        self.assertEqual(
            set(resp["properties"]["status"]["enum"]),
            {
                "grounded",
                "clarification_needed",
                "insufficient_evidence",
                "escalated",
                "degraded_source_unavailable",
                "denied",
            },
        )

    def test_openapi_specs_have_valid_refs_and_post_request_bodies(self) -> None:
        for oa_name, expected_paths in (
            (
                "knowledge-mcp-api.openapi.json",
                {
                    "/mcp",
                    "/v1/knowledge/health",
                    "/v1/knowledge/search",
                    "/v1/knowledge/sections/{section_id}",
                    "/v1/knowledge/products",
                    "/v1/knowledge/versions",
                    "/v1/knowledge/documents/ingest",
                    "/v1/knowledge/documents/{document_id}/versions/{version}/retire",
                    "/v1/knowledge/audit/{trace_id}",
                },
            ),
            (
                "support-agent-api.openapi.json",
                {
                    "/v1/support/health",
                    "/v1/support/messages",
                    "/v1/support/channels/slack/events",
                    "/v1/support/operations/preview",
                    "/v1/support/operations/confirm",
                    "/v1/support/operations/cancel",
                    "/v1/support/audit/{trace_id}",
                },
            ),
        ):
            oa = json.loads((CONTRACTS_DIR / oa_name).read_text(encoding="utf-8"))
            self.assertEqual(oa["openapi"], "3.1.0")
            self.assertEqual(set(oa["paths"].keys()), expected_paths)
            schemas = oa["components"]["schemas"]

            def _check_refs(node: object) -> None:
                if isinstance(node, dict):
                    if "$ref" in node:
                        ref = str(node["$ref"])
                        self.assertTrue(ref.startswith("#/components/schemas/"))
                        self.assertIn(ref.split("/")[-1], schemas)
                    for value in node.values():
                        _check_refs(value)
                elif isinstance(node, list):
                    for item in node:
                        _check_refs(item)

            _check_refs(oa)
            for path, ops in oa["paths"].items():
                for method, op in ops.items():
                    if method == "post":
                        self.assertIn("requestBody", op, msg=f"{oa_name} POST {path} missing requestBody")


if __name__ == "__main__":
    unittest.main()
