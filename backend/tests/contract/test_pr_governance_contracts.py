from __future__ import annotations

import json
from pathlib import Path
import unittest

REPO_ROOT = Path(__file__).resolve().parents[3]
SPEC_CONTRACTS = REPO_ROOT / "specs" / "011-github-pr-governance-and-testing-promotion" / "contracts"
ROOT_CONTRACTS = REPO_ROOT / "contracts"

CONTRACT_FILES = (
    "front-review-report.schema.json",
    "pull-request-governance.schema.json",
    "pr-governance.openapi.json",
)


class TestPrGovernanceContracts(unittest.TestCase):
    def test_contracts_byte_for_byte_parity(self) -> None:
        for filename in CONTRACT_FILES:
            self.assertEqual(
                (SPEC_CONTRACTS / filename).read_bytes(),
                (ROOT_CONTRACTS / filename).read_bytes(),
                msg=f"Contract drift detected for {filename}",
            )

    def test_json_schemas_strict_2020_12_and_patterns(self) -> None:
        fr = json.loads((ROOT_CONTRACTS / "front-review-report.schema.json").read_text(encoding="utf-8"))
        self.assertEqual(fr["$schema"], "https://json-schema.org/draft/2020-12/schema")
        self.assertIs(fr["additionalProperties"], False)
        self.assertEqual(fr["properties"]["front_review_id"]["pattern"], r"^frv_[a-f0-9]{16}$")
        self.assertEqual(fr["properties"]["screenshot_artifacts"]["items"]["properties"]["sha256"]["pattern"], r"^[a-f0-9]{64}$")

        pr = json.loads((ROOT_CONTRACTS / "pull-request-governance.schema.json").read_text(encoding="utf-8"))
        self.assertEqual(pr["$schema"], "https://json-schema.org/draft/2020-12/schema")
        self.assertIs(pr["additionalProperties"], False)
        self.assertEqual(pr["properties"]["pr_record_id"]["pattern"], r"^prr_[a-f0-9]{16}$")
        self.assertEqual(pr["properties"]["head_sha"]["pattern"], r"^[a-f0-9]{40}$")

    def test_openapi_3_1_refs_request_bodies_and_14_strict_schemas(self) -> None:
        openapi = json.loads((ROOT_CONTRACTS / "pr-governance.openapi.json").read_text(encoding="utf-8"))
        self.assertEqual(openapi["openapi"], "3.1.0")
        schemas = openapi["components"]["schemas"]
        self.assertEqual(len(schemas), 14)
        for sname, sdef in schemas.items():
            self.assertIs(sdef.get("additionalProperties"), False, msg=f"{sname} must forbid additionalProperties")

        def walk_refs(node: object) -> None:
            if isinstance(node, dict):
                if "$ref" in node:
                    ref = str(node["$ref"])
                    self.assertTrue(ref.startswith("#/components/schemas/"))
                    self.assertIn(ref.rsplit("/", 1)[-1], schemas)
                for val in node.values():
                    walk_refs(val)
            elif isinstance(node, list):
                for item in node:
                    walk_refs(item)

        walk_refs(openapi)
        self.assertIn("/v1/revisions/{revision_id}/dev-verify", openapi["paths"])
        self.assertIn("/v1/front-reviews/{front_review_id}", openapi["paths"])
        self.assertIn("/v1/pull-requests/{pr_record_id}", openapi["paths"])

        for path, ops in openapi["paths"].items():
            for method, op in ops.items():
                if method in {"post", "put", "patch"}:
                    self.assertIn("requestBody", op, msg=f"Missing requestBody on {method} {path}")
                    self.assertTrue(op["requestBody"].get("required"))

        for comp_name, fname in (
            ("FrontReviewReport", "front-review-report.schema.json"),
            ("PullRequestRecord", "pull-request-governance.schema.json"),
        ):
            standalone = json.loads((ROOT_CONTRACTS / fname).read_text(encoding="utf-8"))
            self.assertEqual(set(standalone["required"]), set(schemas[comp_name]["required"]))
            self.assertEqual(set(standalone["properties"]), set(schemas[comp_name]["properties"]))


if __name__ == "__main__":
    unittest.main()
