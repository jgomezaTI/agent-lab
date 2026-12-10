from __future__ import annotations

import json
from pathlib import Path
import unittest

REPO_ROOT = Path(__file__).resolve().parents[3]
SPEC_CONTRACTS = REPO_ROOT / "specs" / "010-governed-code-change-engine-and-sandbox-ci" / "contracts"
ROOT_CONTRACTS = REPO_ROOT / "contracts"

CONTRACT_FILES = (
    "verification-profile.schema.json",
    "code-change-revision.schema.json",
    "code-change-engine.openapi.json",
)


class TestCodeChangeContracts(unittest.TestCase):
    def test_contracts_byte_for_byte_parity(self) -> None:
        for filename in CONTRACT_FILES:
            spec_path = SPEC_CONTRACTS / filename
            root_path = ROOT_CONTRACTS / filename
            self.assertTrue(spec_path.exists(), msg=f"Missing {spec_path}")
            self.assertTrue(root_path.exists(), msg=f"Missing {root_path}")
            self.assertEqual(spec_path.read_bytes(), root_path.read_bytes(), msg=f"Drift in {filename}")

    def test_json_schemas_strict_2020_12_and_patterns(self) -> None:
        vp = json.loads((ROOT_CONTRACTS / "verification-profile.schema.json").read_text(encoding="utf-8"))
        self.assertEqual(vp["$schema"], "https://json-schema.org/draft/2020-12/schema")
        self.assertIs(vp["additionalProperties"], False)
        self.assertEqual(vp["properties"]["tier1_timeout_seconds"]["maximum"], 120)
        self.assertEqual(vp["properties"]["tier2_runner"]["enum"], ["none", "local_docker_compose", "github_actions_ci"])

        rev = json.loads((ROOT_CONTRACTS / "code-change-revision.schema.json").read_text(encoding="utf-8"))
        self.assertEqual(rev["$schema"], "https://json-schema.org/draft/2020-12/schema")
        self.assertIs(rev["additionalProperties"], False)
        self.assertEqual(rev["properties"]["revision_id"]["pattern"], r"^rev_[a-f0-9]{16}$")
        self.assertEqual(rev["properties"]["request_id"]["pattern"], r"^pcr_[a-f0-9]{16}$")
        self.assertEqual(rev["properties"]["base_commit_sha"]["pattern"], r"^[a-f0-9]{40}$")
        self.assertEqual(rev["properties"]["diff_digest"]["pattern"], r"^sha256:[a-f0-9]{64}$")
        self.assertIs(rev["properties"]["diff_guard"]["additionalProperties"], False)
        self.assertIs(rev["$defs"]["VerificationReport"]["additionalProperties"], False)

    def test_openapi_3_1_refs_request_bodies_and_schema_parity(self) -> None:
        openapi = json.loads((ROOT_CONTRACTS / "code-change-engine.openapi.json").read_text(encoding="utf-8"))
        self.assertEqual(openapi["openapi"], "3.1.0")
        schemas = openapi["components"]["schemas"]
        for sname, sdef in schemas.items():
            self.assertIs(sdef.get("additionalProperties"), False, msg=f"{sname} must forbid additionalProperties")

        def walk_refs(node: object) -> None:
            if isinstance(node, dict):
                if "$ref" in node:
                    ref = str(node["$ref"])
                    self.assertTrue(ref.startswith("#/components/schemas/"), msg=f"Bad $ref {ref}")
                    self.assertIn(ref.rsplit("/", 1)[-1], schemas)
                for val in node.values():
                    walk_refs(val)
            elif isinstance(node, list):
                for item in node:
                    walk_refs(item)

        walk_refs(openapi)

        for path, ops in openapi["paths"].items():
            for method, op in ops.items():
                if method in {"post", "put", "patch"}:
                    self.assertIn("requestBody", op, msg=f"Missing requestBody on {method} {path}")
                    self.assertTrue(op["requestBody"].get("required"))

        for comp_name, fname in (
            ("VerificationProfile", "verification-profile.schema.json"),
            ("CodeChangeRevision", "code-change-revision.schema.json"),
        ):
            standalone = json.loads((ROOT_CONTRACTS / fname).read_text(encoding="utf-8"))
            self.assertEqual(set(standalone["required"]), set(schemas[comp_name]["required"]))
            self.assertEqual(set(standalone["properties"]), set(schemas[comp_name]["properties"]))


if __name__ == "__main__":
    unittest.main()
