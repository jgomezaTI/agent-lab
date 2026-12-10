from __future__ import annotations

from pathlib import Path
import tempfile
import unittest

from fastapi.testclient import TestClient

from backend.app.web_api.app import create_web_app
from backend.app.web_api.config import WebApiConfig


def _build_test_client(tmp_dir: str) -> TestClient:
    cfg = WebApiConfig(
        data_dir=Path(tmp_dir),
        vault_master_key="unit-test-vault-master-key-at-least-32-chars",
        session_secret="unit-test-session-secret-at-least-32-chars",
        production_mode=False,
        frontend_dist_dir=None,
    )
    return TestClient(create_web_app(cfg))


def _login(client: TestClient, email: str, password: str) -> str:
    resp = client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert resp.status_code == 200, resp.text
    return str(resp.json()["csrf_token"])


class WebApiChangesAuditChatTests(unittest.TestCase):
    def test_visual_changes_front_reviewer_4eyes_toctou_reject_and_rollback(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            client = _build_test_client(tmp)
            # Customer admin sets up secret + repo + change request
            cust_csrf = _login(client, "customer@enaex.local", "customer1234")
            cust_hdrs = {"X-CSRF-Token": cust_csrf}

            client.post(
                "/api/v1/vault/secrets",
                headers=cust_hdrs,
                json={
                    "tenant_id": "enaex_brasil",
                    "product_id": "masclientadmin",
                    "secret_ref": "secret://enaex_brasil/github_token",
                    "provider": "github",
                    "secret_value": "ghp_demo_token_12345",
                },
            )
            r_repo = client.post(
                "/api/v1/repositories",
                headers=cust_hdrs,
                json={
                    "tenant_id": "enaex_brasil",
                    "product_id": "masclientadmin",
                    "repo_id": "repo_mas",
                    "repo_url": "https://github.com/MAS-Consultores/masclientadmin.git",
                    "allowed_paths": ["src/**"],
                    "vault_token_ref": "secret://enaex_brasil/github_token",
                    "languages": ["typescript"],
                    "verification_profile": "python_pytest",
                    "dev_server_base_url": "https://demo.masclientadmin.grupomasconsultores.cl",
                    "dev_git_pull_mode": "auto_http",
                    "review_routes": ["/dashboard"],
                },
            )
            self.assertEqual(r_repo.status_code, 201, r_repo.text)

            # Create UI change request
            c_req = client.post(
                "/api/v1/changes",
                headers=cust_hdrs,
                json={
                    "tenant_id": "enaex_brasil",
                    "product_id": "masclientadmin",
                    "repo_id": "repo_mas",
                    "message": "Agregar nueva columna visual en la pantalla del reporte de progreso",
                },
            )
            self.assertEqual(c_req.status_code, 201, c_req.text)
            req_id = c_req.json()["resource_id"]

            # Run engine -> generates .tsx diff & passes Tier 1
            r_run = client.post(
                f"/api/v1/changes/{req_id}/run",
                headers=cust_hdrs,
                json={"tenant_id": "enaex_brasil"},
            )
            self.assertEqual(r_run.status_code, 200, r_run.text)
            rev = r_run.json()["revision"]
            self.assertEqual(rev["status"], "ready_for_pr")

            # Deploy to dev /gitPull, verify, run FrontReviewer + fetch screenshot PNG
            r_dep = client.post(
                f"/api/v1/changes/{req_id}/dev-deploy",
                headers=cust_hdrs,
                json={"tenant_id": "enaex_brasil"},
            )
            self.assertEqual(r_dep.status_code, 200, r_dep.text)

            r_ver = client.post(
                f"/api/v1/changes/{req_id}/dev-verify",
                headers=cust_hdrs,
                json={"tenant_id": "enaex_brasil"},
            )
            self.assertEqual(r_ver.status_code, 200, r_ver.text)
            self.assertEqual(r_ver.json()["verification"]["status"], "passed")

            r_fr = client.post(
                f"/api/v1/changes/{req_id}/front-review",
                headers=cust_hdrs,
                json={"tenant_id": "enaex_brasil"},
            )
            self.assertEqual(r_fr.status_code, 200, r_fr.text)
            fr = r_fr.json()["front_review"]
            self.assertEqual(fr["status"], "approved")
            self.assertGreaterEqual(len(fr["matched_frontend_files"]), 1)
            self.assertGreaterEqual(len(fr["screenshot_artifacts"]), 1)

            r_img = client.get(
                f"/api/v1/front-reviews/{fr['front_review_id']}/screenshots/0",
                params={"tenant_id": "enaex_brasil"},
            )
            self.assertEqual(r_img.status_code, 200)
            self.assertEqual(r_img.headers["content-type"], "image/png")

            # Open testing PR -> merge testing -> open master promotion PR
            r_pr = client.post(
                f"/api/v1/changes/{req_id}/open-pr",
                headers=cust_hdrs,
                json={"tenant_id": "enaex_brasil"},
            )
            self.assertEqual(r_pr.status_code, 201, r_pr.text)
            pr_id = r_pr.json()["pull_request"]["pr_record_id"]

            r_m = client.post(
                f"/api/v1/pull-requests/{pr_id}/merge-testing",
                headers=cust_hdrs,
                json={"tenant_id": "enaex_brasil"},
            )
            self.assertEqual(r_m.status_code, 200, r_m.text)

            r_promo = client.post(
                f"/api/v1/pull-requests/{pr_id}/open-promotion",
                headers=cust_hdrs,
                json={"tenant_id": "enaex_brasil"},
            )
            self.assertEqual(r_promo.status_code, 201, r_promo.text)
            promo_pr = r_promo.json()["pull_request"]
            promo_id = promo_pr["pr_record_id"]
            head_sha = promo_pr["head_sha"]

            # Customer admin cannot promote (not approver -> 403)
            self.assertEqual(
                client.post(
                    f"/api/v1/pull-requests/{promo_id}/promote",
                    headers=cust_hdrs,
                    json={"tenant_id": "enaex_brasil", "expected_head_sha": head_sha, "rationale": "Self promote"},
                ).status_code,
                403,
            )

            # Switch to independent approver: stale expected_head_sha -> 409 TOCTOU
            app_csrf = _login(client, "approver@agentlab.local", "approver1234")
            app_hdrs = {"X-CSRF-Token": app_csrf}
            r_toctou = client.post(
                f"/api/v1/pull-requests/{promo_id}/promote",
                headers=app_hdrs,
                json={"tenant_id": "enaex_brasil", "expected_head_sha": "stale_sha_000", "rationale": "Checking TOCTOU"},
            )
            self.assertEqual(r_toctou.status_code, 409, r_toctou.text)

            # Valid 4-eyes approval -> 200 promoted to master
            r_ok = client.post(
                f"/api/v1/pull-requests/{promo_id}/promote",
                headers=app_hdrs,
                json={"tenant_id": "enaex_brasil", "expected_head_sha": head_sha, "rationale": "All checks & FrontReviewer passed"},
            )
            self.assertEqual(r_ok.status_code, 200, r_ok.text)
            self.assertEqual(r_ok.json()["pull_request"]["status"], "merged")

            # Non-destructive git revert rollback PR
            r_rb = client.post(
                f"/api/v1/pull-requests/{promo_id}/rollback",
                headers=app_hdrs,
                json={"tenant_id": "enaex_brasil", "rationale": "Post-release regression detected"},
            )
            self.assertEqual(r_rb.status_code, 201, r_rb.text)
            self.assertEqual(r_rb.json()["rollback"]["status"], "open")

    def test_audit_explorer_append_only_405_and_chat_playground_plus_widget_proxy(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            client = _build_test_client(tmp)
            cust_csrf = _login(client, "customer@enaex.local", "customer1234")
            cust_hdrs = {"X-CSRF-Token": cust_csrf}

            # Configure widget secret + upload manual + register repo
            widget_secret = "wsec_super_secret_masclientadmin_proxy_key"
            client.post(
                "/api/v1/vault/secrets",
                headers=cust_hdrs,
                json={
                    "tenant_id": "enaex_brasil",
                    "product_id": "masclientadmin",
                    "secret_ref": "secret://enaex_brasil/widget_proxy_secret",
                    "provider": "moodle",
                    "secret_value": widget_secret,
                },
            )
            client.post(
                "/api/v1/repositories",
                headers=cust_hdrs,
                json={
                    "tenant_id": "enaex_brasil",
                    "product_id": "masclientadmin",
                    "repo_id": "repo_mas",
                    "repo_url": "https://github.com/MAS-Consultores/masclientadmin.git",
                    "allowed_paths": ["src/**"],
                    "vault_token_ref": "secret://enaex_brasil/widget_proxy_secret",
                    "languages": ["php"],
                    "verification_profile": "php_moodle",
                },
            )
            client.post(
                "/api/v1/manuals",
                headers=cust_hdrs,
                json={
                    "tenant_id": "enaex_brasil",
                    "product_id": "masclientadmin",
                    "title": "Reglas de Inscripcion",
                    "content": "# Inscripciones\n\nLas matriculas masivas requieren formato CSV con RUT y codigo de curso.",
                    "format": "markdown",
                    "version": "1.0",
                },
            )

            # 1. Grounded Web Playground chat with verified citation
            chat_ok = client.post(
                "/api/v1/chat",
                headers=cust_hdrs,
                json={
                    "tenant_id": "enaex_brasil",
                    "product_id": "masclientadmin",
                    "message": "Que formato requieren las matriculas masivas?",
                    "channel": "web_playground",
                    "simulated_role": "end_user",
                },
            )
            self.assertEqual(chat_ok.status_code, 200, chat_ok.text)
            c_data = chat_ok.json()
            self.assertEqual(c_data["status"], "answered")
            self.assertGreaterEqual(len(c_data["citations"]), 1)
            self.assertTrue(c_data["trace_id"])

            # 2. Assisted operation -> confirmation_required -> confirm
            chat_cfm = client.post(
                "/api/v1/chat",
                headers=cust_hdrs,
                json={
                    "tenant_id": "enaex_brasil",
                    "product_id": "masclientadmin",
                    "message": "Por favor designar supervisor a Juan Perez",
                    "channel": "web_playground",
                },
            )
            self.assertEqual(chat_cfm.status_code, 200, chat_cfm.text)
            self.assertEqual(chat_cfm.json()["status"], "confirmation_required")
            tok = chat_cfm.json()["pending_confirmation"]["confirmation_token"]

            chat_cfm2 = client.post(
                "/api/v1/chat",
                headers=cust_hdrs,
                json={
                    "tenant_id": "enaex_brasil",
                    "product_id": "masclientadmin",
                    "message": "Confirmo",
                    "confirmation_token": tok,
                },
            )
            self.assertEqual(chat_cfm2.status_code, 200, chat_cfm2.text)
            self.assertEqual(chat_cfm2.json()["status"], "answered")

            # 3. Code-change request handoff via chat
            chat_chg = client.post(
                "/api/v1/chat",
                headers=cust_hdrs,
                json={
                    "tenant_id": "enaex_brasil",
                    "product_id": "masclientadmin",
                    "message": "Necesito agregar una nueva columna de estado en el reporte de avance y modificar el codigo",
                    "channel": "web_playground",
                },
            )
            self.assertEqual(chat_chg.status_code, 200, chat_chg.text)
            self.assertEqual(chat_chg.json()["status"], "change_request_queued")
            self.assertIsNotNone(chat_chg.json()["change_request_id"])

            # 4. masclientadmin widget proxy auth (no session cookie, ignores spoofed simulated_role)
            widget_client = TestClient(client.app)  # fresh client without cookies
            w_resp = widget_client.post(
                "/api/v1/chat",
                headers={
                    "X-AgentLab-Widget-Secret": widget_secret,
                    "X-AgentLab-Tenant-Id": "enaex_brasil",
                    "X-AgentLab-Product-Id": "masclientadmin",
                    "X-AgentLab-Widget-User": "moodle_usr_42",
                },
                json={
                    "product_id": "masclientadmin",
                    "message": "Que formato requieren las matriculas masivas?",
                    "channel": "masclientadmin_widget",
                    "simulated_role": "platform_admin",  # spoof attempt MUST be ignored
                },
            )
            self.assertEqual(w_resp.status_code, 200, w_resp.text)
            w_trace = w_resp.json()["trace_id"]

            # 5. Audit Explorer: query, verify spoofed widget role stayed end_user, export JSONL & CSV, assert 405 on mutations
            _login(client, "auditor@agentlab.local", "auditor1234")
            ev_resp = client.get("/api/v1/audit/events", params={"trace_id": w_trace})
            self.assertEqual(ev_resp.status_code, 200)
            items = ev_resp.json()["items"]
            self.assertGreaterEqual(len(items), 1)
            self.assertEqual(items[0]["role"], "end_user")

            jsonl = client.get("/api/v1/audit/export", params={"format": "jsonl"})
            self.assertEqual(jsonl.status_code, 200)
            self.assertNotIn(widget_secret, jsonl.text)

            csv_exp = client.get("/api/v1/audit/export", params={"format": "csv"})
            self.assertEqual(csv_exp.status_code, 200)
            self.assertIn("event_id,timestamp,trace_id", csv_exp.text)
            self.assertNotIn(widget_secret, csv_exp.text)

            # Append-only immutability: PUT / PATCH / DELETE strictly 405
            self.assertEqual(client.put("/api/v1/audit/events").status_code, 405)
            self.assertEqual(client.patch("/api/v1/audit/events").status_code, 405)
            self.assertEqual(client.delete("/api/v1/audit/events").status_code, 405)


if __name__ == "__main__":
    unittest.main()
