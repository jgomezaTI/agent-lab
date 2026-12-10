from __future__ import annotations

import json
from pathlib import Path
import unittest


REPO_ROOT = Path(__file__).resolve().parents[3]
SPEC_CONTRACTS = REPO_ROOT / "specs" / "012-web-application-and-config-console" / "contracts"
ROOT_CONTRACTS = REPO_ROOT / "contracts"


class WebApiContractsTests(unittest.TestCase):
    CONTRACT_FILES = (
        "web-session.schema.json",
        "web-chat.schema.json",
        "web-application.openapi.json",
    )

    def test_canonical_contracts_byte_for_byte_parity(self) -> None:
        for filename in self.CONTRACT_FILES:
            spec_file = SPEC_CONTRACTS / filename
            root_file = ROOT_CONTRACTS / filename
            self.assertTrue(spec_file.exists(), f"Missing spec contract: {spec_file}")
            self.assertTrue(root_file.exists(), f"Missing root contract: {root_file}")
            self.assertEqual(
                spec_file.read_text(encoding="utf-8"),
                root_file.read_text(encoding="utf-8"),
                f"Parity mismatch for {filename}",
            )

    def test_json_schemas_enforce_strict_additional_properties(self) -> None:
        session_schema = json.loads((ROOT_CONTRACTS / "web-session.schema.json").read_text(encoding="utf-8"))
        chat_schema = json.loads((ROOT_CONTRACTS / "web-chat.schema.json").read_text(encoding="utf-8"))

        self.assertIs(session_schema["additionalProperties"], False)
        self.assertIs(chat_schema["additionalProperties"], False)
        self.assertIs(chat_schema["properties"]["citations"]["items"]["additionalProperties"], False)
        self.assertIs(chat_schema["properties"]["pending_confirmation"]["additionalProperties"], False)
        self.assertEqual(
            set(session_schema["properties"]["roles"]["items"]["enum"]),
            {"end_user", "customer_admin", "operator", "approver", "auditor", "platform_admin"},
        )

    def test_openapi_3_1_integrity_and_security_invariants(self) -> None:
        openapi = json.loads((ROOT_CONTRACTS / "web-application.openapi.json").read_text(encoding="utf-8"))
        self.assertEqual(openapi["openapi"], "3.1.0")
        paths = openapi["paths"]
        schemas = openapi["components"]["schemas"]
        self.assertEqual(len(paths), 37)
        self.assertEqual(len(schemas), 23)

        for name, schema in schemas.items():
            self.assertIs(
                schema.get("additionalProperties"),
                False,
                f"OpenAPI schema {name} must set additionalProperties: false",
            )

        # Verify every $ref resolves cleanly
        def check_refs(node: object) -> None:
            if isinstance(node, dict):
                if "$ref" in node:
                    ref_name = str(node["$ref"]).split("/")[-1]
                    self.assertIn(ref_name, schemas, f"Unresolved $ref: {node['$ref']}")
                for val in node.values():
                    check_refs(val)
            elif isinstance(node, list):
                for item in node:
                    check_refs(item)

        check_refs(openapi)

        # Vault routes must never embed slash-bearing secret_ref in URL path
        for path in paths:
            self.assertNotIn("{secret_ref}", path)

        # Audit routes must be strictly GET-only (append-only)
        for path, ops in paths.items():
            if path.startswith("/api/v1/audit"):
                self.assertEqual(set(ops.keys()), {"get"}, f"Audit path {path} must be GET-only")

        # Session & Chat schemas match standalone JSON schemas
        session_schema = json.loads((ROOT_CONTRACTS / "web-session.schema.json").read_text(encoding="utf-8"))
        chat_schema = json.loads((ROOT_CONTRACTS / "web-chat.schema.json").read_text(encoding="utf-8"))
        self.assertEqual(
            set(session_schema["required"]),
            set(schemas["WebSessionContext"]["required"]),
        )
        self.assertEqual(
            set(chat_schema["required"]),
            set(schemas["WebChatResponse"]["required"]),
        )


if __name__ == "__main__":
    unittest.main()
