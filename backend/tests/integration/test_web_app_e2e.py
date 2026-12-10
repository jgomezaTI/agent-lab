from __future__ import annotations

from pathlib import Path
import tempfile
import unittest

from fastapi.testclient import TestClient

from backend.app.web_api.app import create_web_app
from backend.app.web_api.config import WebApiConfig


REPO_ROOT = Path(__file__).resolve().parents[3]


class WebAppEndToEndTests(unittest.TestCase):
    def test_full_web_application_lifecycle_e2e(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = REPO_ROOT / "frontend" / "dist"
            self.assertTrue((dist_dir / "index.html").exists(), "frontend/dist/index.html must be built")

            cfg = WebApiConfig(
                data_dir=Path(tmp),
                vault_master_key="e2e-test-vault-master-key-at-least-32-chars",
                session_secret="e2e-test-session-secret-at-least-32-chars",
                production_mode=False,
                frontend_dist_dir=dist_dir,
            )
            client = TestClient(create_web_app(cfg))

            # 1. Static SPA index + health probes return 200
            spa = client.get("/")
            self.assertEqual(spa.status_code, 200)
            self.assertIn("<div id=\"root\">", spa.text)
            self.assertEqual(client.get("/healthz").status_code, 200)
            self.assertEqual(client.get("/readyz").status_code, 200)

            # 2. Login as customer_admin
            login = client.post(
                "/api/v1/auth/login",
                json={"email": "customer@enaex.local", "password": "customer1234"},
            )
            self.assertEqual(login.status_code, 200)
            hdrs = {"X-CSRF-Token": login.json()["csrf_token"]}

            # 3. Onboard product, Vault secret, Git repo, manual & MCP server
            self.assertEqual(
                client.post(
                    "/api/v1/products",
                    headers=hdrs,
                    json={
                        "tenant_id": "enaex_brasil",
                        "product_id": "masclientadmin",
                        "display_name": "MAS Client Admin",
                    },
                ).status_code,
                201,
            )
            secret_val = "ghp_e2e_secret_987654321"
            self.assertEqual(
                client.post(
                    "/api/v1/vault/secrets",
                    headers=hdrs,
                    json={
                        "tenant_id": "enaex_brasil",
                        "product_id": "masclientadmin",
                        "secret_ref": "secret://enaex_brasil/github_e2e",
                        "provider": "github",
                        "secret_value": secret_val,
                    },
                ).status_code,
                201,
            )
            self.assertEqual(
                client.post(
                    "/api/v1/repositories",
                    headers=hdrs,
                    json={
                        "tenant_id": "enaex_brasil",
                        "product_id": "masclientadmin",
                        "repo_id": "repo_e2e",
                        "repo_url": "https://github.com/MAS-Consultores/masclientadmin.git",
                        "allowed_paths": ["src/**"],
                        "vault_token_ref": "secret://enaex_brasil/github_e2e",
                        "languages": ["typescript"],
                        "verification_profile": "python_pytest",
                        "dev_server_base_url": "https://demo.masclientadmin.grupomasconsultores.cl",
                        "dev_git_pull_mode": "auto_http",
                        "review_routes": ["/report"],
                    },
                ).status_code,
                201,
            )
            self.assertEqual(
                client.post(
                    "/api/v1/manuals",
                    headers=hdrs,
                    json={
                        "tenant_id": "enaex_brasil",
                        "product_id": "masclientadmin",
                        "title": "Manual E2E",
                        "content": "# Reporte\n\nEl reporte de avance se exporta a Excel desde el panel principal.",
                        "format": "markdown",
                        "version": "1.0",
                    },
                ).status_code,
                201,
            )

            # 4. Chat Playground grounded citation + code-change intake handoff
            grounded = client.post(
                "/api/v1/chat",
                headers=hdrs,
                json={
                    "tenant_id": "enaex_brasil",
                    "product_id": "masclientadmin",
                    "message": "Como se exporta el reporte de avance?",
                },
            )
            self.assertEqual(grounded.status_code, 200)
            self.assertEqual(grounded.json()["status"], "answered")
            self.assertGreaterEqual(len(grounded.json()["citations"]), 1)

            handoff = client.post(
                "/api/v1/chat",
                headers=hdrs,
                json={
                    "tenant_id": "enaex_brasil",
                    "product_id": "masclientadmin",
                    "message": "Necesito agregar una columna de area en la pantalla del reporte y modificar el codigo",
                },
            )
            self.assertEqual(handoff.status_code, 200)
            self.assertEqual(handoff.json()["status"], "change_request_queued")
            req_id = handoff.json()["change_request_id"]
            self.assertIsNotNone(req_id)

            # 5. Run engine -> dev /gitPull -> dev verify -> FrontReviewer -> PR testing -> merge -> promotion PR
            self.assertEqual(
                client.post(f"/api/v1/changes/{req_id}/run", headers=hdrs, json={"tenant_id": "enaex_brasil"}).status_code,
                200,
            )
            self.assertEqual(
                client.post(f"/api/v1/changes/{req_id}/dev-deploy", headers=hdrs, json={"tenant_id": "enaex_brasil"}).status_code,
                200,
            )
            self.assertEqual(
                client.post(f"/api/v1/changes/{req_id}/dev-verify", headers=hdrs, json={"tenant_id": "enaex_brasil"}).status_code,
                200,
            )
            fr = client.post(f"/api/v1/changes/{req_id}/front-review", headers=hdrs, json={"tenant_id": "enaex_brasil"})
            self.assertEqual(fr.status_code, 200)
            self.assertEqual(fr.json()["front_review"]["status"], "approved")

            pr_t = client.post(f"/api/v1/changes/{req_id}/open-pr", headers=hdrs, json={"tenant_id": "enaex_brasil"})
            self.assertEqual(pr_t.status_code, 201)
            pr_t_id = pr_t.json()["pull_request"]["pr_record_id"]

            self.assertEqual(
                client.post(f"/api/v1/pull-requests/{pr_t_id}/merge-testing", headers=hdrs, json={"tenant_id": "enaex_brasil"}).status_code,
                200,
            )
            pr_m = client.post(
                f"/api/v1/pull-requests/{pr_t_id}/open-promotion",
                headers=hdrs,
                json={"tenant_id": "enaex_brasil"},
            )
            self.assertEqual(pr_m.status_code, 201)
            promo_id = pr_m.json()["pull_request"]["pr_record_id"]
            head_sha = pr_m.json()["pull_request"]["head_sha"]

            # 6. Independent approver promotes to master (4-eyes)
            app_login = client.post(
                "/api/v1/auth/login",
                json={"email": "approver@agentlab.local", "password": "approver1234"},
            )
            app_hdrs = {"X-CSRF-Token": app_login.json()["csrf_token"]}
            promoted = client.post(
                f"/api/v1/pull-requests/{promo_id}/promote",
                headers=app_hdrs,
                json={"tenant_id": "enaex_brasil", "expected_head_sha": head_sha, "rationale": "E2E 4-eyes verified"},
            )
            self.assertEqual(promoted.status_code, 200)
            self.assertEqual(promoted.json()["pull_request"]["status"], "merged")
            promo_trace = promoted.json()["trace_id"]

            # 7. Export correlated JSONL & CSV audit evidence
            ev_trace = client.get("/api/v1/audit/events", params={"trace_id": promo_trace})
            self.assertEqual(ev_trace.status_code, 200)
            self.assertGreaterEqual(ev_trace.json()["count"], 1)

            jsonl = client.get("/api/v1/audit/export", params={"format": "jsonl"})
            csv_data = client.get("/api/v1/audit/export", params={"format": "csv"})
            self.assertEqual(jsonl.status_code, 200)
            self.assertEqual(csv_data.status_code, 200)
            self.assertNotIn(secret_val, jsonl.text)
            self.assertNotIn(secret_val, csv_data.text)


if __name__ == "__main__":
    unittest.main()
