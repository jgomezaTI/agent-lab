from __future__ import annotations

from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path
import tempfile
import threading
import unittest

from backend.app.audit.structured import SqliteStructuredAuditStore
from backend.app.code_change.models import CodeChangeRevision, DiffGuardResult
from backend.app.pr_governance import (
    DevServerDeploymentService,
    DevServerEgressError,
    DevServerVerifier,
    FrontReviewerAgent,
    FrontendCaptureResult,
    PrPermissionError,
    ProtectedBranchPushError,
    SqlitePrGovernanceStore,
    assert_push_allowed,
)
from backend.app.repo_registry import FrontendReviewConfig, ProductRepositoryRegistration, RepoActorContext
from backend.app.vault import EncryptedSqliteVaultBackend, SecretVaultService, VaultActorContext


def _make_reg(dev_url: str, *, mode: str = "auto_http") -> ProductRepositoryRegistration:
    now = datetime.now(timezone.utc).isoformat()
    return ProductRepositoryRegistration(
        repo_id="masclientadmin-main",
        tenant_id="enaex_brasil",
        product_id="masclientadmin",
        repo_url="https://github.com/MAS-Consultores/masclientadmin.git",
        production_branch="master",
        testing_branch="testing",
        protected_branches=("master", "testing", "main"),
        allowed_paths=("classes/**", "templates/**"),
        forbidden_paths=(".git/**", "config.php"),
        vault_token_ref="secret://enaex_brasil/github_pat",
        languages=("php", "mustache"),
        verification_profile="php_lint",
        version_token="vtok_12345678",
        status="active",
        created_at=now,
        updated_at=now,
        dev_server_base_url=dev_url,
        dev_git_pull_path="/gitPull",
        dev_git_pull_mode=mode,
        dev_auth_secret_ref="secret://enaex_brasil/dev_pull_token",
        frontend_review_config=FrontendReviewConfig(
            enabled=True,
            frontend_file_globs=("templates/**", "**/*.tsx", "**/*.css"),
            review_routes=("/local/masclientadmin/report.php",),
        ),
    )


def _make_revision(*, changed_files: tuple[str, ...], feature_branch: str = "feat-col-rut") -> CodeChangeRevision:
    return CodeChangeRevision(
        revision_id="rev_0123456789abcdef",
        request_id="pcr_0123456789abcdef",
        trace_id="trc_dev_front_01",
        tenant_id="enaex_brasil",
        product_id="masclientadmin",
        repo_id="masclientadmin-main",
        feature_branch=feature_branch,
        revision_number=1,
        base_commit_sha="a" * 40,
        diff_digest="sha256:" + ("b" * 64),
        unified_diff="diff --git a/templates/t.mustache b/templates/t.mustache\n+<th>RUT</th>\n",
        changed_files=changed_files,
        changed_lines=3,
        diff_guard=DiffGuardResult(True, False, changed_files, 3, ()),
        tier1_report=None,
        tier2_report=None,
        review_reports=(),
        llm_telemetry=(),
        total_cost_usd=0.015,
        status="ready_for_pr",
        escalation_reason=None,
        created_at=datetime.now(timezone.utc).isoformat(),
    )


class _StubCapturePort:
    def __init__(self, result_factory) -> None:
        self._factory = result_factory
        self.calls: list[tuple[str, str, str]] = []

    def capture(self, *, base_url: str, route: str, viewport: str, auth_secret_ref=None, tenant_id=None) -> FrontendCaptureResult:
        self.calls.append((base_url, route, viewport))
        return self._factory(route, viewport)


class _StubVisionReviewer:
    def __init__(self, verdict: str = "approved", findings: tuple[str, ...] = (), summary: str = "Visual layout clean") -> None:
        self._verdict = verdict
        self._findings = findings
        self._summary = summary

    def evaluate_visuals(self, *, change_summary, captures, artifacts):
        return self._verdict, self._findings, self._summary, 0.008


class TestDevServerAndFrontReviewer(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.audit = SqliteStructuredAuditStore(self.root / "audit.db")
        self.store = SqlitePrGovernanceStore(self.root / "pr_gov.db")
        self.vault = SecretVaultService(
            backend=EncryptedSqliteVaultBackend(db_path=self.root / "vault.db", master_key="k" * 32, production_mode=True),
            audit_store=self.audit,
        )
        self.vault.put_secret(
            VaultActorContext("op_1", "enaex_brasil", "operator", "trc_dev_front_01"),
            secret_ref="secret://enaex_brasil/dev_pull_token",
            tenant_id="enaex_brasil",
            product_id="masclientadmin",
            provider="dev_server",
            secret_value="dev_pull_secret_987654",
        )
        self.op = RepoActorContext("op_1", "enaex_brasil", "operator", "trc_dev_front_01", "masclientadmin")

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_protected_branch_push_and_force_push_blocked(self) -> None:
        for branch in ("master", "main", "testing", "MASTER", "Testing"):
            with self.assertRaises(ProtectedBranchPushError):
                assert_push_allowed(branch, protected_branches=("master", "testing"))
        with self.assertRaises(ProtectedBranchPushError):
            assert_push_allowed("feat-normal-name", force=True)
        self.assertEqual(assert_push_allowed("mi-feature-libre-123"), "mi-feature-libre-123")

    def test_dev_server_git_pull_auto_manual_and_functional_probes(self) -> None:
        pulled_branches: list[str] = []
        probe_mode = {"fail_report": False}

        class _DevServerHandler(BaseHTTPRequestHandler):
            def log_message(self, fmt: str, *args: object) -> None:
                return

            def do_POST(self) -> None:
                if self.path == "/gitPull":
                    length = int(self.headers.get("Content-Length", "0"))
                    body = json.loads(self.rfile.read(length).decode("utf-8"))
                    pulled_branches.append(body["branch"])
                    resp = json.dumps({"ok": True, "branch": body["branch"], "commit_sha": "c" * 40}).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.end_headers()
                    self.wfile.write(resp)
                    return
                self.send_response(404)
                self.end_headers()

            def do_GET(self) -> None:
                if self.path == "/health":
                    self.send_response(200)
                    self.end_headers()
                    self.wfile.write(b'{"status":"ok"}')
                    return
                if self.path == "/api/report":
                    if probe_mode["fail_report"]:
                        self.send_response(500)
                        self.end_headers()
                        self.wfile.write(b"Fatal error")
                    else:
                        self.send_response(200)
                        self.send_header("Content-Type", "application/json")
                        self.end_headers()
                        self.wfile.write(json.dumps({"columns": ["fullname", "cost_center"]}).encode("utf-8"))
                    return
                self.send_response(404)
                self.end_headers()

        srv = HTTPServer(("127.0.0.1", 0), _DevServerHandler)
        port = srv.server_address[1]
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            dev_url = f"http://127.0.0.1:{port}"
            reg_auto = _make_reg(dev_url, mode="auto_http")
            rev = _make_revision(changed_files=("classes/report.php",))

            # production_mode=True blocks plain HTTP / loopback SSRF
            deploy_prod = DevServerDeploymentService(
                store=self.store, audit_store=self.audit, secret_provider=self.vault, production_mode=True
            )
            with self.assertRaises(DevServerEgressError):
                deploy_prod.deploy_feature_branch(self.op, registration=reg_auto, revision=rev)

            # auto_http succeeds against local dev server double
            deploy_dev = DevServerDeploymentService(
                store=self.store, audit_store=self.audit, secret_provider=self.vault, production_mode=False
            )
            dep = deploy_dev.deploy_feature_branch(self.op, registration=reg_auto, revision=rev)
            self.assertEqual(dep.status, "deployed")
            self.assertEqual(dep.deployed_commit_sha, "c" * 40)
            self.assertEqual(pulled_branches, ["feat-col-rut"])

            # Functional probes pass when expected JSON field is present, fail on 500 or missing field
            verifier = DevServerVerifier(store=self.store, audit_store=self.audit, production_mode=False)
            ok_rep = verifier.run_probes(
                self.op,
                deployment=dep,
                probe_specs=[
                    {"name": "health", "path": "/health"},
                    {"name": "report_schema", "path": "/api/report", "expected_json_fields": ["cost_center"]},
                ],
            )
            self.assertEqual(ok_rep.status, "passed")

            miss_rep = verifier.run_probes(
                self.op,
                deployment=dep,
                probe_specs=[{"name": "missing_field", "path": "/api/report", "expected_json_fields": ["nonexistent_col"]}],
            )
            self.assertEqual(miss_rep.status, "failed")

            probe_mode["fail_report"] = True
            err_rep = verifier.run_probes(
                self.op,
                deployment=dep,
                probe_specs=[{"name": "http500", "path": "/api/report"}],
            )
            self.assertEqual(err_rep.status, "failed")

            # manual_assisted mode returns link and transitions to deployed upon human confirmation
            dep_man = deploy_dev.deploy_feature_branch(
                self.op, registration=_make_reg(dev_url, mode="manual_assisted"), revision=rev
            )
            self.assertEqual(dep_man.status, "awaiting_manual_pull")
            self.assertIn("/gitPull", dep_man.git_pull_url)
            confirmed = deploy_dev.confirm_manual_deployment(
                self.op, deployment_id=dep_man.deployment_id, tenant_id="enaex_brasil", deployed_commit_sha="d" * 40
            )
            self.assertEqual(confirmed.status, "deployed")
        finally:
            srv.shutdown()
            srv.server_close()

    def test_front_reviewer_backend_skip_frontend_multimodal_fallback_and_errors(self) -> None:
        reg = _make_reg("https://demo.masclientadmin.grupomasconsultores.cl")
        png_stub = b"\x89PNG\r\n\x1a\nFAKE_SCREENSHOT_BYTES"

        # 1. Backend-only diff -> skipped_not_applicable ($0, 0 browser calls)
        stub_cap = _StubCapturePort(lambda r, vp: FrontendCaptureResult(r, vp, True, screenshot_bytes=png_stub))
        agent_mm = FrontReviewerAgent(
            store=self.store,
            audit_store=self.audit,
            capture_port=stub_cap,
            artifact_root=self.root / "front_artifacts",
            vision_reviewer=_StubVisionReviewer(verdict="approved"),
            production_mode=True,
        )
        backend_rev = _make_revision(changed_files=("classes/report/service.php",))
        skip_rep = agent_mm.review(self.op, registration=reg, revision=backend_rev, change_summary="Backend query tweak")
        self.assertEqual(skip_rep.status, "skipped_not_applicable")
        self.assertEqual(skip_rep.vision_mode, "not_applicable")
        self.assertEqual(skip_rep.cost_usd, 0.0)
        self.assertEqual(stub_cap.calls, [])

        # 2. Frontend diff (mustache template) -> multimodal approved + screenshot saved
        front_rev = _make_revision(changed_files=("templates/report_table.mustache", "classes/report.php"))
        ok_rep = agent_mm.review(
            self.op,
            registration=reg,
            revision=front_rev,
            change_summary="Add Cost Center column to report table",
            viewports=("desktop", "mobile"),
        )
        self.assertEqual(ok_rep.status, "approved")
        self.assertEqual(ok_rep.vision_mode, "multimodal_llm")
        self.assertEqual(len(ok_rep.screenshot_artifacts), 2)
        self.assertTrue(Path(ok_rep.screenshot_artifacts[0].artifact_path).exists())

        # 3. JS console error or HTTP 500 asset -> fails closed even if vision says approved
        err_cap = _StubCapturePort(
            lambda r, vp: FrontendCaptureResult(
                r,
                vp,
                True,
                console_errors=("Uncaught TypeError: Cannot read properties of undefined",),
                failed_network_requests=("HTTP 500 https://demo.masclientadmin.grupomasconsultores.cl/api/table",),
                screenshot_bytes=png_stub,
            )
        )
        agent_err = FrontReviewerAgent(
            store=self.store,
            audit_store=self.audit,
            capture_port=err_cap,
            artifact_root=self.root / "front_artifacts",
            vision_reviewer=_StubVisionReviewer(verdict="approved"),
            production_mode=True,
        )
        fail_rep = agent_err.review(self.op, registration=reg, revision=front_rev, change_summary="Add column")
        self.assertEqual(fail_rep.status, "failed")
        self.assertEqual(len(fail_rep.console_errors), 1)

        # 4. Non-vision LLM fallback -> explicit dom_only_fallback
        agent_fallback = FrontReviewerAgent(
            store=self.store,
            audit_store=self.audit,
            capture_port=stub_cap,
            artifact_root=self.root / "front_artifacts",
            vision_reviewer=None,
            production_mode=True,
        )
        fb_rep = agent_fallback.review(self.op, registration=reg, revision=front_rev, change_summary="Add column")
        self.assertEqual(fb_rep.status, "approved")
        self.assertEqual(fb_rep.vision_mode, "dom_only_fallback")
        self.assertEqual(fb_rep.cost_usd, 0.0)

        # 5. Capture failure / login timeout -> capture_error fail-closed
        timeout_cap = _StubCapturePort(lambda r, vp: FrontendCaptureResult(r, vp, False, error_message="Login timeout"))
        agent_to = FrontReviewerAgent(
            store=self.store,
            audit_store=self.audit,
            capture_port=timeout_cap,
            artifact_root=self.root / "front_artifacts",
            vision_reviewer=None,
            production_mode=True,
        )
        to_rep = agent_to.review(self.op, registration=reg, revision=front_rev, change_summary="Add column")
        self.assertEqual(to_rep.status, "capture_error")

        # 6. CV-02: RBAC denial on FrontReviewer & missing dev_server_base_url capture_error audited
        end_user = RepoActorContext("u1", "enaex_brasil", "end_user", "trc_fr_deny", "masclientadmin")
        with self.assertRaises(PrPermissionError):
            agent_mm.review(end_user, registration=reg, revision=front_rev, change_summary="Unauthorized")
        self.assertEqual(len(self.audit.query_events(trace_id="trc_fr_deny", outcome="denied")), 1)

        reg_no_dev = _make_reg("")
        reg_no_dev = ProductRepositoryRegistration(**{**reg_no_dev.__dict__, "dev_server_base_url": None})
        no_dev_op = RepoActorContext("op_1", "enaex_brasil", "operator", "trc_no_dev_url", "masclientadmin")
        no_dev_rep = agent_mm.review(no_dev_op, registration=reg_no_dev, revision=front_rev, change_summary="Missing dev")
        self.assertEqual(no_dev_rep.status, "capture_error")
        self.assertEqual(len(self.audit.query_events(trace_id="trc_no_dev_url", action="front_reviewer.run")), 1)


if __name__ == "__main__":
    unittest.main()
