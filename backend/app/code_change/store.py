from __future__ import annotations

from contextlib import contextmanager
import json
from pathlib import Path
import sqlite3
import threading
from typing import Iterator

from .models import CodeChangeRevision


class SqliteCodeChangeStore:
    """Append-only SQLite WAL persistence for immutable CodeChangeRevision records (FR-005)."""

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
                CREATE TABLE IF NOT EXISTS code_change_revisions (
                    revision_id TEXT PRIMARY KEY,
                    request_id TEXT NOT NULL,
                    tenant_id TEXT NOT NULL,
                    product_id TEXT NOT NULL,
                    repo_id TEXT NOT NULL,
                    trace_id TEXT NOT NULL,
                    revision_number INTEGER NOT NULL,
                    status TEXT NOT NULL,
                    diff_digest TEXT NOT NULL,
                    total_cost_usd REAL NOT NULL,
                    payload_json TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    UNIQUE (request_id, revision_number)
                );
                CREATE INDEX IF NOT EXISTS idx_ccr_request ON code_change_revisions(request_id, revision_number);
                CREATE INDEX IF NOT EXISTS idx_ccr_tenant ON code_change_revisions(tenant_id, product_id);
                CREATE INDEX IF NOT EXISTS idx_ccr_trace ON code_change_revisions(trace_id);

                CREATE TRIGGER IF NOT EXISTS trg_ccr_no_update
                BEFORE UPDATE ON code_change_revisions
                BEGIN
                    SELECT RAISE(ABORT, 'code_change_revisions is immutable: UPDATE forbidden');
                END;

                CREATE TRIGGER IF NOT EXISTS trg_ccr_no_delete
                BEFORE DELETE ON code_change_revisions
                BEGIN
                    SELECT RAISE(ABORT, 'code_change_revisions is immutable: DELETE forbidden');
                END;
                """
            )

    def next_revision_number(self, request_id: str) -> int:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT COALESCE(MAX(revision_number), 0) AS max_rev FROM code_change_revisions WHERE request_id = ?",
                (request_id,),
            ).fetchone()
        return int(row["max_rev"]) + 1 if row is not None else 1

    def save_revision(self, revision: CodeChangeRevision) -> None:
        payload_json = json.dumps(revision.to_dict(), sort_keys=True, separators=(",", ":"), ensure_ascii=True)
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO code_change_revisions (
                    revision_id, request_id, tenant_id, product_id, repo_id,
                    trace_id, revision_number, status, diff_digest, total_cost_usd,
                    payload_json, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    revision.revision_id,
                    revision.request_id,
                    revision.tenant_id,
                    revision.product_id,
                    revision.repo_id,
                    revision.trace_id,
                    revision.revision_number,
                    revision.status,
                    revision.diff_digest,
                    revision.total_cost_usd,
                    payload_json,
                    revision.created_at,
                ),
            )

    def get_revision(self, *, revision_id: str, tenant_id: str) -> CodeChangeRevision | None:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT payload_json FROM code_change_revisions WHERE revision_id = ? AND tenant_id = ?",
                (revision_id, tenant_id),
            ).fetchone()
        if row is None:
            return None
        return CodeChangeRevision.from_dict(json.loads(str(row["payload_json"])))

    def list_revisions(self, *, request_id: str, tenant_id: str) -> list[CodeChangeRevision]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                """
                SELECT payload_json FROM code_change_revisions
                WHERE request_id = ? AND tenant_id = ?
                ORDER BY revision_number ASC
                """,
                (request_id, tenant_id),
            ).fetchall()
        return [CodeChangeRevision.from_dict(json.loads(str(r["payload_json"]))) for r in rows]
