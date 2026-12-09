from __future__ import annotations

import hashlib
import json
from pathlib import Path
import sqlite3
import threading
from typing import Any

from backend.app.audit.events import redact_value

from .models import (
    VALID_CAPABILITY_STATUSES,
    VALID_SERVER_STATUSES,
    GatewayCapability,
    GatewayQuotaPolicy,
    RegisteredUpstreamServer,
    make_policy_id,
    next_version_token,
    utc_now_iso,
)


class VersionConflictError(RuntimeError):
    """Raised when an optimistic-concurrency expected_version_token does not match current state (FR-008)."""


class SqliteGatewayStore:
    """SQLite WAL store for allowlisted Gateway servers, capabilities, quota policies, and redacted audit."""

    def __init__(self, db_path: str | Path = ":memory:") -> None:
        self.db_path = str(db_path)
        self._lock = threading.RLock()
        if self.db_path != ":memory:":
            Path(self.db_path).parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(self.db_path, check_same_thread=False, isolation_level=None)
        self._conn.row_factory = sqlite3.Row
        self._init_schema()

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    def _init_schema(self) -> None:
        with self._lock:
            if self.db_path != ":memory:":
                self._conn.execute("PRAGMA journal_mode=WAL;")
            self._conn.execute("PRAGMA foreign_keys=ON;")
            self._conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS gateway_servers (
                    server_id TEXT PRIMARY KEY,
                    display_name TEXT NOT NULL,
                    transport_type TEXT NOT NULL,
                    endpoint_url TEXT,
                    target_audience TEXT NOT NULL,
                    allowed_tenants_json TEXT NOT NULL,
                    allowed_products_json TEXT NOT NULL,
                    allowed_tools_json TEXT NOT NULL,
                    status TEXT NOT NULL,
                    timeout_seconds REAL NOT NULL DEFAULT 5.0,
                    cb_failure_threshold INTEGER NOT NULL DEFAULT 3,
                    cb_cooldown_seconds REAL NOT NULL DEFAULT 30.0,
                    version_token TEXT NOT NULL,
                    updated_by TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS gateway_capabilities (
                    capability_id TEXT PRIMARY KEY,
                    server_id TEXT NOT NULL,
                    tool_name TEXT NOT NULL,
                    transport_type TEXT NOT NULL,
                    description TEXT NOT NULL,
                    input_schema_json TEXT NOT NULL,
                    required_permissions_json TEXT NOT NULL,
                    allowed_roles_json TEXT NOT NULL,
                    estimated_cost_usd REAL NOT NULL DEFAULT 0.0,
                    status TEXT NOT NULL DEFAULT 'active',
                    version_token TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS gateway_quota_policies (
                    policy_id TEXT PRIMARY KEY,
                    tenant_id TEXT NOT NULL,
                    product_id TEXT NOT NULL,
                    agent_id TEXT NOT NULL,
                    actor_id TEXT NOT NULL DEFAULT '*',
                    role TEXT NOT NULL,
                    max_requests_per_minute INTEGER NOT NULL,
                    max_concurrent_requests INTEGER NOT NULL,
                    max_daily_calls INTEGER NOT NULL,
                    max_daily_tokens INTEGER,
                    max_daily_cost_usd REAL NOT NULL,
                    version_token TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    UNIQUE (tenant_id, product_id, agent_id, actor_id, role)
                );

                CREATE TABLE IF NOT EXISTS gateway_audit_events (
                    seq INTEGER PRIMARY KEY AUTOINCREMENT,
                    event_id TEXT NOT NULL UNIQUE,
                    trace_id TEXT NOT NULL,
                    tenant_id TEXT NOT NULL,
                    product_id TEXT NOT NULL,
                    actor_id TEXT NOT NULL,
                    role TEXT NOT NULL,
                    agent_id TEXT NOT NULL DEFAULT '',
                    action TEXT NOT NULL,
                    server_id TEXT NOT NULL DEFAULT '',
                    tool_name TEXT NOT NULL DEFAULT '',
                    outcome TEXT NOT NULL,
                    latency_ms REAL,
                    estimated_cost_usd REAL NOT NULL DEFAULT 0.0,
                    occurred_at TEXT NOT NULL,
                    event_json TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_gw_caps_server ON gateway_capabilities (server_id, status);
                CREATE INDEX IF NOT EXISTS idx_gw_audit_trace ON gateway_audit_events (trace_id, occurred_at);
                CREATE INDEX IF NOT EXISTS idx_gw_audit_tenant ON gateway_audit_events (tenant_id, occurred_at);
                """
            )

    @staticmethod
    def _row_to_server(row: sqlite3.Row) -> RegisteredUpstreamServer:
        return RegisteredUpstreamServer(
            server_id=row["server_id"],
            display_name=row["display_name"],
            transport_type=row["transport_type"],
            endpoint_url=row["endpoint_url"],
            target_audience=row["target_audience"],
            allowed_tenants=tuple(json.loads(row["allowed_tenants_json"])),
            allowed_products=tuple(json.loads(row["allowed_products_json"])),
            allowed_tools=tuple(json.loads(row["allowed_tools_json"])),
            status=row["status"],
            timeout_seconds=float(row["timeout_seconds"]),
            cb_failure_threshold=int(row["cb_failure_threshold"]),
            cb_cooldown_seconds=float(row["cb_cooldown_seconds"]),
            version_token=row["version_token"],
            updated_by=row["updated_by"],
            updated_at=row["updated_at"],
        )

    @staticmethod
    def _row_to_capability(row: sqlite3.Row) -> GatewayCapability:
        return GatewayCapability(
            capability_id=row["capability_id"],
            server_id=row["server_id"],
            tool_name=row["tool_name"],
            transport_type=row["transport_type"],
            description=row["description"],
            input_schema=json.loads(row["input_schema_json"]),
            required_permissions=tuple(json.loads(row["required_permissions_json"])),
            allowed_roles=tuple(json.loads(row["allowed_roles_json"])),
            estimated_cost_usd=float(row["estimated_cost_usd"]),
            status=row["status"],
            version_token=row["version_token"],
            updated_at=row["updated_at"],
        )

    @staticmethod
    def _row_to_quota(row: sqlite3.Row) -> GatewayQuotaPolicy:
        return GatewayQuotaPolicy(
            policy_id=row["policy_id"],
            tenant_id=row["tenant_id"],
            product_id=row["product_id"],
            agent_id=row["agent_id"],
            actor_id=row["actor_id"],
            role=row["role"],
            max_requests_per_minute=int(row["max_requests_per_minute"]),
            max_concurrent_requests=int(row["max_concurrent_requests"]),
            max_daily_calls=int(row["max_daily_calls"]),
            max_daily_tokens=int(row["max_daily_tokens"]) if row["max_daily_tokens"] is not None else None,
            max_daily_cost_usd=float(row["max_daily_cost_usd"]),
            version_token=row["version_token"],
            updated_at=row["updated_at"],
        )

    def upsert_server(self, server: RegisteredUpstreamServer) -> RegisteredUpstreamServer:
        now = utc_now_iso()
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE;")
            try:
                existing = self._conn.execute(
                    "SELECT version_token FROM gateway_servers WHERE server_id = ?",
                    (server.server_id,),
                ).fetchone()
                new_ver = next_version_token(
                    existing["version_token"] if existing else None,
                    server.server_id,
                    server.status,
                    now,
                )
                stored = RegisteredUpstreamServer(
                    server_id=server.server_id,
                    display_name=server.display_name,
                    transport_type=server.transport_type,
                    endpoint_url=server.endpoint_url,
                    target_audience=server.target_audience,
                    allowed_tenants=server.allowed_tenants,
                    allowed_products=server.allowed_products,
                    allowed_tools=server.allowed_tools,
                    status=server.status,
                    timeout_seconds=server.timeout_seconds,
                    cb_failure_threshold=server.cb_failure_threshold,
                    cb_cooldown_seconds=server.cb_cooldown_seconds,
                    version_token=new_ver,
                    updated_by=server.updated_by,
                    updated_at=now,
                )
                self._conn.execute(
                    """
                    INSERT INTO gateway_servers (
                        server_id, display_name, transport_type, endpoint_url, target_audience,
                        allowed_tenants_json, allowed_products_json, allowed_tools_json, status,
                        timeout_seconds, cb_failure_threshold, cb_cooldown_seconds,
                        version_token, updated_by, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT (server_id) DO UPDATE SET
                        display_name = EXCLUDED.display_name,
                        transport_type = EXCLUDED.transport_type,
                        endpoint_url = EXCLUDED.endpoint_url,
                        target_audience = EXCLUDED.target_audience,
                        allowed_tenants_json = EXCLUDED.allowed_tenants_json,
                        allowed_products_json = EXCLUDED.allowed_products_json,
                        allowed_tools_json = EXCLUDED.allowed_tools_json,
                        status = EXCLUDED.status,
                        timeout_seconds = EXCLUDED.timeout_seconds,
                        cb_failure_threshold = EXCLUDED.cb_failure_threshold,
                        cb_cooldown_seconds = EXCLUDED.cb_cooldown_seconds,
                        version_token = EXCLUDED.version_token,
                        updated_by = EXCLUDED.updated_by,
                        updated_at = EXCLUDED.updated_at
                    """,
                    (
                        stored.server_id,
                        stored.display_name,
                        stored.transport_type,
                        stored.endpoint_url,
                        stored.target_audience,
                        json.dumps(list(stored.allowed_tenants), ensure_ascii=True),
                        json.dumps(list(stored.allowed_products), ensure_ascii=True),
                        json.dumps(list(stored.allowed_tools), ensure_ascii=True),
                        stored.status,
                        stored.timeout_seconds,
                        stored.cb_failure_threshold,
                        stored.cb_cooldown_seconds,
                        stored.version_token,
                        stored.updated_by,
                        stored.updated_at,
                    ),
                )
                self._conn.execute("COMMIT;")
                return stored
            except Exception:
                self._conn.execute("ROLLBACK;")
                raise

    def get_server(self, server_id: str) -> RegisteredUpstreamServer | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM gateway_servers WHERE server_id = ?",
                (server_id,),
            ).fetchone()
        return self._row_to_server(row) if row is not None else None

    def list_servers(self, *, tenant_id: str | None = None) -> list[RegisteredUpstreamServer]:
        with self._lock:
            rows = self._conn.execute("SELECT * FROM gateway_servers ORDER BY server_id ASC").fetchall()
        servers = [self._row_to_server(r) for r in rows]
        if tenant_id is not None:
            return [s for s in servers if "*" in s.allowed_tenants or tenant_id in s.allowed_tenants]
        return servers

    def update_server_status(
        self,
        *,
        server_id: str,
        new_status: str,
        expected_version_token: str,
        updated_by: str,
    ) -> RegisteredUpstreamServer:
        if new_status not in VALID_SERVER_STATUSES:
            raise ValueError(f"invalid server status: {new_status!r}")
        now = utc_now_iso()
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE;")
            try:
                row = self._conn.execute(
                    "SELECT * FROM gateway_servers WHERE server_id = ?",
                    (server_id,),
                ).fetchone()
                if row is None:
                    raise KeyError(f"server not found: {server_id}")
                if row["version_token"] != expected_version_token:
                    raise VersionConflictError(
                        f"stale version_token for server '{server_id}': expected {expected_version_token}, current {row['version_token']}"
                    )
                if row["status"] == "revoked" and new_status == "active":
                    raise VersionConflictError(f"revoked server '{server_id}' cannot be re-enabled")
                new_ver = next_version_token(row["version_token"], server_id, new_status, now)
                self._conn.execute(
                    """
                    UPDATE gateway_servers
                    SET status = ?, version_token = ?, updated_by = ?, updated_at = ?
                    WHERE server_id = ?
                    """,
                    (new_status, new_ver, updated_by, now, server_id),
                )
                updated = self._conn.execute(
                    "SELECT * FROM gateway_servers WHERE server_id = ?",
                    (server_id,),
                ).fetchone()
                self._conn.execute("COMMIT;")
                return self._row_to_server(updated)
            except Exception:
                self._conn.execute("ROLLBACK;")
                raise

    def upsert_capability(self, cap: GatewayCapability) -> GatewayCapability:
        now = utc_now_iso()
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE;")
            try:
                existing = self._conn.execute(
                    "SELECT version_token FROM gateway_capabilities WHERE capability_id = ?",
                    (cap.capability_id,),
                ).fetchone()
                new_ver = next_version_token(
                    existing["version_token"] if existing else None,
                    cap.capability_id,
                    cap.status,
                    now,
                )
                stored = GatewayCapability(
                    capability_id=cap.capability_id,
                    server_id=cap.server_id,
                    tool_name=cap.tool_name,
                    transport_type=cap.transport_type,
                    description=cap.description,
                    input_schema=cap.input_schema,
                    required_permissions=cap.required_permissions,
                    allowed_roles=cap.allowed_roles,
                    estimated_cost_usd=cap.estimated_cost_usd,
                    status=cap.status,
                    version_token=new_ver,
                    updated_at=now,
                )
                self._conn.execute(
                    """
                    INSERT INTO gateway_capabilities (
                        capability_id, server_id, tool_name, transport_type, description,
                        input_schema_json, required_permissions_json, allowed_roles_json,
                        estimated_cost_usd, status, version_token, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT (capability_id) DO UPDATE SET
                        transport_type = EXCLUDED.transport_type,
                        description = EXCLUDED.description,
                        input_schema_json = EXCLUDED.input_schema_json,
                        required_permissions_json = EXCLUDED.required_permissions_json,
                        allowed_roles_json = EXCLUDED.allowed_roles_json,
                        estimated_cost_usd = EXCLUDED.estimated_cost_usd,
                        status = EXCLUDED.status,
                        version_token = EXCLUDED.version_token,
                        updated_at = EXCLUDED.updated_at
                    """,
                    (
                        stored.capability_id,
                        stored.server_id,
                        stored.tool_name,
                        stored.transport_type,
                        stored.description,
                        json.dumps(dict(stored.input_schema), sort_keys=True, ensure_ascii=True),
                        json.dumps(list(stored.required_permissions), ensure_ascii=True),
                        json.dumps(list(stored.allowed_roles), ensure_ascii=True),
                        stored.estimated_cost_usd,
                        stored.status,
                        stored.version_token,
                        stored.updated_at,
                    ),
                )
                self._conn.execute("COMMIT;")
                return stored
            except Exception:
                self._conn.execute("ROLLBACK;")
                raise

    def get_capability(self, capability_id: str) -> GatewayCapability | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM gateway_capabilities WHERE capability_id = ?",
                (capability_id,),
            ).fetchone()
        return self._row_to_capability(row) if row is not None else None

    def list_capabilities(self, *, server_id: str | None = None, tool_name: str | None = None) -> list[GatewayCapability]:
        sql = "SELECT * FROM gateway_capabilities WHERE 1=1"
        params: list[Any] = []
        if server_id:
            sql += " AND server_id = ?"
            params.append(server_id)
        if tool_name:
            sql += " AND tool_name = ?"
            params.append(tool_name)
        sql += " ORDER BY capability_id ASC"
        with self._lock:
            rows = self._conn.execute(sql, tuple(params)).fetchall()
        return [self._row_to_capability(r) for r in rows]

    def update_capability_status(
        self,
        *,
        capability_id: str,
        new_status: str,
        expected_version_token: str,
    ) -> GatewayCapability:
        if new_status not in VALID_CAPABILITY_STATUSES:
            raise ValueError(f"invalid capability status: {new_status!r}")
        now = utc_now_iso()
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE;")
            try:
                row = self._conn.execute(
                    "SELECT * FROM gateway_capabilities WHERE capability_id = ?",
                    (capability_id,),
                ).fetchone()
                if row is None:
                    raise KeyError(f"capability not found: {capability_id}")
                if row["version_token"] != expected_version_token:
                    raise VersionConflictError(
                        f"stale version_token for capability '{capability_id}': expected {expected_version_token}, current {row['version_token']}"
                    )
                if row["status"] == "revoked" and new_status == "active":
                    raise VersionConflictError(f"revoked capability '{capability_id}' cannot be re-enabled")
                new_ver = next_version_token(row["version_token"], capability_id, new_status, now)
                self._conn.execute(
                    """
                    UPDATE gateway_capabilities
                    SET status = ?, version_token = ?, updated_at = ?
                    WHERE capability_id = ?
                    """,
                    (new_status, new_ver, now, capability_id),
                )
                updated = self._conn.execute(
                    "SELECT * FROM gateway_capabilities WHERE capability_id = ?",
                    (capability_id,),
                ).fetchone()
                self._conn.execute("COMMIT;")
                return self._row_to_capability(updated)
            except Exception:
                self._conn.execute("ROLLBACK;")
                raise

    def upsert_quota_policy(
        self,
        *,
        tenant_id: str,
        product_id: str,
        agent_id: str,
        role: str,
        max_requests_per_minute: int,
        max_concurrent_requests: int,
        max_daily_calls: int,
        max_daily_cost_usd: float,
        actor_id: str = "*",
        max_daily_tokens: int | None = None,
    ) -> GatewayQuotaPolicy:
        pid = make_policy_id(tenant_id, product_id, agent_id, actor_id, role)
        now = utc_now_iso()
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE;")
            try:
                existing = self._conn.execute(
                    "SELECT version_token FROM gateway_quota_policies WHERE policy_id = ?",
                    (pid,),
                ).fetchone()
                new_ver = next_version_token(existing["version_token"] if existing else None, pid, now)
                pol = GatewayQuotaPolicy(
                    policy_id=pid,
                    tenant_id=tenant_id,
                    product_id=product_id,
                    agent_id=agent_id,
                    actor_id=actor_id,
                    role=role,
                    max_requests_per_minute=max_requests_per_minute,
                    max_concurrent_requests=max_concurrent_requests,
                    max_daily_calls=max_daily_calls,
                    max_daily_tokens=max_daily_tokens,
                    max_daily_cost_usd=max_daily_cost_usd,
                    version_token=new_ver,
                    updated_at=now,
                )
                self._conn.execute(
                    """
                    INSERT INTO gateway_quota_policies (
                        policy_id, tenant_id, product_id, agent_id, actor_id, role,
                        max_requests_per_minute, max_concurrent_requests, max_daily_calls,
                        max_daily_tokens, max_daily_cost_usd, version_token, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT (policy_id) DO UPDATE SET
                        max_requests_per_minute = EXCLUDED.max_requests_per_minute,
                        max_concurrent_requests = EXCLUDED.max_concurrent_requests,
                        max_daily_calls = EXCLUDED.max_daily_calls,
                        max_daily_tokens = EXCLUDED.max_daily_tokens,
                        max_daily_cost_usd = EXCLUDED.max_daily_cost_usd,
                        version_token = EXCLUDED.version_token,
                        updated_at = EXCLUDED.updated_at
                    """,
                    (
                        pol.policy_id,
                        pol.tenant_id,
                        pol.product_id,
                        pol.agent_id,
                        pol.actor_id,
                        pol.role,
                        pol.max_requests_per_minute,
                        pol.max_concurrent_requests,
                        pol.max_daily_calls,
                        pol.max_daily_tokens,
                        pol.max_daily_cost_usd,
                        pol.version_token,
                        pol.updated_at,
                    ),
                )
                self._conn.execute("COMMIT;")
                return pol
            except Exception:
                self._conn.execute("ROLLBACK;")
                raise

    def get_effective_quota_policy(
        self,
        *,
        tenant_id: str,
        product_id: str,
        agent_id: str,
        actor_id: str,
        role: str,
    ) -> GatewayQuotaPolicy | None:
        """Select the most specific matching quota policy (actor > agent > product > tenant > wildcard)."""
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT * FROM gateway_quota_policies
                WHERE tenant_id IN (?, '*')
                  AND product_id IN (?, '*')
                  AND agent_id IN (?, '*')
                  AND actor_id IN (?, '*')
                  AND role IN (?, '*')
                """,
                (tenant_id, product_id, agent_id or "*", actor_id or "*", role),
            ).fetchall()
        if not rows:
            return None

        def _specificity(r: sqlite3.Row) -> tuple[int, int, int, int, int]:
            return (
                1 if r["tenant_id"] != "*" else 0,
                1 if r["actor_id"] != "*" else 0,
                1 if r["agent_id"] != "*" else 0,
                1 if r["product_id"] != "*" else 0,
                1 if r["role"] != "*" else 0,
            )

        best = max(rows, key=_specificity)
        return self._row_to_quota(best)

    def append_audit_event(self, event: dict[str, Any]) -> None:
        now = str(event.get("occurred_at") or utc_now_iso())
        redacted = redact_value(dict(event))
        redacted["occurred_at"] = now
        raw_seed = f"{redacted.get('trace_id', '')}|{redacted.get('action', '')}|{now}|{id(redacted)}"
        event_id = str(redacted.get("event_id") or f"gaud_{hashlib.sha256(raw_seed.encode('utf-8')).hexdigest()[:16]}")
        redacted["event_id"] = event_id
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE;")
            try:
                self._conn.execute(
                    """
                    INSERT INTO gateway_audit_events (
                        event_id, trace_id, tenant_id, product_id, actor_id, role, agent_id,
                        action, server_id, tool_name, outcome, latency_ms, estimated_cost_usd,
                        occurred_at, event_json
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        event_id,
                        str(redacted.get("trace_id", "")),
                        str(redacted.get("tenant_id", "")),
                        str(redacted.get("product_id", "")),
                        str(redacted.get("actor_id", "")),
                        str(redacted.get("role", "")),
                        str(redacted.get("agent_id", "")),
                        str(redacted.get("action", "")),
                        str(redacted.get("server_id", "")),
                        str(redacted.get("tool_name", "")),
                        str(redacted.get("outcome", "")),
                        redacted.get("latency_ms"),
                        float(redacted.get("estimated_cost_usd") or 0.0),
                        now,
                        json.dumps(redacted, sort_keys=True, separators=(",", ":"), ensure_ascii=True),
                    ),
                )
                self._conn.execute("COMMIT;")
            except Exception:
                self._conn.execute("ROLLBACK;")
                raise

    def query_audit_by_trace(self, *, trace_id: str, tenant_id: str | None = None) -> list[dict[str, Any]]:
        with self._lock:
            if tenant_id is not None:
                rows = self._conn.execute(
                    "SELECT event_json FROM gateway_audit_events WHERE trace_id = ? AND tenant_id = ? ORDER BY seq ASC",
                    (trace_id, tenant_id),
                ).fetchall()
            else:
                rows = self._conn.execute(
                    "SELECT event_json FROM gateway_audit_events WHERE trace_id = ? ORDER BY seq ASC",
                    (trace_id,),
                ).fetchall()
        return [json.loads(r["event_json"]) for r in rows]

    def query_audit_events(
        self,
        *,
        tenant_id: str | None = None,
        product_id: str | None = None,
        actor_id: str | None = None,
        outcome: str | None = None,
        since: str | None = None,
        until: str | None = None,
        limit: int = 500,
    ) -> list[dict[str, Any]]:
        sql = "SELECT event_json FROM gateway_audit_events WHERE 1=1"
        params: list[Any] = []
        if tenant_id:
            sql += " AND tenant_id = ?"
            params.append(tenant_id)
        if product_id:
            sql += " AND product_id = ?"
            params.append(product_id)
        if actor_id:
            sql += " AND actor_id = ?"
            params.append(actor_id)
        if outcome:
            sql += " AND outcome = ?"
            params.append(outcome)
        if since:
            sql += " AND occurred_at >= ?"
            params.append(since)
        if until:
            sql += " AND occurred_at <= ?"
            params.append(until)
        sql += " ORDER BY occurred_at DESC LIMIT ?"
        params.append(int(limit))
        with self._lock:
            rows = self._conn.execute(sql, tuple(params)).fetchall()
        return [json.loads(r["event_json"]) for r in rows]
