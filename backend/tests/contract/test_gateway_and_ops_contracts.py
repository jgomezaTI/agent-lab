from __future__ import annotations

import json
from pathlib import Path
import re
import unittest

REPO_ROOT = Path(__file__).resolve().parents[3]
SPEC_CONTRACTS = REPO_ROOT / "specs" / "007-mcp-gateway-and-ops-console" / "contracts"
CANONICAL_CONTRACTS = REPO_ROOT / "contracts"

CONTRACT_FILES = (
    "gateway-server.schema.json",
    "security-alert.schema.json",
    "correlated-trace.schema.json",
    "gateway-and-ops-api.openapi.json",
)


class TestGatewayAndOpsContracts(unittest.TestCase):
    def test_canonical_007_contracts_exist_and_match_spec_contracts(self) -> None:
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

    def test_gateway_server_alert_and_trace_schemas(self) -> None:
        srv = json.loads((CANONICAL_CONTRACTS / "gateway-server.schema.json").read_text(encoding="utf-8"))
        self.assertEqual(srv["$schema"], "https://json-schema.org/draft/2020-12/schema")
        self.assertFalse(srv["additionalProperties"])
        self.assertEqual(srv["properties"]["server_id"]["pattern"], "^[a-z0-9][a-z0-9_.-]{2,63}$")
        self.assertEqual(srv["properties"]["version_token"]["pattern"], "^v[0-9]+_[a-f0-9]{12}$")
        self.assertEqual(set(srv["properties"]["transport_type"]["enum"]), {"mcp_http", "rest", "internal"})
        self.assertEqual(set(srv["properties"]["status"]["enum"]), {"active", "degraded", "disabled", "revoked"})

        alert = json.loads((CANONICAL_CONTRACTS / "security-alert.schema.json").read_text(encoding="utf-8"))
        self.assertEqual(alert["$schema"], "https://json-schema.org/draft/2020-12/schema")
        self.assertFalse(alert["additionalProperties"])
        self.assertEqual(alert["properties"]["alert_id"]["pattern"], "^alt_[a-f0-9]{16}$")
        self.assertEqual(set(alert["properties"]["severity"]["enum"]), {"low", "medium", "high", "critical"})
        self.assertTrue(
            {
                "cross_tenant_denied",
                "prompt_injection_quarantined",
                "webhook_signature_denied",
                "circuit_breaker_open",
            }.issubset(set(alert["properties"]["category"]["enum"]))
        )

        trace = json.loads((CANONICAL_CONTRACTS / "correlated-trace.schema.json").read_text(encoding="utf-8"))
        self.assertEqual(trace["$schema"], "https://json-schema.org/draft/2020-12/schema")
        self.assertFalse(trace["additionalProperties"])
        self.assertFalse(trace["properties"]["events"]["items"]["additionalProperties"])

    def test_gateway_and_ops_openapi_refs_and_post_bodies(self) -> None:
        oa = json.loads((CANONICAL_CONTRACTS / "gateway-and-ops-api.openapi.json").read_text(encoding="utf-8"))
        self.assertEqual(oa["openapi"], "3.1.0")
        schemas = oa["components"]["schemas"]
        required_paths = {
            "/mcp",
            "/v1/gateway/capabilities",
            "/v1/gateway/invoke",
            "/v1/gateway/servers",
            "/v1/gateway/servers/{server_id}/status",
            "/v1/gateway/capabilities/{capability_id}/status",
            "/v1/gateway/quotas",
            "/v1/ops/queues",
            "/v1/ops/decisions",
            "/v1/ops/traces",
            "/v1/ops/traces/{trace_id}",
            "/ops",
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
