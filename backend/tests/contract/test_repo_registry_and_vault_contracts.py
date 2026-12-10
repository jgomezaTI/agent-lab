from __future__ import annotations

import json
from pathlib import Path
import re
import unittest

REPO_ROOT = Path(__file__).resolve().parents[3]
SPEC_CONTRACTS = REPO_ROOT / "specs" / "009-git-repo-registry-and-change-intake" / "contracts"
ROOT_CONTRACTS = REPO_ROOT / "contracts"

CONTRACT_FILES = (
    "repository-registration.schema.json",
    "vault-secret-metadata.schema.json",
    "product-change-request.schema.json",
    "repo-registry-and-intake.openapi.json",
)


class TestRepoRegistryAndVaultContracts(unittest.TestCase):
    def test_contracts_byte_for_byte_parity(self) -> None:
        for filename in CONTRACT_FILES:
            spec_path = SPEC_CONTRACTS / filename
            root_path = ROOT_CONTRACTS / filename
            self.assertTrue(spec_path.exists(), msg=f"Missing spec contract {spec_path}")
            self.assertTrue(root_path.exists(), msg=f"Missing root contract {root_path}")
            self.assertEqual(
                spec_path.read_bytes(),
                root_path.read_bytes(),
                msg=f"Contract drift detected for {filename}",
            )

    def test_json_schemas_strict_2020_12_and_patterns(self) -> None:
        repo_schema = json.loads((ROOT_CONTRACTS / "repository-registration.schema.json").read_text(encoding="utf-8"))
        self.assertEqual(repo_schema["$schema"], "https://json-schema.org/draft/2020-12/schema")
        self.assertIs(repo_schema["additionalProperties"], False)
        for req in ("version_token", "created_at", "updated_at", "production_branch", "testing_branch"):
            self.assertIn(req, repo_schema["required"])
        self.assertEqual(
            repo_schema["properties"]["repo_id"]["pattern"],
            r"^[a-z0-9][a-z0-9._-]{1,63}$",
        )
        self.assertEqual(
            repo_schema["properties"]["vault_token_ref"]["pattern"],
            r"^secret://[A-Za-z0-9._-]+/[A-Za-z0-9._/-]+$",
        )
        self.assertEqual(
            repo_schema["properties"]["dev_auth_secret_ref"]["pattern"],
            r"^secret://[A-Za-z0-9._-]+/[A-Za-z0-9._/-]+$",
        )
        self.assertIs(repo_schema["properties"]["frontend_review_config"]["additionalProperties"], False)

        vault_schema = json.loads((ROOT_CONTRACTS / "vault-secret-metadata.schema.json").read_text(encoding="utf-8"))
        self.assertEqual(vault_schema["$schema"], "https://json-schema.org/draft/2020-12/schema")
        self.assertIs(vault_schema["additionalProperties"], False)
        self.assertNotIn("secret_value", vault_schema["properties"])
        self.assertNotIn("value", vault_schema["properties"])
        self.assertEqual(
            vault_schema["properties"]["secret_ref"]["pattern"],
            r"^secret://[A-Za-z0-9._-]+/[A-Za-z0-9._/-]+$",
        )
        self.assertEqual(
            vault_schema["properties"]["value_digest"]["pattern"],
            r"^sha256:[a-f0-9]{16,64}$",
        )
        # Ensure unscoped 1-segment refs are rejected by the schema regex
        secret_re = re.compile(vault_schema["properties"]["secret_ref"]["pattern"])
        self.assertIsNone(secret_re.match("secret://token"))
        self.assertIsNotNone(secret_re.match("secret://enaex_brasil/github_pat"))

        pcr_schema = json.loads((ROOT_CONTRACTS / "product-change-request.schema.json").read_text(encoding="utf-8"))
        self.assertEqual(pcr_schema["$schema"], "https://json-schema.org/draft/2020-12/schema")
        self.assertIs(pcr_schema["additionalProperties"], False)
        self.assertEqual(pcr_schema["properties"]["request_id"]["pattern"], r"^pcr_[a-f0-9]{16}$")
        self.assertIn("workspace_error", pcr_schema["properties"]["status"]["enum"])

    def test_openapi_3_1_refs_request_bodies_and_conflict_responses(self) -> None:
        openapi = json.loads((ROOT_CONTRACTS / "repo-registry-and-intake.openapi.json").read_text(encoding="utf-8"))
        self.assertEqual(openapi["openapi"], "3.1.0")
        schemas = openapi["components"]["schemas"]
        self.assertIn("FrontendReviewConfig", schemas)

        # Verify every $ref resolves inside components.schemas
        def walk_refs(node: object) -> None:
            if isinstance(node, dict):
                if "$ref" in node:
                    ref = str(node["$ref"])
                    self.assertTrue(ref.startswith("#/components/schemas/"), msg=f"Invalid $ref: {ref}")
                    target = ref.rsplit("/", 1)[-1]
                    self.assertIn(target, schemas, msg=f"Unresolved $ref target: {target}")
                for val in node.values():
                    walk_refs(val)
            elif isinstance(node, list):
                for item in node:
                    walk_refs(item)

        walk_refs(openapi)

        # Every POST/PUT/PATCH must declare a required application/json requestBody
        for path, ops in openapi["paths"].items():
            for method, op in ops.items():
                if method in {"post", "put", "patch"}:
                    self.assertIn("requestBody", op, msg=f"Missing requestBody on {method.upper()} {path}")
                    self.assertTrue(op["requestBody"].get("required"))
                    self.assertIn("application/json", op["requestBody"]["content"])

        # Optimistic concurrency conflict responses on mutating PATCH/DELETE endpoints
        self.assertIn("409", openapi["paths"]["/v1/repositories/{repo_id}"]["patch"]["responses"])
        self.assertIn("409", openapi["paths"]["/v1/repositories/{repo_id}"]["delete"]["responses"])
        self.assertIn("409", openapi["paths"]["/v1/change-requests/{request_id}/status"]["patch"]["responses"])

        # Exact parity between standalone schemas and OpenAPI component schemas
        for comp_name, fname in (
            ("RepositoryRegistration", "repository-registration.schema.json"),
            ("VaultSecretMetadata", "vault-secret-metadata.schema.json"),
            ("ProductChangeRequest", "product-change-request.schema.json"),
        ):
            standalone = json.loads((ROOT_CONTRACTS / fname).read_text(encoding="utf-8"))
            self.assertEqual(set(standalone["required"]), set(schemas[comp_name]["required"]), msg=comp_name)
            self.assertEqual(set(standalone["properties"]), set(schemas[comp_name]["properties"]), msg=comp_name)


if __name__ == "__main__":
    unittest.main()
