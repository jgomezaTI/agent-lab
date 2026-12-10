from __future__ import annotations

from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path
import sys
import tempfile
import threading
import unittest

from backend.app.audit.structured import SqliteStructuredAuditStore
from backend.app.code_change import (
    CodeChangeBudget,
    CodeChangeEngine,
    FileEditOperation,
    LlmCallTelemetry,
    PatchProposal,
    SqliteCodeChangeStore,
    VerificationProfile,
)
from backend.app.pr_governance import (
    ChangeNotificationDispatcher,
    DevServerDeploymentService,
    DevServerVerifier,
    FrontReviewerAgent,
    FrontendCaptureResult,
    InMemoryGitHostingDouble,
    InMemoryNotificationChannel,
    PromotionGateService,
    PullRequestGovernanceService,
    SqlitePrGovernanceStore,
)
from backend.app.repo_registry import (
    ChangeIntakeRouter,
    FrontendReviewConfig,
    GitWorkspaceManager,
    ProductChangeRequestService,
    ProductRepositoryRegistryService,
    RepoActorContext,
    SqliteRepoRegistryStore,
)
from backend.app.vault import EncryptedSqliteVaultBackend, SecretVaultService, VaultActorContext
from backend.tests.unit.test_code_change_engine import _ScriptedPatchGenerator, _create_python_bare_repo
from backend.tests.unit.test_dev_server_and_front_reviewer import _StubCapturePort, _StubVisionReviewer


class TestScenario2FullE2E(unittest.TestCase):
    def test_complete_009_010_011_scenario2_end_to_end_pipeline(self) -> None:
        class _DevHandler(BaseHTTPRequestHandler):
            def log_message(self, fmt: str, *args: object) -> None:
                return

            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps({"ok": True, "branch": body["branch"], "commit_sha": "e" * 40}).encode("utf-8"))

            def do_GET(self) -> None:
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps({"status": "ok", "columns": ["fullname", "cost_center"]}).encode("utf-8"))

        srv = HTTPServer(("127.0.0.1", 0), _DevHandler)
        port = srv.server_address[1]
        thread = threading.Thread(target=srv.serve_forever, daemon=True)
        thread.start()
        try:
            with tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                trace_id = "trc_scenario2_e2e_full"
                bare = _create_python_bare_repo(root)

                audit = SqliteStructuredAuditStore(root / "audit.db")
                vault = SecretVaultService(
                    backend=EncryptedSqliteVaultBackend(db_path=root / "v.db", master_key="k" * 32, production_mode=True),
                    audit_store=audit,
                )
                vault.put_secret(
                    VaultActorContext("op_1", "enaex_brasil", "operator", trace_id),
                    secret_ref="secret://enaex_brasil/github_pat",
                    tenant_id="enaex_brasil",
                    product_id="masclientadmin",
                    provider="github",
                    secret_value="ghp_SCENARIO2_E2E_TOKEN_12345",
                )
                repo_store = SqliteRepoRegistryStore(root / "repo.db")
                cc_store = SqliteCodeChangeStore(root / "cc.db")
                pr_store = SqlitePrGovernanceStore(root / "pr.db")

                op = RepoActorContext("op_1", "enaex_brasil", "operator", trace_id, "masclientadmin")
                client = RepoActorContext("client_maria", "enaex_brasil", "end_user", trace_id, "masclientadmin")
                approver = RepoActorContext("tech_lead_carlos", "enaex_brasil", "approver", trace_id, "masclientadmin")

                # 009: Register repo + Intake + Ephemeral Workspace
                reg = ProductRepositoryRegistryService(store=repo_store, audit_store=audit, production_mode=False).register_repository(
                    op,
                    tenant_id="enaex_brasil",
                    product_id="masclientadmin",
                    repo_id="masclientadmin-main",
                    repo_url=str(bare),
                    allowed_paths=["src/**", "tests/**"],
                    vault_token_ref="secret://enaex_brasil/github_pat",
                    languages=["python", "html"],
                    verification_profile="py_e2e",
                    dev_server_base_url=f"http://127.0.0.1:{port}",
                    dev_git_pull_path="/gitPull",
                    dev_git_pull_mode="auto_http",
                    frontend_review_config=FrontendReviewConfig(
                        enabled=True,
                        frontend_file_globs=("src/**/*.html", "src/**/*.css"),
                        review_routes=("/report",),
                    ),
                )
                pcr_svc = ProductChangeRequestService(store=repo_store, audit_store=audit)
                pcr = ChangeIntakeRouter(store=repo_store, change_request_service=pcr_svc, audit_store=audit).route_request(
                    client,
                    tenant_id="enaex_brasil",
                    product_id="masclientadmin",
                    source_channel="mas_ticketera",
                    external_ticket_ref="TICK-9001",
                    message="Agregar nueva columna cost_center al reporte y mostrarla en la vista HTML",
                ).change_request
                assert pcr is not None

                ws_mgr = GitWorkspaceManager(workspace_root=root / "ws", secret_provider=vault, audit_store=audit)
                ws = ws_mgr.prepare_workspace(op, registration=reg, feature_branch=pcr.suggested_feature_branch)

                # 010: CodeChangeEngine generates backend + HTML view + unit test
                engine = CodeChangeEngine(
                    patch_generator=_ScriptedPatchGenerator(
                        lambda it, fb: PatchProposal(
                            summary="Add cost_center column + HTML table column + unit test",
                            file_edits=(
                                FileEditOperation("replace", "src/report.py", target="return ['fullname', 'progress']", content="return ['fullname', 'progress', 'cost_center']"),
                                FileEditOperation("create", "src/report_view.html", content="<table><tr><th>Cost Center</th></tr></table>\n"),
                                FileEditOperation("replace", "tests/test_report.py", target="self.assertIn('fullname', get_columns())", content="self.assertIn('fullname', get_columns())\n        self.assertIn('cost_center', get_columns())"),
                            ),
                            telemetry=(LlmCallTelemetry("patch_generator", "deepseek_v3", it, 400, 120, 0.015, 300.0),),
                        )
                    ),
                    store=cc_store,
                    audit_store=audit,
                )
                rev = engine.run(
                    op,
                    change_request=pcr,
                    registration=reg,
                    workspace=ws,
                    profile=VerificationProfile(
                        profile_id="py_e2e",
                        product_id="masclientadmin",
                        tier1_commands=(
                            (sys.executable, "-m", "py_compile", "src/report.py"),
                            (sys.executable, "-m", "unittest", "discover", "-s", "tests", "-p", "test_*.py"),
                        ),
                        tier2_runner="none",
                        require_unit_tests_changed=True,
                    ),
                    budget=CodeChangeBudget(max_iterations=2, max_cost_usd=0.25),
                )
                self.assertEqual(rev.status, "ready_for_pr")

                # 011: Deploy to dev server /gitPull + functional verify + FrontReviewer + PRs + 4-eyes master promotion + rollback
                deploy_svc = DevServerDeploymentService(
                    store=pr_store, audit_store=audit, secret_provider=vault, production_mode=False
                )
                dep = deploy_svc.deploy_feature_branch(op, registration=reg, revision=rev)
                self.assertEqual(dep.status, "deployed")

                verifier = DevServerVerifier(store=pr_store, audit_store=audit, production_mode=False)
                dvr = verifier.run_probes(
                    op, deployment=dep, probe_specs=[{"name": "report", "path": "/report", "expected_json_fields": ["cost_center"]}]
                )
                self.assertEqual(dvr.status, "passed")

                front_agent = FrontReviewerAgent(
                    store=pr_store,
                    audit_store=audit,
                    capture_port=_StubCapturePort(lambda r, vp: FrontendCaptureResult(r, vp, True, screenshot_bytes=b"\x89PNG\r\nOK")),
                    artifact_root=root / "front_shots",
                    vision_reviewer=_StubVisionReviewer(verdict="approved"),
                    production_mode=False,
                )
                fr_rep = front_agent.review(op, registration=reg, revision=rev, change_summary=pcr.summary)
                self.assertEqual(fr_rep.status, "approved")

                hosting = InMemoryGitHostingDouble()
                ch_tick = InMemoryNotificationChannel("mas_ticketera")
                notifier = ChangeNotificationDispatcher(audit_store=audit, channels={"mas_ticketera": ch_tick})
                pr_svc = PullRequestGovernanceService(git_hosting=hosting, store=pr_store, audit_store=audit, notifier=notifier)
                gate = PromotionGateService(git_hosting=hosting, store=pr_store, audit_store=audit, notifier=notifier)

                pr_test = pr_svc.publish_feature_pr(
                    op, registration=reg, change_request=pcr, revision=rev, workspace_path=Path(ws.workspace_path)
                )
                pr_svc.merge_testing_pr(op, registration=reg, change_request=pcr, pr_record=pr_test, expected_head_sha=pr_test.head_sha)
                pr_master = pr_svc.open_promotion_pr(op, registration=reg, change_request=pcr, revision=rev)
                dec, promoted = gate.approve_and_promote(
                    approver,
                    registration=reg,
                    change_request=pcr,
                    pr_record=pr_master,
                    expected_head_sha=pr_master.head_sha,
                    rationale="All dev, FrontReviewer, and CI gates green",
                )
                self.assertEqual(dec.outcome, "approved_and_merged")
                self.assertEqual(promoted.status, "merged")

                rb = pr_svc.create_rollback_pr(
                    op, registration=reg, change_request=pcr, original_pr=promoted, reason="Post-release drill rollback"
                )
                self.assertEqual(rb.target_branch, "master")
                ws_mgr.cleanup_workspace(op, ws)

                actions = {e.action for e in audit.query_events(trace_id=trace_id)}
                for expected in (
                    "vault.secret_write",
                    "repo.register",
                    "change_request.create",
                    "workspace.prepare",
                    "code_change.revision_saved",
                    "dev_server.git_pull",
                    "dev_server.verify",
                    "front_reviewer.run",
                    "pr.opened",
                    "pr.merged_testing",
                    "promotion.decision",
                    "pr.rollback_opened",
                    "notification.dispatch",
                    "workspace.cleanup",
                ):
                    self.assertIn(expected, actions)
                self.assertGreaterEqual(len(ch_tick.delivered), 4)
        finally:
            srv.shutdown()
            srv.server_close()


if __name__ == "__main__":
    unittest.main()
