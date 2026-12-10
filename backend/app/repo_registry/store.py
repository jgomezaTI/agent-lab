from __future__ import annotations

from contextlib import contextmanager
import json
from pathlib import Path
import sqlite3
import threading
from typing import Any, Iterator

from .models import (
    ProductChangeRequest,
    ProductRepositoryRegistration,
    RepoConflictError,
)


class SqliteRepoRegistryStore:
    """SQLite WAL persistence for repository registrations and ProductChangeRequest queues."""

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
                CREATE TABLE IF NOT EXISTS repository_registrations (
                    tenant_id TEXT NOT NULL,
                    product_id TEXT NOT NULL,
                    repo_id TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    version_token TEXT NOT NULL,
                    status TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    PRIMARY KEY (tenant_id, product_id, repo_id)
                );
                CREATE INDEX IF NOT EXISTS idx_repo_tenant ON repository_registrations(tenant_id, product_id);

                CREATE TABLE IF NOT EXISTS product_change_requests (
                    request_id TEXT PRIMARY KEY,
                    tenant_id TEXT NOT NULL,
                    product_id TEXT NOT NULL,
                    repo_id TEXT NOT NULL,
                    trace_id TEXT NOT NULL,
                    status TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    version_token TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_pcr_tenant_prod ON product_change_requests(tenant_id, product_id);
                CREATE INDEX IF NOT EXISTS idx_pcr_trace ON product_change_requests(trace_id);
                """
            )

    # --- Repository Registrations ---

    def insert_repository(self, reg: ProductRepositoryRegistration) -> None:
        payload_json = json.dumps(reg.to_dict(), sort_keys=True, separators=(",", ":"), ensure_ascii=True)
        with self._lock, self._connect() as conn:
            try:
                conn.execute(
                    """
                    INSERT INTO repository_registrations (
                        tenant_id, product_id, repo_id, payload_json, version_token, status, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        reg.tenant_id,
                        reg.product_id,
                        reg.repo_id,
                        payload_json,
                        reg.version_token,
                        reg.status,
                        reg.updated_at,
                    ),
                )
            except sqlite3.IntegrityError as exc:
                raise RepoConflictError(
                    f"repository '{reg.repo_id}' already registered for ({reg.tenant_id}, {reg.product_id})"
                ) from exc

    def update_repository(
        self,
        reg: ProductRepositoryRegistration,
        *,
        expected_version_token: str,
    ) -> None:
        payload_json = json.dumps(reg.to_dict(), sort_keys=True, separators=(",", ":"), ensure_ascii=True)
        with self._lock, self._connect() as conn:
            cur = conn.execute(
                """
                UPDATE repository_registrations
                SET payload_json = ?, version_token = ?, status = ?, updated_at = ?
                WHERE tenant_id = ? AND product_id = ? AND repo_id = ? AND version_token = ?
                """,
                (
                    payload_json,
                    reg.version_token,
                    reg.status,
                    reg.updated_at,
                    reg.tenant_id,
                    reg.product_id,
                    reg.repo_id,
                    expected_version_token,
                ),
            )
            if cur.rowcount == 0:
                raise RepoConflictError(
                    f"optimistic concurrency conflict updating repository '{reg.repo_id}' (stale version_token)"
                )

    def get_repository(
        self,
        *,
        tenant_id: str,
        product_id: str,
        repo_id: str,
    ) -> ProductRepositoryRegistration | None:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                """
                SELECT payload_json FROM repository_registrations
                WHERE tenant_id = ? AND product_id = ? AND repo_id = ?
                """,
                (tenant_id, product_id, repo_id),
            ).fetchone()
        if row is None:
            return None
        return ProductRepositoryRegistration.from_dict(json.loads(str(row["payload_json"])))

    def list_repositories(
        self,
        *,
        tenant_id: str,
        product_id: str | None = None,
        include_disabled: bool = False,
    ) -> list[ProductRepositoryRegistration]:
        clauses = ["tenant_id = ?"]
        params: list[Any] = [tenant_id]
        if product_id is not None:
            clauses.append("product_id = ?")
            params.append(product_id)
        if not include_disabled:
            clauses.append("status = 'active'")
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                f"""
                SELECT payload_json FROM repository_registrations
                WHERE {' AND '.join(clauses)}
                ORDER BY product_id ASC, repo_id ASC
                """,
                params,
            ).fetchall()
        return [ProductRepositoryRegistration.from_dict(json.loads(str(r["payload_json"]))) for r in rows]

    # --- ProductChangeRequest Queue ---

    def insert_change_request(self, req: ProductChangeRequest) -> None:
        payload_json = json.dumps(req.to_dict(), sort_keys=True, separators=(",", ":"), ensure_ascii=True)
        with self._lock, self._connect() as conn:
            try:
                conn.execute(
                    """
                    INSERT INTO product_change_requests (
                        request_id, tenant_id, product_id, repo_id, trace_id,
                        status, payload_json, version_token, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        req.request_id,
                        req.tenant_id,
                        req.product_id,
                        req.repo_id,
                        req.trace_id,
                        req.status,
                        payload_json,
                        req.version_token,
                        req.updated_at,
                    ),
                )
            except sqlite3.IntegrityError as exc:
                raise RepoConflictError(f"duplicate change request_id: {req.request_id}") from exc

    def update_change_request(
        self,
        req: ProductChangeRequest,
        *,
        expected_version_token: str,
    ) -> None:
        payload_json = json.dumps(req.to_dict(), sort_keys=True, separators=(",", ":"), ensure_ascii=True)
        with self._lock, self._connect() as conn:
            cur = conn.execute(
                """
                UPDATE product_change_requests
                SET status = ?, payload_json = ?, version_token = ?, updated_at = ?
                WHERE request_id = ? AND tenant_id = ? AND version_token = ?
                """,
                (
                    req.status,
                    payload_json,
                    req.version_token,
                    req.updated_at,
                    req.request_id,
                    req.tenant_id,
                    expected_version_token,
                ),
            )
            if cur.rowcount == 0:
                raise RepoConflictError(
                    f"optimistic concurrency conflict updating change request '{req.request_id}'"
                )

    def get_change_request(
        self,
        *,
        request_id: str,
        tenant_id: str,
    ) -> ProductChangeRequest | None:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                """
                SELECT payload_json FROM product_change_requests
                WHERE request_id = ? AND tenant_id = ?
                """,
                (request_id, tenant_id),
            ).fetchone()
        if row is None:
            return None
        return ProductChangeRequest.from_dict(json.loads(str(row["payload_json"])))

    def list_change_requests(
        self,
        *,
        tenant_id: str,
        product_id: str | None = None,
        status: str | None = None,
    ) -> list[ProductChangeRequest]:
        clauses = ["tenant_id = ?"]
        params: list[Any] = [tenant_id]
        if product_id is not None:
            clauses.append("product_id = ?")
            params.append(product_id)
        if status is not None:
            clauses.append("status = ?")
            params.append(status)
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                f"""
                SELECT payload_json FROM product_change_requests
                WHERE {' AND '.join(clauses)}
                ORDER BY updated_at DESC
                """,
                params,
            ).fetchall()
        return [ProductChangeRequest.from_dict(json.loads(str(r["payload_json"]))) for r in rows]
