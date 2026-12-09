from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import sqlite3
import threading
from typing import Any

from backend.app.audit.events import redact_value


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def stable_prefixed_id(prefix: str, parts: list[Any]) -> str:
    canonical = json.dumps(parts, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    return f"{prefix}_{hashlib.sha256(canonical.encode('utf-8')).hexdigest()[:16]}"


class SqliteSupportStore:
    """Dedicated SQLite WAL store for assisted operation previews, thread memory, and support audit."""

    def __init__(self, db_path: str | Path) -> None:
        self.db_path = Path(db_path)
        if str(db_path) != ":memory:":
            self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(str(db_path), check_same_thread=False, isolation_level=None)
        self._conn.row_factory = sqlite3.Row
        self._init_schema()

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    def _init_schema(self) -> None:
        with self._lock:
            self._conn.execute("PRAGMA journal_mode = WAL;")
            self._conn.execute("PRAGMA synchronous = NORMAL;")
            self._conn.execute("PRAGMA foreign_keys = ON;")
            self._conn.execute("PRAGMA busy_timeout = 5000;")
            self._conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS operation_previews (
                    preview_id TEXT PRIMARY KEY,
                    preview_digest TEXT NOT NULL,
                    tenant_id TEXT NOT NULL,
                    product_id TEXT NOT NULL,
                    workflow_name TEXT NOT NULL,
                    authorized_actor_id TEXT NOT NULL,
                    expected_state_fingerprint TEXT NOT NULL,
                    status TEXT NOT NULL CHECK (status IN (
                        'pending_confirmation', 'executed', 'cancelled', 'expired', 'stale_conflict'
                    )),
                    expires_at TEXT NOT NULL,
                    preview_json TEXT NOT NULL,
                    receipt_json TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS thread_memory_turns (
                    tenant_id TEXT NOT NULL,
                    product_id TEXT NOT NULL,
                    channel_id TEXT NOT NULL,
                    thread_id TEXT NOT NULL,
                    turn_seq INTEGER NOT NULL,
                    actor_id TEXT NOT NULL,
                    role TEXT NOT NULL,
                    turn_json TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    expires_at TEXT NOT NULL,
                    PRIMARY KEY (tenant_id, product_id, channel_id, thread_id, turn_seq)
                );

                CREATE TABLE IF NOT EXISTS support_audit_events (
                    seq INTEGER PRIMARY KEY AUTOINCREMENT,
                    event_id TEXT NOT NULL UNIQUE,
                    trace_id TEXT NOT NULL,
                    tenant_id TEXT NOT NULL,
                    product_id TEXT NOT NULL,
                    actor_id TEXT NOT NULL,
                    role TEXT NOT NULL,
                    action TEXT NOT NULL,
                    outcome TEXT NOT NULL,
                    latency_ms REAL,
                    estimated_cost_usd REAL,
                    occurred_at TEXT NOT NULL,
                    event_json TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_support_audit_trace
                    ON support_audit_events (trace_id, seq);

                CREATE TABLE IF NOT EXISTS erasure_tombstones (
                    receipt_id TEXT PRIMARY KEY,
                    operation_type TEXT NOT NULL,
                    trace_id TEXT NOT NULL,
                    tenant_id TEXT NOT NULL,
                    target_actor_id TEXT,
                    executed_by TEXT NOT NULL,
                    reason TEXT NOT NULL,
                    deleted_counts_json TEXT NOT NULL,
                    occurred_at TEXT NOT NULL,
                    tombstone_retained_until TEXT NOT NULL
                );
                """
            )

    def save_preview(self, preview: dict[str, Any]) -> None:
        now = utc_now_iso()
        redacted_preview = redact_value(dict(preview))
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE;")
            try:
                self._conn.execute(
                    """
                    INSERT INTO operation_previews (
                        preview_id, preview_digest, tenant_id, product_id, workflow_name,
                        authorized_actor_id, expected_state_fingerprint, status, expires_at,
                        preview_json, receipt_json, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        redacted_preview["preview_id"],
                        redacted_preview["preview_digest"],
                        redacted_preview["tenant_id"],
                        redacted_preview["product_id"],
                        redacted_preview["workflow_name"],
                        redacted_preview["authorized_actor_id"],
                        redacted_preview["expected_state_fingerprint"],
                        redacted_preview["status"],
                        redacted_preview["expires_at"],
                        json.dumps(redacted_preview, sort_keys=True, ensure_ascii=False),
                        None,
                        now,
                        now,
                    ),
                )
                self._conn.execute("COMMIT;")
            except Exception:
                self._conn.execute("ROLLBACK;")
                raise

    def get_preview(self, *, tenant_id: str, product_id: str, preview_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(
                """
                SELECT preview_json, status, receipt_json FROM operation_previews
                WHERE tenant_id = ? AND product_id = ? AND preview_id = ?
                """,
                (tenant_id, product_id, preview_id),
            ).fetchone()
        if row is None:
            return None
        doc = json.loads(row["preview_json"])
        doc["status"] = row["status"]
        doc["receipt"] = json.loads(row["receipt_json"]) if row["receipt_json"] else None
        return doc

    def update_preview_status(
        self,
        *,
        tenant_id: str,
        product_id: str,
        preview_id: str,
        status: str,
        receipt: dict[str, Any] | None = None,
    ) -> None:
        now = utc_now_iso()
        receipt_json = json.dumps(redact_value(receipt), sort_keys=True, ensure_ascii=False) if receipt is not None else None
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE;")
            try:
                self._conn.execute(
                    """
                    UPDATE operation_previews
                    SET status = ?, receipt_json = COALESCE(?, receipt_json), updated_at = ?
                    WHERE tenant_id = ? AND product_id = ? AND preview_id = ?
                    """,
                    (status, receipt_json, now, tenant_id, product_id, preview_id),
                )
                self._conn.execute("COMMIT;")
            except Exception:
                self._conn.execute("ROLLBACK;")
                raise

    def append_thread_turn(
        self,
        *,
        tenant_id: str,
        product_id: str,
        channel_id: str,
        thread_id: str,
        actor_id: str,
        role: str,
        turn_payload: dict[str, Any],
        expires_at: str,
        max_turns: int,
    ) -> None:
        now = utc_now_iso()
        redacted = redact_value(dict(turn_payload))
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE;")
            try:
                row = self._conn.execute(
                    """
                    SELECT COALESCE(MAX(turn_seq), 0) AS max_seq
                    FROM thread_memory_turns
                    WHERE tenant_id = ? AND product_id = ? AND channel_id = ? AND thread_id = ?
                    """,
                    (tenant_id, product_id, channel_id, thread_id),
                ).fetchone()
                next_seq = int(row["max_seq"]) + 1
                self._conn.execute(
                    """
                    INSERT INTO thread_memory_turns (
                        tenant_id, product_id, channel_id, thread_id, turn_seq,
                        actor_id, role, turn_json, created_at, expires_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        tenant_id,
                        product_id,
                        channel_id,
                        thread_id,
                        next_seq,
                        actor_id,
                        role,
                        json.dumps(redacted, sort_keys=True, ensure_ascii=False),
                        now,
                        expires_at,
                    ),
                )
                # Trim oldest turns exceeding max_turns window
                cutoff = next_seq - max_turns
                if cutoff > 0:
                    self._conn.execute(
                        """
                        DELETE FROM thread_memory_turns
                        WHERE tenant_id = ? AND product_id = ? AND channel_id = ?
                          AND thread_id = ? AND turn_seq <= ?
                        """,
                        (tenant_id, product_id, channel_id, thread_id, cutoff),
                    )
                self._conn.execute("COMMIT;")
            except Exception:
                self._conn.execute("ROLLBACK;")
                raise

    def list_thread_turns(
        self,
        *,
        tenant_id: str,
        product_id: str,
        channel_id: str,
        thread_id: str,
        now_iso: str | None = None,
    ) -> list[dict[str, Any]]:
        now = now_iso or utc_now_iso()
        with self._lock:
            # Purge expired entries on read
            self._conn.execute(
                """
                DELETE FROM thread_memory_turns
                WHERE tenant_id = ? AND product_id = ? AND channel_id = ?
                  AND thread_id = ? AND expires_at < ?
                """,
                (tenant_id, product_id, channel_id, thread_id, now),
            )
            rows = self._conn.execute(
                """
                SELECT turn_seq, actor_id, role, turn_json, created_at, expires_at
                FROM thread_memory_turns
                WHERE tenant_id = ? AND product_id = ? AND channel_id = ? AND thread_id = ?
                ORDER BY turn_seq ASC
                """,
                (tenant_id, product_id, channel_id, thread_id),
            ).fetchall()
        out: list[dict[str, Any]] = []
        for r in rows:
            item = json.loads(r["turn_json"])
            item["turn_seq"] = int(r["turn_seq"])
            item["actor_id"] = r["actor_id"]
            item["role"] = r["role"]
            item["created_at"] = r["created_at"]
            out.append(item)
        return out

    def append_audit_event(self, event: dict[str, Any]) -> None:
        now = str(event.get("occurred_at") or utc_now_iso())
        redacted = redact_value(dict(event))
        redacted["occurred_at"] = now
        event_id = str(
            redacted.get("event_id")
            or stable_prefixed_id(
                "saud",
                [redacted.get("trace_id", ""), redacted.get("action", ""), redacted.get("outcome", ""), now, id(redacted)],
            )
        )
        redacted["event_id"] = event_id
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE;")
            try:
                self._conn.execute(
                    """
                    INSERT INTO support_audit_events (
                        event_id, trace_id, tenant_id, product_id, actor_id, role,
                        action, outcome, latency_ms, estimated_cost_usd, occurred_at, event_json
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        event_id,
                        str(redacted.get("trace_id", "")),
                        str(redacted.get("tenant_id", "")),
                        str(redacted.get("product_id", "")),
                        str(redacted.get("actor_id", "")),
                        str(redacted.get("role", "")),
                        str(redacted.get("action", "")),
                        str(redacted.get("outcome", "")),
                        redacted.get("latency_ms"),
                        redacted.get("estimated_cost_usd"),
                        now,
                        json.dumps(redacted, sort_keys=True, separators=(",", ":"), ensure_ascii=True),
                    ),
                )
                self._conn.execute("COMMIT;")
            except Exception:
                self._conn.execute("ROLLBACK;")
                raise

    def query_audit_by_trace(
        self,
        *,
        tenant_id: str,
        product_id: str,
        trace_id: str,
        actor_id: str | None = None,
    ) -> list[dict[str, Any]]:
        with self._lock:
            if actor_id is not None:
                rows = self._conn.execute(
                    """
                    SELECT event_json FROM support_audit_events
                    WHERE tenant_id = ? AND product_id = ? AND trace_id = ? AND actor_id = ?
                    ORDER BY seq ASC
                    """,
                    (tenant_id, product_id, trace_id, actor_id),
                ).fetchall()
            else:
                rows = self._conn.execute(
                    """
                    SELECT event_json FROM support_audit_events
                    WHERE tenant_id = ? AND product_id = ? AND trace_id = ?
                    ORDER BY seq ASC
                    """,
                    (tenant_id, product_id, trace_id),
                ).fetchall()
        return [json.loads(r["event_json"]) for r in rows]

    def save_tombstone(self, receipt: dict[str, Any]) -> None:
        redacted = redact_value(dict(receipt))
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE;")
            try:
                self._conn.execute(
                    """
                    INSERT INTO erasure_tombstones (
                        receipt_id, operation_type, trace_id, tenant_id, target_actor_id,
                        executed_by, reason, deleted_counts_json, occurred_at, tombstone_retained_until
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        str(redacted["receipt_id"]),
                        str(redacted["operation_type"]),
                        str(redacted["trace_id"]),
                        str(redacted["tenant_id"]),
                        redacted.get("target_actor_id"),
                        str(redacted["executed_by"]),
                        str(redacted["reason"]),
                        json.dumps(redacted["deleted_counts"], sort_keys=True, separators=(",", ":")),
                        str(redacted["occurred_at"]),
                        str(redacted["tombstone_retained_until"]),
                    ),
                )
                self._conn.execute("COMMIT;")
            except Exception:
                self._conn.execute("ROLLBACK;")
                raise

    def list_tombstones(self, *, tenant_id: str | None = None) -> list[dict[str, Any]]:
        with self._lock:
            if tenant_id is not None:
                rows = self._conn.execute(
                    "SELECT * FROM erasure_tombstones WHERE tenant_id = ? ORDER BY occurred_at DESC",
                    (tenant_id,),
                ).fetchall()
            else:
                rows = self._conn.execute(
                    "SELECT * FROM erasure_tombstones ORDER BY occurred_at DESC"
                ).fetchall()
        return [
            {
                "receipt_id": r["receipt_id"],
                "operation_type": r["operation_type"],
                "trace_id": r["trace_id"],
                "tenant_id": r["tenant_id"],
                "target_actor_id": r["target_actor_id"],
                "executed_by": r["executed_by"],
                "reason": r["reason"],
                "deleted_counts": json.loads(r["deleted_counts_json"]),
                "occurred_at": r["occurred_at"],
                "tombstone_retained_until": r["tombstone_retained_until"],
            }
            for r in rows
        ]

    def purge_expired_memory(self, *, cutoff_iso: str, tenant_id: str | None = None) -> int:
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE;")
            try:
                if tenant_id:
                    cur = self._conn.execute(
                        "DELETE FROM thread_memory_turns WHERE tenant_id = ? AND expires_at < ?",
                        (tenant_id, cutoff_iso),
                    )
                else:
                    cur = self._conn.execute(
                        "DELETE FROM thread_memory_turns WHERE expires_at < ?",
                        (cutoff_iso,),
                    )
                self._conn.execute("COMMIT;")
                return cur.rowcount
            except Exception:
                self._conn.execute("ROLLBACK;")
                raise

    def purge_expired_previews(self, *, cutoff_iso: str, tenant_id: str | None = None) -> int:
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE;")
            try:
                if tenant_id:
                    cur = self._conn.execute(
                        """
                        DELETE FROM operation_previews
                        WHERE tenant_id = ?
                          AND (expires_at < ? OR (status IN ('cancelled', 'expired', 'stale_conflict') AND updated_at < ?))
                        """,
                        (tenant_id, cutoff_iso, cutoff_iso),
                    )
                else:
                    cur = self._conn.execute(
                        """
                        DELETE FROM operation_previews
                        WHERE expires_at < ? OR (status IN ('cancelled', 'expired', 'stale_conflict') AND updated_at < ?)
                        """,
                        (cutoff_iso, cutoff_iso),
                    )
                self._conn.execute("COMMIT;")
                return cur.rowcount
            except Exception:
                self._conn.execute("ROLLBACK;")
                raise

    def purge_audit_older_than(self, *, cutoff_iso: str, tenant_id: str | None = None) -> int:
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE;")
            try:
                if tenant_id:
                    cur = self._conn.execute(
                        "DELETE FROM support_audit_events WHERE tenant_id = ? AND occurred_at < ?",
                        (tenant_id, cutoff_iso),
                    )
                else:
                    cur = self._conn.execute(
                        "DELETE FROM support_audit_events WHERE occurred_at < ?",
                        (cutoff_iso,),
                    )
                self._conn.execute("COMMIT;")
                return cur.rowcount
            except Exception:
                self._conn.execute("ROLLBACK;")
                raise

    def erase_tenant_data(self, *, tenant_id: str) -> dict[str, int]:
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE;")
            try:
                c_turns = self._conn.execute(
                    "DELETE FROM thread_memory_turns WHERE tenant_id = ?", (tenant_id,)
                ).rowcount
                c_prevs = self._conn.execute(
                    "DELETE FROM operation_previews WHERE tenant_id = ?", (tenant_id,)
                ).rowcount
                c_aud = self._conn.execute(
                    "DELETE FROM support_audit_events WHERE tenant_id = ?", (tenant_id,)
                ).rowcount
                self._conn.execute("COMMIT;")
                return {
                    "thread_turns": c_turns,
                    "operation_previews": c_prevs,
                    "audit_events": c_aud,
                }
            except Exception:
                self._conn.execute("ROLLBACK;")
                raise

    def erase_user_data(self, *, tenant_id: str, actor_id: str) -> dict[str, int]:
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE;")
            try:
                c_turns = self._conn.execute(
                    "DELETE FROM thread_memory_turns WHERE tenant_id = ? AND actor_id = ?",
                    (tenant_id, actor_id),
                ).rowcount
                c_prevs = self._conn.execute(
                    "DELETE FROM operation_previews WHERE tenant_id = ? AND authorized_actor_id = ?",
                    (tenant_id, actor_id),
                ).rowcount
                c_aud = self._conn.execute(
                    "DELETE FROM support_audit_events WHERE tenant_id = ? AND actor_id = ?",
                    (tenant_id, actor_id),
                ).rowcount
                self._conn.execute("COMMIT;")
                return {
                    "thread_turns": c_turns,
                    "operation_previews": c_prevs,
                    "audit_events": c_aud,
                }
            except Exception:
                self._conn.execute("ROLLBACK;")
                raise
