from __future__ import annotations

from pathlib import Path
import tempfile
import unittest

from fastapi.testclient import TestClient

from backend.app.web_api.app import create_web_app
from backend.app.web_api.config import WebApiConfig


REPO_ROOT = Path(__file__).resolve().parents[3]


class WebApiSecurityRegressionTests(unittest.TestCase):
    def _client(self, tmp: str) -> TestClient:
        cfg = WebApiConfig(
            data_dir=Path(tmp),
            vault_master_key="sec-test-vault-master-key-at-least-32-chars",
            session_secret="sec-test-session-secret-at-least-32-chars",
            production_mode=False,
            frontend_dist_dir=REPO_ROOT / "frontend" / "dist",
        )
        return TestClient(create_web_app(cfg))

    def _login(self, client: TestClient, email: str, password: str) -> str:
        r = client.post("/api/v1/auth/login", json={"email": email, "password": password})
        self.assertEqual(r.status_code, 200, r.text)
        return str(r.json()["csrf_token"])

    def test_security_headers_zero_secret_leaks_csrf_cross_tenant_and_audit_405(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            client = self._client(tmp)

            # Strict HTTP security headers on SPA root & API
            for path in ("/", "/healthz", "/readyz"):
                r = client.get(path)
                self.assertEqual(r.status_code, 200)
                csp = r.headers.get("Content-Security-Policy", "")
                self.assertIn("script-src 'self'", csp)
                self.assertIn("frame-ancestors 'none'", csp)
                self.assertEqual(r.headers.get("X-Content-Type-Options"), "nosniff")
                self.assertEqual(r.headers.get("X-Frame-Options"), "DENY")

            csrf = self._login(client, "customer@enaex.local", "customer1234")
            hdrs = {"X-CSRF-Token": csrf}

            # Store secret & assert ZERO raw secret bytes across GET, test, rotate, and audit exports
            raw_secret = "sk-live-SUPER-SECRET-SHOULD-NEVER-LEAK-424242"
            w = client.post(
                "/api/v1/vault/secrets",
                headers=hdrs,
                json={
                    "tenant_id": "enaex_brasil",
                    "product_id": "masclientadmin",
                    "secret_ref": "secret://enaex_brasil/litellm_key",
                    "provider": "litellm",
                    "secret_value": raw_secret,
                },
            )
            self.assertEqual(w.status_code, 201)
            self.assertNotIn(raw_secret, w.text)

            for resp in (
                client.get("/api/v1/vault/secrets"),
                client.post(
                    "/api/v1/vault/secrets/test-connection",
                    headers=hdrs,
                    json={"tenant_id": "enaex_brasil", "secret_ref": "secret://enaex_brasil/litellm_key"},
                ),
                client.get("/api/v1/audit/events"),
                client.get("/api/v1/audit/export", params={"format": "jsonl"}),
                client.get("/api/v1/audit/export", params={"format": "csv"}),
            ):
                self.assertEqual(resp.status_code, 200)
                self.assertNotIn(raw_secret, resp.text)

            # Missing CSRF -> 403
            self.assertEqual(
                client.post(
                    "/api/v1/products",
                    json={"tenant_id": "enaex_brasil", "product_id": "x1", "display_name": "X1"},
                ).status_code,
                403,
            )

            # Cross-tenant read & write -> 403
            self.assertEqual(
                client.get("/api/v1/audit/events", params={"tenant_id": "tenant_beta"}).status_code,
                403,
            )
            self.assertEqual(
                client.post(
                    "/api/v1/products",
                    headers=hdrs,
                    json={"tenant_id": "tenant_beta", "product_id": "x2", "display_name": "X2"},
                ).status_code,
                403,
            )

            # Strict extra="forbid" rejects unexpected fields with 422 and zero stack trace
            bad = client.post(
                "/api/v1/products",
                headers=hdrs,
                json={
                    "tenant_id": "enaex_brasil",
                    "product_id": "x3",
                    "display_name": "X3",
                    "unexpected_injection": "boom",
                },
            )
            self.assertEqual(bad.status_code, 422)
            self.assertNotIn("Traceback", bad.text)

            # Append-only audit routes forbid PUT/PATCH/DELETE (405)
            for method in ("put", "patch", "delete"):
                self.assertEqual(getattr(client, method)("/api/v1/audit/events").status_code, 405)
                self.assertEqual(getattr(client, method)("/api/v1/audit/export").status_code, 405)

    def test_frontend_static_source_has_zero_xss_sinks_and_zero_browser_storage_secrets(self) -> None:
        src_dir = REPO_ROOT / "frontend" / "src"
        self.assertTrue(src_dir.exists())
        source_files = [
            p for p in src_dir.rglob("*")
            if p.suffix in {".ts", ".tsx"} and "__tests__" not in p.parts
        ]
        self.assertGreaterEqual(len(source_files), 10)
        for sf in source_files:
            text = sf.read_text(encoding="utf-8")
            self.assertNotIn("dangerouslySetInnerHTML", text, f"Forbidden XSS sink in {sf}")
            self.assertNotIn("localStorage", text, f"Forbidden localStorage usage in {sf}")
            self.assertNotIn("sessionStorage", text, f"Forbidden sessionStorage usage in {sf}")


if __name__ == "__main__":
    unittest.main()
