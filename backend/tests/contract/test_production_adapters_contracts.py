from __future__ import annotations

import json
from pathlib import Path
import unittest

REPO_ROOT = Path(__file__).resolve().parents[3]
CONTRACTS_DIR = REPO_ROOT / "contracts"
SPEC_CONTRACTS_DIR = REPO_ROOT / "specs" / "006-production-adapters-and-oidc" / "contracts"

EXPECTED_006_CONTRACTS = (
    "ingestion-job.schema.json",
    "erasure-receipt.schema.json",
    "production-adapters-api.openapi.json",
)


class TestProductionAdaptersContracts(unittest.TestCase):
    def test_canonical_006_contracts_exist_and_match_spec_contracts(self) -> None:
        for name in EXPECTED_006_CONTRACTS:
            canonical = CONTRACTS_DIR / name
            spec_copy = SPEC_CONTRACTS_DIR / name
            self.assertTrue(canonical.exists(), msg=f"Missing canonical contract: {canonical}")
            self.assertTrue(spec_copy.exists(), msg=f"Missing spec contract: {spec_copy}")
            self.assertEqual(
                json.loads(canonical.read_text(encoding="utf-8")),
                json.loads(spec_copy.read_text(encoding="utf-8")),
                msg=f"Contract drift between {canonical} and {spec_copy}",
            )

    def test_ingestion_job_and_erasure_receipt_schemas(self) -> None:
        job = json.loads((CONTRACTS_DIR / "ingestion-job.schema.json").read_text(encoding="utf-8"))
        self.assertEqual(job["$schema"], "https://json-schema.org/draft/2020-12/schema")
        self.assertFalse(job["additionalProperties"])
        self.assertEqual(job["properties"]["job_id"]["pattern"], "^job_[a-f0-9]{16}$")
        self.assertEqual(job["properties"]["source_sha256"]["pattern"], "^[a-f0-9]{64}$")
        self.assertEqual(
            set(job["properties"]["source_format"]["enum"]),
            {"markdown", "text", "latex", "pdf"},
        )
        self.assertEqual(
            set(job["properties"]["status"]["enum"]),
            {"queued", "processing", "published", "failed_unreadable", "quarantined_suspicious", "cancelled"},
        )

        rec = json.loads((CONTRACTS_DIR / "erasure-receipt.schema.json").read_text(encoding="utf-8"))
        self.assertEqual(rec["$schema"], "https://json-schema.org/draft/2020-12/schema")
        self.assertFalse(rec["additionalProperties"])
        self.assertEqual(rec["properties"]["receipt_id"]["pattern"], "^(prg|ers)_[a-f0-9]{16}$")
        self.assertEqual(
            set(rec["properties"]["operation_type"]["enum"]),
            {"retention_cycle", "tenant_offboarding", "user_erasure"},
        )
        self.assertFalse(rec["properties"]["deleted_counts"]["additionalProperties"])

        kd = json.loads((CONTRACTS_DIR / "knowledge-document.schema.json").read_text(encoding="utf-8"))
        self.assertEqual(set(kd["properties"]["source_format"]["enum"]), {"markdown", "text", "latex", "pdf"})
        self.assertIn("object_key", kd["properties"])

    def test_production_adapters_openapi_refs_and_post_bodies(self) -> None:
        oa = json.loads((CONTRACTS_DIR / "production-adapters-api.openapi.json").read_text(encoding="utf-8"))
        self.assertEqual(oa["openapi"], "3.1.0")
        expected_paths = {
            "/v1/knowledge/jobs/ingest",
            "/v1/knowledge/jobs/{job_id}",
            "/v1/knowledge/jobs/dead-letter",
            "/v1/knowledge/documents/{document_id}/versions/{version}/reindex",
            "/v1/support/retention/run",
            "/v1/support/erasure/execute",
            "/v1/runtime/secrets/invalidate",
        }
        self.assertEqual(set(oa["paths"].keys()), expected_paths)
        schemas = oa["components"]["schemas"]
        for name, schema in schemas.items():
            self.assertFalse(schema.get("additionalProperties", True), msg=f"{name} must set additionalProperties: false")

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
                    self.assertIn("requestBody", op, msg=f"POST {path} missing requestBody")


if __name__ == "__main__":
    unittest.main()
