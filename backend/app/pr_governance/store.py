from __future__ import annotations

from contextlib import contextmanager
import json
from pathlib import Path
import sqlite3
import threading
from typing import Iterator

from .models import (
    DevServerDeploymentRecord,
    DevServerVerificationReport,
    FrontReviewReport,
    PromotionDecision,
    PullRequestRecord,
    RollbackPullRequest,
)


class SqlitePrGovernanceStore:
    """SQLite WAL persistence for 011 deployments, probes, FrontReviews, PRs, rollbacks, and append-only decisions."""

    def __init__(self, db_path: str | Path) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._init_db()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(str(self.db_path), timeout=30.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA synchronous=NORMAL")
        try:
            with conn:
                yield conn
        finally:
            conn.close()

    def _init_db(self) -> None:
        with self._lock, self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS dev_deployments (
                    deployment_id TEXT PRIMARY KEY,
                    tenant_id TEXT NOT NULL,
                    revision_id TEXT NOT NULL,
                    request_id TEXT NOT NULL,
                    status TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    executed_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS dev_verifications (
                    verification_id TEXT PRIMARY KEY,
                    tenant_id TEXT NOT NULL,
                    revision_id TEXT NOT NULL,
                    request_id TEXT NOT NULL,
                    status TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    executed_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS front_reviews (
                    front_review_id TEXT PRIMARY KEY,
                    tenant_id TEXT NOT NULL,
                    revision_id TEXT NOT NULL,
                    request_id TEXT NOT NULL,
                    status TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    executed_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS pull_requests (
                    pr_record_id TEXT PRIMARY KEY,
                    tenant_id TEXT NOT NULL,
                    request_id TEXT NOT NULL,
                    revision_id TEXT NOT NULL,
                    target_branch TEXT NOT NULL,
                    status TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS promotion_decisions (
                    decision_id TEXT PRIMARY KEY,
                    pr_record_id TEXT NOT NULL,
                    tenant_id TEXT NOT NULL,
                    target_branch TEXT NOT NULL,
                    outcome TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    decided_at TEXT NOT NULL
                );
                CREATE TRIGGER IF NOT EXISTS trg_pd_no_update
                BEFORE UPDATE ON promotion_decisions
                BEGIN
                    SELECT RAISE(ABORT, 'promotion_decisions is append-only: UPDATE forbidden');
                END;
                CREATE TRIGGER IF NOT EXISTS trg_pd_no_delete
                BEFORE DELETE ON promotion_decisions
                BEGIN
                    SELECT RAISE(ABORT, 'promotion_decisions is append-only: DELETE forbidden');
                END;

                CREATE TABLE IF NOT EXISTS rollback_prs (
                    rollback_id TEXT PRIMARY KEY,
                    original_pr_record_id TEXT NOT NULL,
                    tenant_id TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                """
            )

    def save_deployment(self, rec: DevServerDeploymentRecord) -> None:
        payload = json.dumps(rec.to_dict(), sort_keys=True, separators=(",", ":"), ensure_ascii=True)
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO dev_deployments (deployment_id, tenant_id, revision_id, request_id, status, payload_json, executed_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(deployment_id) DO UPDATE SET
                    status = excluded.status,
                    payload_json = excluded.payload_json,
                    executed_at = excluded.executed_at
                """,
                (rec.deployment_id, rec.tenant_id, rec.revision_id, rec.request_id, rec.status, payload, rec.executed_at),
            )

    def get_deployment(self, *, deployment_id: str, tenant_id: str) -> DevServerDeploymentRecord | None:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT payload_json FROM dev_deployments WHERE deployment_id = ? AND tenant_id = ?",
                (deployment_id, tenant_id),
            ).fetchone()
        return DevServerDeploymentRecord.from_dict(json.loads(str(row["payload_json"]))) if row else None

    def save_verification(self, rec: DevServerVerificationReport, *, tenant_id: str) -> None:
        payload = json.dumps(rec.to_dict(), sort_keys=True, separators=(",", ":"), ensure_ascii=True)
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO dev_verifications (verification_id, tenant_id, revision_id, request_id, status, payload_json, executed_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (rec.verification_id, tenant_id, rec.revision_id, rec.request_id, rec.status, payload, rec.executed_at),
            )

    def get_latest_verification(self, *, revision_id: str, tenant_id: str) -> DevServerVerificationReport | None:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                """
                SELECT payload_json FROM dev_verifications
                WHERE revision_id = ? AND tenant_id = ?
                ORDER BY executed_at DESC LIMIT 1
                """,
                (revision_id, tenant_id),
            ).fetchone()
        return DevServerVerificationReport.from_dict(json.loads(str(row["payload_json"]))) if row else None

    def save_front_review(self, rec: FrontReviewReport) -> None:
        payload = json.dumps(rec.to_dict(), sort_keys=True, separators=(",", ":"), ensure_ascii=True)
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO front_reviews (front_review_id, tenant_id, revision_id, request_id, status, payload_json, executed_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (rec.front_review_id, rec.tenant_id, rec.revision_id, rec.request_id, rec.status, payload, rec.executed_at),
            )

    def get_front_review(self, *, front_review_id: str, tenant_id: str) -> FrontReviewReport | None:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT payload_json FROM front_reviews WHERE front_review_id = ? AND tenant_id = ?",
                (front_review_id, tenant_id),
            ).fetchone()
        return FrontReviewReport.from_dict(json.loads(str(row["payload_json"]))) if row else None

    def get_latest_front_review(self, *, revision_id: str, tenant_id: str) -> FrontReviewReport | None:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                """
                SELECT payload_json FROM front_reviews
                WHERE revision_id = ? AND tenant_id = ?
                ORDER BY executed_at DESC LIMIT 1
                """,
                (revision_id, tenant_id),
            ).fetchone()
        return FrontReviewReport.from_dict(json.loads(str(row["payload_json"]))) if row else None

    def save_pull_request(self, rec: PullRequestRecord) -> None:
        payload = json.dumps(rec.to_dict(), sort_keys=True, separators=(",", ":"), ensure_ascii=True)
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO pull_requests (pr_record_id, tenant_id, request_id, revision_id, target_branch, status, payload_json, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(pr_record_id) DO UPDATE SET
                    status = excluded.status,
                    payload_json = excluded.payload_json,
                    updated_at = excluded.updated_at
                """,
                (rec.pr_record_id, rec.tenant_id, rec.request_id, rec.revision_id, rec.target_branch, rec.status, payload, rec.updated_at),
            )

    def get_pull_request(self, *, pr_record_id: str, tenant_id: str) -> PullRequestRecord | None:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT payload_json FROM pull_requests WHERE pr_record_id = ? AND tenant_id = ?",
                (pr_record_id, tenant_id),
            ).fetchone()
        return PullRequestRecord.from_dict(json.loads(str(row["payload_json"]))) if row else None

    def list_pull_requests(self, *, tenant_id: str, request_id: str | None = None) -> list[PullRequestRecord]:
        with self._lock, self._connect() as conn:
            if request_id is not None:
                rows = conn.execute(
                    "SELECT payload_json FROM pull_requests WHERE tenant_id = ? AND request_id = ? ORDER BY updated_at DESC",
                    (tenant_id, request_id),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT payload_json FROM pull_requests WHERE tenant_id = ? ORDER BY updated_at DESC",
                    (tenant_id,),
                ).fetchall()
        return [PullRequestRecord.from_dict(json.loads(str(r["payload_json"]))) for r in rows]

    def append_promotion_decision(self, rec: PromotionDecision) -> None:
        payload = json.dumps(rec.to_dict(), sort_keys=True, separators=(",", ":"), ensure_ascii=True)
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO promotion_decisions (decision_id, pr_record_id, tenant_id, target_branch, outcome, payload_json, decided_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (rec.decision_id, rec.pr_record_id, rec.tenant_id, rec.target_branch, rec.outcome, payload, rec.decided_at),
            )

    def list_promotion_decisions(self, *, pr_record_id: str, tenant_id: str) -> list[PromotionDecision]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT payload_json FROM promotion_decisions WHERE pr_record_id = ? AND tenant_id = ? ORDER BY decided_at ASC",
                (pr_record_id, tenant_id),
            ).fetchall()
        return [PromotionDecision.from_dict(json.loads(str(r["payload_json"]))) for r in rows]

    def save_rollback(self, rec: RollbackPullRequest) -> None:
        payload = json.dumps(rec.to_dict(), sort_keys=True, separators=(",", ":"), ensure_ascii=True)
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO rollback_prs (rollback_id, original_pr_record_id, tenant_id, payload_json, created_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (rec.rollback_id, rec.original_pr_record_id, rec.tenant_id, payload, rec.created_at),
            )
