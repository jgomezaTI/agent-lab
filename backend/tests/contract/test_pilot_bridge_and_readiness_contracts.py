from __future__ import annotations

import json
from pathlib import Path
import re
import unittest

REPO_ROOT = Path(__file__).resolve().parents[3]
SPEC_CONTRACTS = REPO_ROOT / "specs" / "008-pilot-product-bridge-and-load-evals" / "contracts"
CANONICAL_CONTRACTS = REPO_ROOT / "contracts"

CONTRACT_FILES = (
    "pilot-bridge-contract.openapi.json",
    "production-readiness-package.schema.json",
    "product-onboarding-manifest.schema.json",
    "multi-model-benchmark-report.schema.json",
)


class TestPilotBridgeAndReadinessContracts(unittest.TestCase):
    def test_canonical_008_contracts_exist_and_match_spec_contracts(self) -> None:
        for name in CONTRACT_FILES:
            spec_file = SPEC_CONTRACTS / name
            canon_file = CANONICAL_CONTRACTS / name
            self.assertTrue(spec_file.exists(), msg=f"Missing spec contract: {spec_file}")
            self.assertTrue(canon_file.exists(), msg=f"Missing canonical contract: {canon_file}")
            self.assertEqual(
                spec_file.read_text(encoding="utf-8"),
                canon_file.read_text(encoding="utf-8"),
                msg=f"Contract drift between {spec_file} and {canon_file}",
            )

    def test_readiness_onboarding_and_benchmark_schemas(self) -> None:
        ready = json.loads((CANONICAL_CONTRACTS / "production-readiness-package.schema.json").read_text(encoding="utf-8"))
        self.assertEqual(ready["$schema"], "https://json-schema.org/draft/2020-12/schema")
        self.assertFalse(ready["additionalProperties"])
        self.assertEqual(ready["properties"]["product_id"]["pattern"], "^[a-z0-9][a-z0-9_.-]{2,63}$")

        onb = json.loads((CANONICAL_CONTRACTS / "product-onboarding-manifest.schema.json").read_text(encoding="utf-8"))
        self.assertEqual(onb["$schema"], "https://json-schema.org/draft/2020-12/schema")
        self.assertFalse(onb["additionalProperties"])
        self.assertEqual(set(onb["properties"]["isolation_tier"]["enum"]), {"shared_operational_mcp", "dedicated_product_mcp"})

        bmk = json.loads((CANONICAL_CONTRACTS / "multi-model-benchmark-report.schema.json").read_text(encoding="utf-8"))
        self.assertEqual(bmk["$schema"], "https://json-schema.org/draft/2020-12/schema")
        self.assertFalse(bmk["additionalProperties"])
        self.assertEqual(bmk["properties"]["benchmark_id"]["pattern"], "^bmk_[a-f0-9]{16}$")
        self.assertIn("LoadConcurrencyReport", bmk["$defs"])
        self.assertFalse(bmk["$defs"]["LoadConcurrencyReport"]["additionalProperties"])

    def test_pilot_bridge_openapi_refs_and_strict_schemas(self) -> None:
        oa = json.loads((CANONICAL_CONTRACTS / "pilot-bridge-contract.openapi.json").read_text(encoding="utf-8"))
        self.assertEqual(oa["openapi"], "3.1.0")
        schemas = oa["components"]["schemas"]
        required_paths = {
            "/v1/bridge/get_entity_state",
            "/v1/bridge/get_milestone_dates",
            "/v1/bridge/list_pending_items",
            "/v1/bridge/apply_confirmed_batch_update",
            "/health/live",
            "/health/ready",
            "/metrics",
        }
        self.assertTrue(required_paths.issubset(set(oa["paths"].keys())))
        for path, methods in oa["paths"].items():
            for verb, op in methods.items():
                if verb == "post":
                    self.assertIn("requestBody", op, msg=f"POST {path} missing requestBody")
                for ref in re.findall(r"#/components/schemas/([A-Za-z0-9_]+)", json.dumps(op)):
                    self.assertIn(ref, schemas, msg=f"Broken $ref {ref} in {path}")
        for name, schema in schemas.items():
            self.assertFalse(schema.get("additionalProperties", True), msg=f"Schema {name} must forbid extra properties")


if __name__ == "__main__":
    unittest.main()
