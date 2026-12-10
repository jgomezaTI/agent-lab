from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
import subprocess
import tempfile
import unittest

from backend.app.audit.structured import SqliteStructuredAuditStore
from backend.app.pr_governance import (
    ChangeNotificationDispatcher,
    DevServerVerificationReport,
    FrontReviewReport,
    FunctionalProbeCheck,
    GitHubAuthError,
    InMemoryGitHostingDouble,
    InMemoryNotificationChannel,
    MergeConflictError,
    PrPermissionError,
    PromotionGateError,
    PromotionGateService,
    PullRequestGovernanceService,
    SqlitePrGovernanceStore,
    ToctouConflictError,
)
from backend.app.repo_registry import ProductChangeRequest, RepoActorContext
from backend.tests.unit.test_dev_server_and_front_reviewer import _make_reg, _make_revision


def _make_pcr(requested_by: str = "req_user_1") -> ProductChangeRequest:
    now = datetime.now(timezone.utc).isoformat()
    return ProductChangeRequest(
        request_id="pcr_0123456789abcdef",
        trace_id="trc_pr_gov_01",
        tenant_id="enaex_brasil",
        product_id="masclientadmin",
        repo_id="masclientadmin-main",
        requested_by=requested_by,
        source_channel="mas_ticketera",
        external_ticket_ref="TICK-3001",
        summary="Agregar columna Centro de Costo al reporte",
        description="Agregar columna Centro de Costo en PHP y vista Mustache",
        target_branch_base="testing",
        suggested_feature_branch="feat-col-rut",
        affected_area_hint="fullstack",
        routing_rationale="Code change required",
        status="in_progress",
        version_token="vtok_pcr_1234",
        created_at=now,
        updated_at=now,
    )


class TestPrGovernanceAndPromotion(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.audit = SqliteStructuredAuditStore(self.root / "audit.db")
        self.store = SqlitePrGovernanceStore(self.root / "pr_gov.db")
        self.hosting = InMemoryGitHostingDouble()
        self.ticketera_ch = InMemoryNotificationChannel("mas_ticketera")
        self.notifier = ChangeNotificationDispatcher(
            audit_store=self.audit,
            channels={"mas_ticketera": self.ticketera_ch},
        )
        self.pr_svc = PullRequestGovernanceService(
            git_hosting=self.hosting,
            store=self.store,
            audit_store=self.audit,
            notifier=self.notifier,
        )
        self.gate = PromotionGateService(
            git_hosting=self.hosting,
            store=self.store,
            audit_store=self.audit,
            notifier=self.notifier,
        )
        self.reg = _make_reg("https://demo.masclientadmin.grupomasconsultores.cl")
        self.pcr = _make_pcr(requested_by="req_user_1")
        self.rev = _make_revision(changed_files=("templates/report_table.mustache", "classes/report.php"))
        self.op = RepoActorContext("op_1", "enaex_brasil", "operator", "trc_pr_gov_01", "masclientadmin")
        self.approver = RepoActorContext("lead_approver_2", "enaex_brasil", "approver", "trc_pr_gov_01", "masclientadmin")

        # Seed passing dev verification and approved FrontReviewer
        self.store.save_verification(
            DevServerVerificationReport(
                verification_id="dvr_0123456789abcdef",
                deployment_id="dep_0123456789abcdef",
                request_id=self.pcr.request_id,
                revision_id=self.rev.revision_id,
                trace_id="trc_pr_gov_01",
                dev_server_base_url="https://demo.masclientadmin.grupomasconsultores.cl",
                checks=(FunctionalProbeCheck("report", "/api/report", 200, True, "ok"),),
                status="passed",
                executed_at=datetime.now(timezone.utc).isoformat(),
            ),
            tenant_id="enaex_brasil",
        )
        self.store.save_front_review(
            FrontReviewReport(
                front_review_id="frv_0123456789abcdef",
                request_id=self.pcr.request_id,
                revision_id=self.rev.revision_id,
                trace_id="trc_pr_gov_01",
                tenant_id="enaex_brasil",
                product_id="masclientadmin",
                status="approved",
                vision_mode="multimodal_llm",
                matched_frontend_files=("templates/report_table.mustache",),
                routes_checked=("/local/masclientadmin/report.php",),
                console_errors=(),
                failed_network_requests=(),
                layout_findings=(),
                screenshot_artifacts=(),
                summary="New column renders cleanly",
                cost_usd=0.008,
                executed_at=datetime.now(timezone.utc).isoformat(),
            )
        )

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_feature_pr_forensic_manifest_testing_merge_and_master_promotion_gates(self) -> None:
        pr_test = self.pr_svc.publish_feature_pr(
            self.op,
            registration=self.reg,
            change_request=self.pcr,
            revision=self.rev,
            workspace_path=self.root,
        )
        self.assertEqual(pr_test.target_branch, "testing")
        self.assertIn(self.rev.diff_digest, pr_test.governance_body)
        self.assertIn(self.rev.base_commit_sha, pr_test.governance_body)
        self.assertIn("FrontReviewer", pr_test.governance_body)
        self.assertEqual(self.ticketera_ch.delivered[-1].event_type, "pr_opened")

        # Cross-branch approval reuse blocked (cannot pass a testing PR into PromotionGateService)
        with self.assertRaises(PromotionGateError):
            self.gate.approve_and_promote(
                self.approver,
                registration=self.reg,
                change_request=self.pcr,
                pr_record=pr_test,
                expected_head_sha=pr_test.head_sha,
                rationale="Trying to reuse testing PR",
            )

        merged_test = self.pr_svc.merge_testing_pr(
            self.op,
            registration=self.reg,
            change_request=self.pcr,
            pr_record=pr_test,
            expected_head_sha=pr_test.head_sha,
        )
        self.assertEqual(merged_test.status, "merged")

        # Open promotion PR testing -> master
        pr_master = self.pr_svc.open_promotion_pr(
            self.op, registration=self.reg, change_request=self.pcr, revision=self.rev
        )
        self.assertEqual(pr_master.source_branch, "testing")
        self.assertEqual(pr_master.target_branch, "master")

        # 1. Self-approval (4-eyes violation) rejected with 403 PrPermissionError
        self_approver = RepoActorContext("req_user_1", "enaex_brasil", "approver", "trc_pr_gov_01", "masclientadmin")
        with self.assertRaises(PrPermissionError):
            self.gate.approve_and_promote(
                self_approver,
                registration=self.reg,
                change_request=self.pcr,
                pr_record=pr_master,
                expected_head_sha=pr_master.head_sha,
                rationale="Self-approving my own request",
            )

        # 2. Failing CI blocks promotion
        self.hosting.set_pr_ci_status(pr_master.pr_number, "failed")
        with self.assertRaises(PromotionGateError):
            self.gate.approve_and_promote(
                self.approver,
                registration=self.reg,
                change_request=self.pcr,
                pr_record=pr_master,
                expected_head_sha=pr_master.head_sha,
                rationale="Promoting while CI red",
            )
        self.hosting.set_pr_ci_status(pr_master.pr_number, "passed")

        # 3. Merge conflict raises MergeConflictError
        self.hosting.set_pr_mergeable(pr_master.pr_number, False)
        with self.assertRaises(MergeConflictError):
            self.gate.approve_and_promote(
                self.approver,
                registration=self.reg,
                change_request=self.pcr,
                pr_record=pr_master,
                expected_head_sha=pr_master.head_sha,
                rationale="Conflict check",
            )
        self.hosting.set_pr_mergeable(pr_master.pr_number, True)

        # 4. Anti-TOCTOU: new commit arrives after approver inspected old head_sha
        stale_sha = pr_master.head_sha
        new_live_sha = self.hosting.simulate_new_commit_on_pr(pr_master.pr_number)
        with self.assertRaises(ToctouConflictError):
            self.gate.approve_and_promote(
                self.approver,
                registration=self.reg,
                change_request=self.pcr,
                pr_record=pr_master,
                expected_head_sha=stale_sha,
                rationale="Reviewed previous SHA",
            )
        decisions = self.store.list_promotion_decisions(pr_record_id=pr_master.pr_record_id, tenant_id="enaex_brasil")
        self.assertIn("invalidated_toctou", [d.outcome for d in decisions])

        # 5. Re-approving with exact new live head_sha succeeds cleanly
        dec, promoted = self.gate.approve_and_promote(
            self.approver,
            registration=self.reg,
            change_request=self.pcr,
            pr_record=pr_master,
            expected_head_sha=new_live_sha,
            rationale="Verified new head SHA and dev/FrontReviewer evidence",
        )
        self.assertEqual(dec.outcome, "approved_and_merged")
        self.assertEqual(promoted.status, "merged")
        self.assertIsNotNone(promoted.merge_commit_sha)
        self.assertEqual(self.ticketera_ch.delivered[-1].event_type, "promoted_to_master")

        # 6. Governed rollback via git revert PR (0 force-pushes) + notification
        rb = self.pr_svc.create_rollback_pr(
            self.op,
            registration=self.reg,
            change_request=self.pcr,
            original_pr=promoted,
            reason="Unexpected slow query observed post-deploy",
        )
        self.assertEqual(rb.target_branch, "master")
        self.assertEqual(rb.reverted_commit_sha, promoted.merge_commit_sha)
        self.assertTrue(rb.rollback_branch.startswith("revert/"))
        self.assertEqual(self.hosting.force_push_attempts, 0)
        self.assertEqual(self.ticketera_ch.delivered[-1].event_type, "rolled_back")

    def test_real_local_git_revert_and_expired_github_token_handling(self) -> None:
        # Real local git repo verifying non-destructive git revert --no-edit
        repo_dir = self.root / "real_git"
        repo_dir.mkdir()
        subprocess.run(["git", "init", "-b", "master"], cwd=repo_dir, check=True, capture_output=True)
        subprocess.run(["git", "config", "user.email", "ci@agentlab.local"], cwd=repo_dir, check=True)
        subprocess.run(["git", "config", "user.name", "AgentLab CI"], cwd=repo_dir, check=True)
        (repo_dir / "report.php").write_text("v1\n", encoding="utf-8")
        subprocess.run(["git", "add", "."], cwd=repo_dir, check=True)
        subprocess.run(["git", "commit", "-m", "v1"], cwd=repo_dir, check=True, capture_output=True)
        (repo_dir / "report.php").write_text("v2_bad\n", encoding="utf-8")
        subprocess.run(["git", "add", "."], cwd=repo_dir, check=True)
        subprocess.run(["git", "commit", "-m", "v2_bad"], cwd=repo_dir, check=True, capture_output=True)
        bad_sha = subprocess.run(
            ["git", "rev-parse", "HEAD"], cwd=repo_dir, check=True, capture_output=True, text=True
        ).stdout.strip()

        rb_sha = self.hosting.create_revert_branch(
            registration=self.reg,
            target_branch="master",
            merge_commit_sha=bad_sha,
            rollback_branch="revert/v2-bad-test",
            local_workspace_path=repo_dir,
        )
        self.assertEqual(len(rb_sha), 40)
        self.assertEqual((repo_dir / "report.php").read_text(encoding="utf-8"), "v1\n")

        # Expired GitHub token raises GitHubAuthError cleanly and emits failed audit
        self.hosting.auth_expired = True
        with self.assertRaises(GitHubAuthError):
            self.pr_svc.publish_feature_pr(
                self.op,
                registration=self.reg,
                change_request=self.pcr,
                revision=self.rev,
                workspace_path=self.root,
            )

    def test_reject_promotion_records_immutable_decision_closes_pr_and_notifies(self) -> None:
        pr_master = self.pr_svc.open_promotion_pr(
            self.op, registration=self.reg, change_request=self.pcr, revision=self.rev
        )
        # Non-approver denied
        with self.assertRaises(PrPermissionError):
            self.gate.reject_promotion(
                self.op,
                registration=self.reg,
                change_request=self.pcr,
                pr_record=pr_master,
                rationale="Not allowed as operator",
            )
        dec, closed_pr = self.gate.reject_promotion(
            self.approver,
            registration=self.reg,
            change_request=self.pcr,
            pr_record=pr_master,
            rationale="Business requested different column label before release",
        )
        self.assertEqual(dec.outcome, "rejected")
        self.assertEqual(closed_pr.status, "closed")
        self.assertEqual(self.ticketera_ch.delivered[-1].event_type, "promotion_rejected")
        events = self.audit.query_events(trace_id="trc_pr_gov_01", action="promotion.decision")
        self.assertTrue(any(e.resource_id == dec.decision_id for e in events))


if __name__ == "__main__":
    unittest.main()
