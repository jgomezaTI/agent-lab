from __future__ import annotations

from contextlib import contextmanager
import csv
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
import hashlib
import io
import json
from pathlib import Path
import secrets
import sqlite3
import threading
from typing import Any, Iterator

from .events import AuditEvent, InMemoryAuditSink, redact_value


def compute_state_digest(payload: Any | None) -> str | None:
    """Compute a deterministic canonical SHA-256 digest (`sha256:<64-hex>`) for state mutations."""
    if payload is None:
        return None
    canonical = json.dumps(
        redact_value(payload),
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=True,
    ).encode("utf-8")
    return f"sha256:{hashlib.sha256(canonical).hexdigest()}"


@dataclass(frozen=True)
class StructuredAuditRecord:
    """Immutable Constitution v1.1.0 structured JSON audit log record."""

    event_id: str
    timestamp: str
    trace_id: str
    actor_id: str
    role: str
    tenant_id: str
    product_id: str
    action: str
    resource_type: str
    resource_id: str
    outcome: str
    before_digest: str | None = None
    after_digest: str | None = None
    redacted_metadata: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        raw = asdict(self)
        raw["redacted_metadata"] = redact_value(raw["redacted_metadata"])
        return raw

    def to_json_line(self) -> str:
        return json.dumps(self.to_dict(), sort_keys=True, separators=(",", ":"), ensure_ascii=True)


class SqliteStructuredAuditStore:
    """Append-only SQLite WAL store for Constitution v1.1.0 structured audit records.

    SQLite triggers abort any attempt to UPDATE or DELETE persisted audit records.
    """

    def __init__(
        self,
        db_path: str | Path,
        *,
        mirror_sink: InMemoryAuditSink | None = None,
    ) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._mirror_sink = mirror_sink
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
                CREATE TABLE IF NOT EXISTS structured_audit_events (
                    seq INTEGER PRIMARY KEY AUTOINCREMENT,
                    event_id TEXT NOT NULL UNIQUE,
                    timestamp TEXT NOT NULL,
                    trace_id TEXT NOT NULL,
                    actor_id TEXT NOT NULL,
                    role TEXT NOT NULL,
                    tenant_id TEXT NOT NULL,
                    product_id TEXT NOT NULL,
                    action TEXT NOT NULL,
                    resource_type TEXT NOT NULL,
                    resource_id TEXT NOT NULL,
                    before_digest TEXT,
                    after_digest TEXT,
                    outcome TEXT NOT NULL,
                    metadata_json TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_sae_trace ON structured_audit_events(trace_id);
                CREATE INDEX IF NOT EXISTS idx_sae_tenant_product ON structured_audit_events(tenant_id, product_id);
                CREATE INDEX IF NOT EXISTS idx_sae_actor ON structured_audit_events(actor_id);
                CREATE INDEX IF NOT EXISTS idx_sae_action ON structured_audit_events(action);

                CREATE TRIGGER IF NOT EXISTS trg_sae_no_update
                BEFORE UPDATE ON structured_audit_events
                BEGIN
                    SELECT RAISE(ABORT, 'structured_audit_events is append-only: UPDATE forbidden');
                END;

                CREATE TRIGGER IF NOT EXISTS trg_sae_no_delete
                BEFORE DELETE ON structured_audit_events
                BEGIN
                    SELECT RAISE(ABORT, 'structured_audit_events is append-only: DELETE forbidden');
                END;
                """
            )

    def emit(
        self,
        *,
        trace_id: str,
        actor_id: str,
        role: str,
        tenant_id: str,
        product_id: str,
        action: str,
        resource_type: str,
        resource_id: str,
        outcome: str,
        before_state: Any | None = None,
        after_state: Any | None = None,
        before_digest: str | None = None,
        after_digest: str | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> StructuredAuditRecord:
        record = StructuredAuditRecord(
            event_id=f"aud_{secrets.token_hex(8)}",
            timestamp=datetime.now(timezone.utc).isoformat(),
            trace_id=trace_id,
            actor_id=actor_id,
            role=role,
            tenant_id=tenant_id,
            product_id=product_id,
            action=action,
            resource_type=resource_type,
            resource_id=resource_id,
            outcome=outcome,
            before_digest=before_digest if before_digest is not None else compute_state_digest(before_state),
            after_digest=after_digest if after_digest is not None else compute_state_digest(after_state),
            redacted_metadata=redact_value(dict(metadata or {})),
        )
        self.append(record)
        return record

    def append(self, record: StructuredAuditRecord) -> None:
        redacted_meta = redact_value(record.redacted_metadata)
        meta_json = json.dumps(redacted_meta, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO structured_audit_events (
                    event_id, timestamp, trace_id, actor_id, role,
                    tenant_id, product_id, action, resource_type, resource_id,
                    before_digest, after_digest, outcome, metadata_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    record.event_id,
                    record.timestamp,
                    record.trace_id,
                    record.actor_id,
                    record.role,
                    record.tenant_id,
                    record.product_id,
                    record.action,
                    record.resource_type,
                    record.resource_id,
                    record.before_digest,
                    record.after_digest,
                    record.outcome,
                    meta_json,
                ),
            )
        if self._mirror_sink is not None:
            self._mirror_sink.append(
                AuditEvent(
                    event_id=record.event_id,
                    trace_id=record.trace_id,
                    actor=record.actor_id,
                    customer_id=record.tenant_id,
                    product_id=record.product_id,
                    action=record.action,
                    resource_type=record.resource_type,
                    resource_id=record.resource_id,
                    outcome=record.outcome,
                    metadata={
                        "role": record.role,
                        "before_digest": record.before_digest,
                        "after_digest": record.after_digest,
                        **redacted_meta,
                    },
                    timestamp=record.timestamp,
                )
            )

    def query_events(
        self,
        *,
        trace_id: str | None = None,
        actor_id: str | None = None,
        tenant_id: str | None = None,
        product_id: str | None = None,
        action: str | None = None,
        outcome: str | None = None,
        from_ts: str | None = None,
        to_ts: str | None = None,
        limit: int = 200,
    ) -> list[StructuredAuditRecord]:
        clauses: list[str] = []
        params: list[Any] = []
        if trace_id is not None:
            clauses.append("trace_id = ?")
            params.append(trace_id)
        if actor_id is not None:
            clauses.append("actor_id = ?")
            params.append(actor_id)
        if tenant_id is not None:
            clauses.append("tenant_id = ?")
            params.append(tenant_id)
        if product_id is not None:
            clauses.append("product_id = ?")
            params.append(product_id)
        if action is not None:
            clauses.append("action = ?")
            params.append(action)
        if outcome is not None:
            clauses.append("outcome = ?")
            params.append(outcome)
        if from_ts is not None:
            clauses.append("timestamp >= ?")
            params.append(from_ts)
        if to_ts is not None:
            clauses.append("timestamp <= ?")
            params.append(to_ts)

        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        params.append(max(1, min(int(limit), 5000)))
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                f"""
                SELECT event_id, timestamp, trace_id, actor_id, role,
                       tenant_id, product_id, action, resource_type, resource_id,
                       before_digest, after_digest, outcome, metadata_json
                FROM structured_audit_events
                {where_sql}
                ORDER BY seq ASC
                LIMIT ?
                """,
                params,
            ).fetchall()

        return [
            StructuredAuditRecord(
                event_id=str(row["event_id"]),
                timestamp=str(row["timestamp"]),
                trace_id=str(row["trace_id"]),
                actor_id=str(row["actor_id"]),
                role=str(row["role"]),
                tenant_id=str(row["tenant_id"]),
                product_id=str(row["product_id"]),
                action=str(row["action"]),
                resource_type=str(row["resource_type"]),
                resource_id=str(row["resource_id"]),
                before_digest=row["before_digest"],
                after_digest=row["after_digest"],
                outcome=str(row["outcome"]),
                redacted_metadata=json.loads(str(row["metadata_json"])),
            )
            for row in rows
        ]

    def export_jsonl(self, **filters: Any) -> str:
        events = self.query_events(**filters)
        return "\n".join(event.to_json_line() for event in events)

    def export_csv(self, **filters: Any) -> str:
        events = self.query_events(**filters)
        fieldnames = [
            "event_id",
            "timestamp",
            "trace_id",
            "actor_id",
            "role",
            "tenant_id",
            "product_id",
            "action",
            "resource_type",
            "resource_id",
            "outcome",
            "before_digest",
            "after_digest",
            "redacted_metadata",
        ]
        buf = io.StringIO()
        writer = csv.DictWriter(buf, fieldnames=fieldnames)
        writer.writeheader()
        for event in events:
            row = event.to_dict()
            row["redacted_metadata"] = json.dumps(
                row["redacted_metadata"],
                sort_keys=True,
                separators=(",", ":"),
                ensure_ascii=True,
            )
            writer.writerow(row)
        return buf.getvalue()
