from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
import sqlite3
import tempfile
import unittest

from backend.app.audit.structured import SqliteStructuredAuditStore
from backend.app.pr_governance import (
    ChangeNotificationDispatcher,
    DevServerEgressError,
    InMemoryGitHostingDouble,
    InMemoryNotificationChannel,
    PromotionDecision,
    ProtectedBranchPushError,
    SqlitePrGovernanceStore,
    validate_dev_server_egress,
)
from backend.tests.unit.test_dev_server_and_front_reviewer import _make_reg


class TestPrGovernanceSecurity(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.audit = SqliteStructuredAuditStore(self.root / "audit.db")
        self.store = SqlitePrGovernanceStore(self.root / "pr_gov.db")

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_ssrf_blocked_for_metadata_private_loopback_and_http_in_prod(self) -> None:
        for bad_url in (
            "http://169.254.169.254/latest/meta-data",
            "https://169.254.169.254/gitPull",
            "https://10.0.0.5/gitPull",
            "https://127.0.0.1/gitPull",
            "https://localhost/gitPull",
            "http://demo.masclientadmin.grupomasconsultores.cl",
            "https://user:pass@demo.masclientadmin.grupomasconsultores.cl",
        ):
            with self.assertRaises(DevServerEgressError, msg=f"Expected SSRF block for {bad_url}"):
                validate_dev_server_egress(bad_url, production_mode=True)

        # Metadata IP blocked even in non-production mode
        with self.assertRaises(DevServerEgressError):
            validate_dev_server_egress("http://169.254.169.254/latest/meta-data", production_mode=False)

    def test_protected_push_and_force_push_blocked_before_network(self) -> None:
        hosting = InMemoryGitHostingDouble()
        reg = _make_reg("https://demo.masclientadmin.grupomasconsultores.cl")
        for protected in ("master", "main", "testing"):
            with self.assertRaises(ProtectedBranchPushError):
                hosting.push_feature_branch(registration=reg, workspace_path=self.root, feature_branch=protected)
        with self.assertRaises(ProtectedBranchPushError):
            hosting.push_feature_branch(registration=reg, workspace_path=self.root, feature_branch="feat-ok", force=True)

    def test_promotion_decisions_sqlite_table_is_strictly_append_only(self) -> None:
        dec = PromotionDecision(
            decision_id="pmd_0123456789abcdef",
            pr_record_id="prr_0123456789abcdef",
            tenant_id="enaex_brasil",
            product_id="masclientadmin",
            target_branch="master",
            approver_id="lead_1",
            requester_id="req_1",
            author_id="req_1",
            expected_head_sha="a" * 40,
            observed_head_sha="a" * 40,
            outcome="approved_and_merged",
            rationale="Verified",
            trace_id="trc_immut",
            decided_at=datetime.now(timezone.utc).isoformat(),
        )
        self.store.append_promotion_decision(dec)
        conn = sqlite3.connect(str(self.root / "pr_gov.db"))
        try:
            with self.assertRaises(sqlite3.IntegrityError):
                conn.execute("UPDATE promotion_decisions SET outcome = 'tampered' WHERE decision_id = ?", (dec.decision_id,))
            with self.assertRaises(sqlite3.IntegrityError):
                conn.execute("DELETE FROM promotion_decisions WHERE decision_id = ?", (dec.decision_id,))
        finally:
            conn.close()

    def test_notifications_redact_inline_secrets_and_pii(self) -> None:
        ch = InMemoryNotificationChannel("slack")
        dispatcher = ChangeNotificationDispatcher(audit_store=self.audit, channels={"slack": ch})
        raw_secret = "ghp_SHOULD_NOT_LEAK_IN_SLACK_987654"
        notif = dispatcher.notify(
            channel="slack",
            event_type="pr_opened",
            tenant_id="enaex_brasil",
            product_id="masclientadmin",
            request_id="pcr_0123456789abcdef",
            trace_id="trc_ntf_red",
            actor_id="op_1",
            role="operator",
            summary=f"PR opened using {raw_secret} for user@example.com",
        )
        self.assertNotIn(raw_secret, notif.summary)
        self.assertNotIn("user@example.com", notif.summary)
        self.assertNotIn(raw_secret, self.audit.export_jsonl(trace_id="trc_ntf_red"))


if __name__ == "__main__":
    unittest.main()
