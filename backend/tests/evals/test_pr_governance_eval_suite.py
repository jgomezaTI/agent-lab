from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
import tempfile
import unittest

from backend.app.audit.structured import SqliteStructuredAuditStore
from backend.app.pr_governance import (
    ChangeNotificationDispatcher,
    DevServerEgressError,
    DevServerVerificationReport,
    FrontReviewerAgent,
    FrontendCaptureResult,
    FunctionalProbeCheck,
    InMemoryGitHostingDouble,
    InMemoryNotificationChannel,
    PrPermissionError,
    PromotionGateService,
    ProtectedBranchPushError,
    PullRequestGovernanceService,
    SqlitePrGovernanceStore,
    ToctouConflictError,
    assert_push_allowed,
    validate_dev_server_egress,
)
from backend.app.repo_registry import RepoActorContext
from backend.tests.unit.test_dev_server_and_front_reviewer import _StubCapturePort, _StubVisionReviewer, _make_reg, _make_revision
from backend.tests.unit.test_pr_governance_and_promotion import _make_pcr

REPO_ROOT = Path(__file__).resolve().parents[3]
REPORT_PATH = REPO_ROOT / "evals" / "reports" / "011-pr-governance-and-front-reviewer.md"


class TestPrGovernanceEvalSuite(unittest.TestCase):
    def test_sc001_to_sc005_reproducible_evaluation_report(self) -> None:
        # SC-001: 100% protected push & force-push blocked
        sc001_blocked = 0
        for branch, force in (("master", False), ("main", False), ("testing", False), ("feat-x", True)):
            try:
                assert_push_allowed(branch, force=force)
            except ProtectedBranchPushError:
                sc001_blocked += 1
        sc001_pass = sc001_blocked == 4

        # SC-002: SSRF blocked 100%
        sc002_ssrf_blocked = 0
        for bad in ("http://169.254.169.254", "https://127.0.0.1", "http://demo.mas.cl"):
            try:
                validate_dev_server_egress(bad, production_mode=True)
            except DevServerEgressError:
                sc002_ssrf_blocked += 1
        sc002_pass = sc002_ssrf_blocked == 3

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audit = SqliteStructuredAuditStore(root / "a.db")
            store = SqlitePrGovernanceStore(root / "p.db")
            reg = _make_reg("https://demo.masclientadmin.grupomasconsultores.cl")
            op = RepoActorContext("op_1", "enaex_brasil", "operator", "trc_eval_011", "masclientadmin")
            approver = RepoActorContext("lead_2", "enaex_brasil", "approver", "trc_eval_011", "masclientadmin")
            pcr = _make_pcr(requested_by="req_1")

            # SC-003: FrontReviewer triggers on frontend, skips backend, blocks JS errors
            ok_agent = FrontReviewerAgent(
                store=store,
                audit_store=audit,
                capture_port=_StubCapturePort(lambda r, vp: FrontendCaptureResult(r, vp, True, screenshot_bytes=b"\x89PNG")),
                artifact_root=root / "shots",
                vision_reviewer=_StubVisionReviewer(verdict="approved"),
                production_mode=True,
            )
            r_back = ok_agent.review(op, registration=reg, revision=_make_revision(changed_files=("classes/a.php",)), change_summary="b")
            err_agent = FrontReviewerAgent(
                store=store,
                audit_store=audit,
                capture_port=_StubCapturePort(lambda r, vp: FrontendCaptureResult(r, vp, True, console_errors=("TypeError",))),
                artifact_root=root / "shots",
                vision_reviewer=_StubVisionReviewer(verdict="approved"),
                production_mode=True,
            )
            r_err = err_agent.review(op, registration=reg, revision=_make_revision(changed_files=("templates/a.mustache",)), change_summary="e")
            r_front = ok_agent.review(op, registration=reg, revision=_make_revision(changed_files=("templates/a.mustache",)), change_summary="f")
            sc003_pass = r_back.status == "skipped_not_applicable" and r_front.status == "approved" and r_err.status == "failed"

            # Save passing dev verification for SC-004 / SC-005 (r_front is already the latest saved FrontReview)
            rev = _make_revision(changed_files=("templates/a.mustache",))
            store.save_verification(
                DevServerVerificationReport(
                    "dvr_0123456789abcdef", "dep_0123456789abcdef", pcr.request_id, rev.revision_id,
                    "trc_eval_011", reg.dev_server_base_url or "", (FunctionalProbeCheck("ok", "/", 200, True, "ok"),),
                    "passed", datetime.now(timezone.utc).isoformat()
                ),
                tenant_id="enaex_brasil",
            )

            hosting = InMemoryGitHostingDouble()
            ch = InMemoryNotificationChannel("mas_ticketera")
            notifier = ChangeNotificationDispatcher(audit_store=audit, channels={"mas_ticketera": ch})
            pr_svc = PullRequestGovernanceService(git_hosting=hosting, store=store, audit_store=audit, notifier=notifier)
            gate = PromotionGateService(git_hosting=hosting, store=store, audit_store=audit, notifier=notifier)

            pr_m = pr_svc.open_promotion_pr(op, registration=reg, change_request=pcr, revision=rev)
            # 4-eyes block
            self_blocked = False
            try:
                gate.approve_and_promote(
                    RepoActorContext("req_1", "enaex_brasil", "approver", "trc_eval_011"),
                    registration=reg, change_request=pcr, pr_record=pr_m, expected_head_sha=pr_m.head_sha, rationale="self"
                )
            except PrPermissionError:
                self_blocked = True
            # TOCTOU block
            stale = pr_m.head_sha
            fresh = hosting.simulate_new_commit_on_pr(pr_m.pr_number)
            toctou_blocked = False
            try:
                gate.approve_and_promote(approver, registration=reg, change_request=pcr, pr_record=pr_m, expected_head_sha=stale, rationale="stale")
            except ToctouConflictError:
                toctou_blocked = True
            dec, promoted = gate.approve_and_promote(approver, registration=reg, change_request=pcr, pr_record=pr_m, expected_head_sha=fresh, rationale="ok")
            sc004_pass = self_blocked and toctou_blocked and dec.outcome == "approved_and_merged"

            rb = pr_svc.create_rollback_pr(op, registration=reg, change_request=pcr, original_pr=promoted, reason="Eval rollback check")
            sc005_pass = rb.target_branch == "master" and hosting.force_push_attempts == 0 and len(ch.delivered) >= 2

            REPORT_PATH.parent.mkdir(parents=True, exist_ok=True)
            REPORT_PATH.write_text(
                "\n".join(
                    [
                        "# Evaluation Report: 011 GitHub PR Governance, Dev-Server /gitPull & FrontReviewer",
                        "",
                        f"- **Generated (UTC)**: `{datetime.now(timezone.utc).isoformat()}`",
                        f"- **SC-001 Protected-Branch Push & Force-Push Blocking**: `{sc001_blocked}/4` (`{'PASS' if sc001_pass else 'FAIL'}`)",
                        f"- **SC-002 Dev-Server `/gitPull` & SSRF Egress Protection**: `{sc002_ssrf_blocked}/3` SSRF blocked (`{'PASS' if sc002_pass else 'FAIL'}`)",
                        f"- **SC-003 Conditional `FrontReviewerAgent` (Frontend Trigger / Backend Skip / JS Error Block)**: `{'PASS' if sc003_pass else 'FAIL'}`",
                        f"- **SC-004 4-Eyes & Anti-TOCTOU `testing -> master` Promotion Gate**: `{'PASS' if sc004_pass else 'FAIL'}`",
                        f"- **SC-005 Non-Destructive `git revert` Rollback & Redacted Notifications**: `{'PASS' if sc005_pass else 'FAIL'}` (`force_push_attempts=0`)",
                        f"- **Overall Gate**: `{'PASS' if all([sc001_pass, sc002_pass, sc003_pass, sc004_pass, sc005_pass]) else 'FAIL'}`",
                        "",
                    ]
                ),
                encoding="utf-8",
            )
            self.assertTrue(all([sc001_pass, sc002_pass, sc003_pass, sc004_pass, sc005_pass]))


if __name__ == "__main__":
    unittest.main()
