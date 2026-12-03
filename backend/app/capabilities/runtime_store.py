from __future__ import annotations

from dataclasses import replace
import json
from pathlib import Path
import sqlite3
import threading
from typing import Any

from backend.app.audit.events import redact_text, redact_value
from backend.app.connectors.models import OperationalConnectorBinding
from backend.app.policies.context import RequestContext

from .integrity import (
    DeployedToolPackage,
    PackageIntegrityError,
    stable_prefixed_id,
    utc_now_iso,
    verify_deployed_package,
)


class SlotNotFoundError(LookupError):
    """Raised when a target tool slot or historical version does not exist in scope."""


class SqliteRuntimeStore:
    """Independent SQLite WAL runtime store decoupled from control-plane DB and source repos."""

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
                CREATE TABLE IF NOT EXISTS deployed_tool_packages (
                    package_id TEXT PRIMARY KEY,
                    customer_id TEXT NOT NULL,
                    product_id TEXT NOT NULL,
                    environment TEXT NOT NULL,
                    name TEXT NOT NULL,
                    version TEXT NOT NULL,
                    artifact_id TEXT NOT NULL,
                    revision_number INTEGER NOT NULL,
                    package_digest TEXT NOT NULL,
                    package_json TEXT NOT NULL,
                    deployed_at TEXT NOT NULL,
                    deployed_by TEXT NOT NULL,
                    UNIQUE (customer_id, product_id, environment, name, version)
                );

                CREATE TABLE IF NOT EXISTS tool_deployment_slots (
                    customer_id TEXT NOT NULL,
                    product_id TEXT NOT NULL,
                    environment TEXT NOT NULL,
                    name TEXT NOT NULL,
                    active_version TEXT,
                    active_package_digest TEXT,
                    status TEXT NOT NULL CHECK (status IN ('active', 'revoked', 'deprecated')),
                    updated_at TEXT NOT NULL,
                    updated_by TEXT NOT NULL,
                    last_reason TEXT NOT NULL DEFAULT '',
                    PRIMARY KEY (customer_id, product_id, environment, name)
                );

                CREATE TABLE IF NOT EXISTS connector_bindings (
                    binding_id TEXT PRIMARY KEY,
                    customer_id TEXT NOT NULL,
                    product_id TEXT NOT NULL,
                    environment TEXT NOT NULL,
                    interface_name TEXT NOT NULL,
                    binding_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    UNIQUE (customer_id, product_id, environment, interface_name)
                );

                CREATE TABLE IF NOT EXISTS lifecycle_events (
                    event_id TEXT PRIMARY KEY,
                    action TEXT NOT NULL CHECK (action IN ('activate', 'revoke', 'rollback', 'deprecate')),
                    actor_id TEXT NOT NULL,
                    customer_id TEXT NOT NULL,
                    product_id TEXT NOT NULL,
                    environment TEXT NOT NULL,
                    tool_name TEXT NOT NULL,
                    from_version TEXT,
                    to_version TEXT,
                    package_digest TEXT,
                    reason TEXT NOT NULL,
                    trace_id TEXT NOT NULL,
                    occurred_at TEXT NOT NULL,
                    event_json TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_lifecycle_slot
                    ON lifecycle_events (customer_id, product_id, environment, tool_name, occurred_at);

                CREATE TABLE IF NOT EXISTS pending_capability_requests (
                    request_id TEXT PRIMARY KEY,
                    trace_id TEXT NOT NULL,
                    actor_id TEXT NOT NULL,
                    agent_id TEXT NOT NULL DEFAULT '',
                    customer_id TEXT NOT NULL,
                    product_id TEXT NOT NULL,
                    environment TEXT NOT NULL,
                    requested_capability TEXT NOT NULL,
                    reason TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'pending_provisioning',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS runtime_audit_events (
                    seq INTEGER PRIMARY KEY AUTOINCREMENT,
                    event_id TEXT NOT NULL UNIQUE,
                    trace_id TEXT NOT NULL,
                    customer_id TEXT NOT NULL,
                    product_id TEXT NOT NULL,
                    environment TEXT NOT NULL,
                    actor_id TEXT NOT NULL,
                    agent_id TEXT NOT NULL DEFAULT '',
                    action TEXT NOT NULL,
                    tool_name TEXT NOT NULL DEFAULT '',
                    tool_version TEXT NOT NULL DEFAULT '',
                    outcome TEXT NOT NULL,
                    source TEXT NOT NULL DEFAULT '',
                    latency_ms REAL,
                    payload_bytes INTEGER,
                    occurred_at TEXT NOT NULL,
                    event_json TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_runtime_audit_trace
                    ON runtime_audit_events (trace_id, seq);

                CREATE INDEX IF NOT EXISTS idx_runtime_audit_scope
                    ON runtime_audit_events (customer_id, product_id, environment, occurred_at);
                """
            )

    def _begin_immediate(self) -> None:
        self._conn.execute("BEGIN IMMEDIATE;")

    def activate_package(
        self,
        package: DeployedToolPackage,
        *,
        actor_id: str,
        actor_roles: tuple[str, ...],
        trace_id: str,
        reason: str = "Activated verified tool package.",
    ) -> dict[str, Any]:
        verify_deployed_package(package)
        now = utc_now_iso()
        stored_pkg = replace(
            package,
            deployed_at=package.deployed_at or now,
            deployed_by=package.deployed_by or actor_id,
        )
        pkg_json = json.dumps(stored_pkg.to_dict(), sort_keys=True, separators=(",", ":"), ensure_ascii=True)

        with self._lock:
            self._begin_immediate()
            try:
                existing_pkg = self._conn.execute(
                    """
                    SELECT package_digest FROM deployed_tool_packages
                    WHERE customer_id = ? AND product_id = ? AND environment = ? AND name = ? AND version = ?
                    """,
                    (
                        stored_pkg.customer_id,
                        stored_pkg.product_id,
                        stored_pkg.environment,
                        stored_pkg.name,
                        stored_pkg.version,
                    ),
                ).fetchone()
                if existing_pkg is not None:
                    if existing_pkg["package_digest"] != stored_pkg.package_digest:
                        raise PackageIntegrityError(
                            f"version {stored_pkg.version} already deployed with a different digest; "
                            "versions are immutable"
                        )
                else:
                    self._conn.execute(
                        """
                        INSERT INTO deployed_tool_packages (
                            package_id, customer_id, product_id, environment, name, version,
                            artifact_id, revision_number, package_digest, package_json,
                            deployed_at, deployed_by
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            stored_pkg.package_id,
                            stored_pkg.customer_id,
                            stored_pkg.product_id,
                            stored_pkg.environment,
                            stored_pkg.name,
                            stored_pkg.version,
                            stored_pkg.artifact_id,
                            stored_pkg.revision_number,
                            stored_pkg.package_digest,
                            pkg_json,
                            stored_pkg.deployed_at,
                            stored_pkg.deployed_by,
                        ),
                    )

                slot = self._conn.execute(
                    """
                    SELECT active_version FROM tool_deployment_slots
                    WHERE customer_id = ? AND product_id = ? AND environment = ? AND name = ?
                    """,
                    (stored_pkg.customer_id, stored_pkg.product_id, stored_pkg.environment, stored_pkg.name),
                ).fetchone()
                from_version = slot["active_version"] if slot is not None else None

                self._conn.execute(
                    """
                    INSERT INTO tool_deployment_slots (
                        customer_id, product_id, environment, name,
                        active_version, active_package_digest, status, updated_at, updated_by, last_reason
                    ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
                    ON CONFLICT(customer_id, product_id, environment, name) DO UPDATE SET
                        active_version = excluded.active_version,
                        active_package_digest = excluded.active_package_digest,
                        status = 'active',
                        updated_at = excluded.updated_at,
                        updated_by = excluded.updated_by,
                        last_reason = excluded.last_reason
                    """,
                    (
                        stored_pkg.customer_id,
                        stored_pkg.product_id,
                        stored_pkg.environment,
                        stored_pkg.name,
                        stored_pkg.version,
                        stored_pkg.package_digest,
                        now,
                        actor_id,
                        redact_text(reason),
                    ),
                )

                event = self._record_lifecycle_event_locked(
                    action="activate",
                    actor_id=actor_id,
                    actor_roles=actor_roles,
                    customer_id=stored_pkg.customer_id,
                    product_id=stored_pkg.product_id,
                    environment=stored_pkg.environment,
                    tool_name=stored_pkg.name,
                    from_version=from_version,
                    to_version=stored_pkg.version,
                    package_digest=stored_pkg.package_digest,
                    reason=reason,
                    trace_id=trace_id,
                    occurred_at=now,
                )
                self._conn.execute("COMMIT;")
            except Exception:
                self._conn.execute("ROLLBACK;")
                raise

        return {
            "status": "active",
            "tool_name": stored_pkg.name,
            "active_version": stored_pkg.version,
            "previous_version": from_version,
            "package_digest": stored_pkg.package_digest,
            "event": event,
        }

    def revoke_tool(
        self,
        *,
        customer_id: str,
        product_id: str,
        environment: str,
        tool_name: str,
        actor_id: str,
        actor_roles: tuple[str, ...],
        trace_id: str,
        reason: str,
    ) -> dict[str, Any]:
        return self._deactivate_slot(
            action="revoke",
            target_status="revoked",
            customer_id=customer_id,
            product_id=product_id,
            environment=environment,
            tool_name=tool_name,
            actor_id=actor_id,
            actor_roles=actor_roles,
            trace_id=trace_id,
            reason=reason,
        )

    def deprecate_tool(
        self,
        *,
        customer_id: str,
        product_id: str,
        environment: str,
        tool_name: str,
        actor_id: str,
        actor_roles: tuple[str, ...],
        trace_id: str,
        reason: str,
    ) -> dict[str, Any]:
        return self._deactivate_slot(
            action="deprecate",
            target_status="deprecated",
            customer_id=customer_id,
            product_id=product_id,
            environment=environment,
            tool_name=tool_name,
            actor_id=actor_id,
            actor_roles=actor_roles,
            trace_id=trace_id,
            reason=reason,
        )

    def _deactivate_slot(
        self,
        *,
        action: str,
        target_status: str,
        customer_id: str,
        product_id: str,
        environment: str,
        tool_name: str,
        actor_id: str,
        actor_roles: tuple[str, ...],
        trace_id: str,
        reason: str,
    ) -> dict[str, Any]:
        now = utc_now_iso()
        with self._lock:
            self._begin_immediate()
            try:
                slot = self._conn.execute(
                    """
                    SELECT active_version, active_package_digest, status FROM tool_deployment_slots
                    WHERE customer_id = ? AND product_id = ? AND environment = ? AND name = ?
                    """,
                    (customer_id, product_id, environment, tool_name),
                ).fetchone()
                if slot is None:
                    raise SlotNotFoundError(f"tool slot not found in scope: {tool_name}")
                from_version = slot["active_version"]

                self._conn.execute(
                    """
                    UPDATE tool_deployment_slots
                    SET active_version = NULL,
                        active_package_digest = NULL,
                        status = ?,
                        updated_at = ?,
                        updated_by = ?,
                        last_reason = ?
                    WHERE customer_id = ? AND product_id = ? AND environment = ? AND name = ?
                    """,
                    (
                        target_status,
                        now,
                        actor_id,
                        redact_text(reason),
                        customer_id,
                        product_id,
                        environment,
                        tool_name,
                    ),
                )
                event = self._record_lifecycle_event_locked(
                    action=action,
                    actor_id=actor_id,
                    actor_roles=actor_roles,
                    customer_id=customer_id,
                    product_id=product_id,
                    environment=environment,
                    tool_name=tool_name,
                    from_version=from_version,
                    to_version=None,
                    package_digest=None,
                    reason=reason,
                    trace_id=trace_id,
                    occurred_at=now,
                )
                self._conn.execute("COMMIT;")
            except Exception:
                self._conn.execute("ROLLBACK;")
                raise

        return {
            "status": target_status,
            "tool_name": tool_name,
            "previous_version": from_version,
            "active_version": None,
            "event": event,
        }

    def rollback_tool(
        self,
        *,
        customer_id: str,
        product_id: str,
        environment: str,
        tool_name: str,
        target_version: str,
        actor_id: str,
        actor_roles: tuple[str, ...],
        trace_id: str,
        reason: str,
    ) -> dict[str, Any]:
        now = utc_now_iso()
        with self._lock:
            self._begin_immediate()
            try:
                pkg_row = self._conn.execute(
                    """
                    SELECT package_json FROM deployed_tool_packages
                    WHERE customer_id = ? AND product_id = ? AND environment = ?
                      AND name = ? AND version = ?
                    """,
                    (customer_id, product_id, environment, tool_name, target_version),
                ).fetchone()
                if pkg_row is None:
                    raise SlotNotFoundError(
                        f"target version {target_version!r} not found for tool {tool_name!r} in scope"
                    )
                target_pkg = DeployedToolPackage.from_dict(json.loads(pkg_row["package_json"]))
                verify_deployed_package(target_pkg)

                slot = self._conn.execute(
                    """
                    SELECT active_version FROM tool_deployment_slots
                    WHERE customer_id = ? AND product_id = ? AND environment = ? AND name = ?
                    """,
                    (customer_id, product_id, environment, tool_name),
                ).fetchone()
                from_version = slot["active_version"] if slot is not None else None

                self._conn.execute(
                    """
                    INSERT INTO tool_deployment_slots (
                        customer_id, product_id, environment, name,
                        active_version, active_package_digest, status, updated_at, updated_by, last_reason
                    ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
                    ON CONFLICT(customer_id, product_id, environment, name) DO UPDATE SET
                        active_version = excluded.active_version,
                        active_package_digest = excluded.active_package_digest,
                        status = 'active',
                        updated_at = excluded.updated_at,
                        updated_by = excluded.updated_by,
                        last_reason = excluded.last_reason
                    """,
                    (
                        customer_id,
                        product_id,
                        environment,
                        tool_name,
                        target_pkg.version,
                        target_pkg.package_digest,
                        now,
                        actor_id,
                        redact_text(reason),
                    ),
                )
                event = self._record_lifecycle_event_locked(
                    action="rollback",
                    actor_id=actor_id,
                    actor_roles=actor_roles,
                    customer_id=customer_id,
                    product_id=product_id,
                    environment=environment,
                    tool_name=tool_name,
                    from_version=from_version,
                    to_version=target_pkg.version,
                    package_digest=target_pkg.package_digest,
                    reason=reason,
                    trace_id=trace_id,
                    occurred_at=now,
                )
                self._conn.execute("COMMIT;")
            except Exception:
                self._conn.execute("ROLLBACK;")
                raise

        return {
            "status": "active",
            "tool_name": tool_name,
            "previous_version": from_version,
            "active_version": target_pkg.version,
            "package_digest": target_pkg.package_digest,
            "event": event,
        }

    def _record_lifecycle_event_locked(
        self,
        *,
        action: str,
        actor_id: str,
        actor_roles: tuple[str, ...],
        customer_id: str,
        product_id: str,
        environment: str,
        tool_name: str,
        from_version: str | None,
        to_version: str | None,
        package_digest: str | None,
        reason: str,
        trace_id: str,
        occurred_at: str,
    ) -> dict[str, Any]:
        safe_reason = redact_text(reason)
        event_id = stable_prefixed_id(
            "lce",
            [action, actor_id, customer_id, product_id, environment, tool_name, from_version, to_version, occurred_at],
        )
        event_doc = {
            "event_id": event_id,
            "action": action,
            "actor_id": actor_id,
            "actor_roles": sorted(actor_roles),
            "customer_id": customer_id,
            "product_id": product_id,
            "environment": environment,
            "tool_name": tool_name,
            "from_version": from_version,
            "to_version": to_version,
            "package_digest": package_digest,
            "reason": safe_reason,
            "trace_id": trace_id,
            "occurred_at": occurred_at,
        }
        self._conn.execute(
            """
            INSERT INTO lifecycle_events (
                event_id, action, actor_id, customer_id, product_id, environment,
                tool_name, from_version, to_version, package_digest, reason,
                trace_id, occurred_at, event_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                event_id,
                action,
                actor_id,
                customer_id,
                product_id,
                environment,
                tool_name,
                from_version,
                to_version,
                package_digest,
                safe_reason,
                trace_id,
                occurred_at,
                json.dumps(event_doc, sort_keys=True, separators=(",", ":"), ensure_ascii=True),
            ),
        )
        return event_doc

    def list_lifecycle_events(
        self,
        *,
        customer_id: str,
        product_id: str,
        environment: str,
        tool_name: str | None = None,
    ) -> list[dict[str, Any]]:
        with self._lock:
            if tool_name:
                rows = self._conn.execute(
                    """
                    SELECT event_json FROM lifecycle_events
                    WHERE customer_id = ? AND product_id = ? AND environment = ? AND tool_name = ?
                    ORDER BY occurred_at ASC
                    """,
                    (customer_id, product_id, environment, tool_name),
                ).fetchall()
            else:
                rows = self._conn.execute(
                    """
                    SELECT event_json FROM lifecycle_events
                    WHERE customer_id = ? AND product_id = ? AND environment = ?
                    ORDER BY occurred_at ASC
                    """,
                    (customer_id, product_id, environment),
                ).fetchall()
        return [json.loads(r["event_json"]) for r in rows]

    def get_active_package(
        self,
        *,
        customer_id: str,
        product_id: str,
        environment: str,
        tool_name: str,
    ) -> DeployedToolPackage | None:
        with self._lock:
            row = self._conn.execute(
                """
                SELECT p.package_json
                FROM tool_deployment_slots s
                JOIN deployed_tool_packages p
                  ON p.customer_id = s.customer_id
                 AND p.product_id = s.product_id
                 AND p.environment = s.environment
                 AND p.name = s.name
                 AND p.version = s.active_version
                WHERE s.customer_id = ? AND s.product_id = ? AND s.environment = ?
                  AND s.name = ? AND s.status = 'active'
                """,
                (customer_id, product_id, environment, tool_name),
            ).fetchone()
        if row is None:
            return None
        pkg = DeployedToolPackage.from_dict(json.loads(row["package_json"]))
        verify_deployed_package(pkg)
        return pkg

    def discover_active_tools(
        self,
        *,
        customer_id: str,
        product_id: str,
        environment: str,
        permissions: frozenset[str],
        name: str | None = None,
    ) -> list[DeployedToolPackage]:
        with self._lock:
            if name:
                rows = self._conn.execute(
                    """
                    SELECT p.package_json
                    FROM tool_deployment_slots s
                    JOIN deployed_tool_packages p
                      ON p.customer_id = s.customer_id
                     AND p.product_id = s.product_id
                     AND p.environment = s.environment
                     AND p.name = s.name
                     AND p.version = s.active_version
                    WHERE s.customer_id = ? AND s.product_id = ? AND s.environment = ?
                      AND s.status = 'active' AND s.name = ?
                    ORDER BY s.name ASC
                    """,
                    (customer_id, product_id, environment, name),
                ).fetchall()
            else:
                rows = self._conn.execute(
                    """
                    SELECT p.package_json
                    FROM tool_deployment_slots s
                    JOIN deployed_tool_packages p
                      ON p.customer_id = s.customer_id
                     AND p.product_id = s.product_id
                     AND p.environment = s.environment
                     AND p.name = s.name
                     AND p.version = s.active_version
                    WHERE s.customer_id = ? AND s.product_id = ? AND s.environment = ?
                      AND s.status = 'active'
                    ORDER BY s.name ASC
                    """,
                    (customer_id, product_id, environment),
                ).fetchall()
        results: list[DeployedToolPackage] = []
        for row in rows:
            pkg = DeployedToolPackage.from_dict(json.loads(row["package_json"]))
            verify_deployed_package(pkg)
            if set(pkg.permissions).issubset(permissions):
                results.append(pkg)
        return results

    def discover(self, context: RequestContext, name: str | None = None) -> list[dict[str, Any]]:
        """CapabilityRegistry-compatible projection adhering to `capability-registry.schema.json`."""
        packages = self.discover_active_tools(
            customer_id=context.customer_id,
            product_id=context.product_id,
            environment=context.environment,
            permissions=context.permissions,
            name=name,
        )
        entries: list[dict[str, Any]] = []
        for pkg in packages:
            capability_id = stable_prefixed_id(
                "cap", [pkg.customer_id, pkg.product_id, pkg.environment, pkg.name, pkg.artifact_id]
            )
            entries.append(
                {
                    "capability_id": capability_id,
                    "name": pkg.name,
                    "artifact_id": pkg.artifact_id,
                    "customer_id": pkg.customer_id,
                    "product_id": pkg.product_id,
                    "environment": pkg.environment,
                    "permissions": list(pkg.permissions),
                    "transport": "mcp",
                    "status": "active",
                    "source_commit": pkg.source_commit,
                    "graph_id": pkg.graph_id,
                }
            )
        return entries

    def upsert_connector_binding(self, binding: OperationalConnectorBinding) -> None:
        now = utc_now_iso()
        binding_json = json.dumps(binding.to_dict(), sort_keys=True, separators=(",", ":"), ensure_ascii=True)
        with self._lock:
            self._begin_immediate()
            try:
                self._conn.execute(
                    """
                    INSERT INTO connector_bindings (
                        binding_id, customer_id, product_id, environment, interface_name, binding_json, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(customer_id, product_id, environment, interface_name) DO UPDATE SET
                        binding_id = excluded.binding_id,
                        binding_json = excluded.binding_json,
                        updated_at = excluded.updated_at
                    """,
                    (
                        binding.binding_id,
                        binding.customer_id,
                        binding.product_id,
                        binding.environment,
                        binding.interface_name,
                        binding_json,
                        now,
                    ),
                )
                self._conn.execute("COMMIT;")
            except Exception:
                self._conn.execute("ROLLBACK;")
                raise

    def get_connector_binding(
        self,
        *,
        customer_id: str,
        product_id: str,
        environment: str,
        interface_name: str,
    ) -> OperationalConnectorBinding | None:
        with self._lock:
            row = self._conn.execute(
                """
                SELECT binding_json FROM connector_bindings
                WHERE customer_id = ? AND product_id = ? AND environment = ? AND interface_name = ?
                """,
                (customer_id, product_id, environment, interface_name),
            ).fetchone()
        if row is None:
            return None
        return OperationalConnectorBinding.from_dict(json.loads(row["binding_json"]))

    def enqueue_capability_request(
        self,
        *,
        trace_id: str,
        actor_id: str,
        agent_id: str,
        customer_id: str,
        product_id: str,
        environment: str,
        requested_capability: str,
        reason: str,
    ) -> dict[str, Any]:
        now = utc_now_iso()
        safe_reason = redact_text(reason)
        req_id = stable_prefixed_id(
            "capreq",
            [trace_id, actor_id, customer_id, product_id, environment, requested_capability, now],
        )
        record = {
            "request_id": req_id,
            "trace_id": trace_id,
            "actor_id": actor_id,
            "agent_id": agent_id,
            "customer_id": customer_id,
            "product_id": product_id,
            "environment": environment,
            "requested_capability": requested_capability,
            "reason": safe_reason,
            "status": "pending_provisioning",
            "created_at": now,
        }
        with self._lock:
            self._begin_immediate()
            try:
                self._conn.execute(
                    """
                    INSERT INTO pending_capability_requests (
                        request_id, trace_id, actor_id, agent_id, customer_id, product_id,
                        environment, requested_capability, reason, status, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_provisioning', ?)
                    """,
                    (
                        req_id,
                        trace_id,
                        actor_id,
                        agent_id,
                        customer_id,
                        product_id,
                        environment,
                        requested_capability,
                        safe_reason,
                        now,
                    ),
                )
                self._conn.execute("COMMIT;")
            except Exception:
                self._conn.execute("ROLLBACK;")
                raise
        return record

    def list_pending_capability_requests(
        self,
        *,
        customer_id: str,
        product_id: str,
        environment: str,
    ) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT request_id, trace_id, actor_id, agent_id, customer_id, product_id,
                       environment, requested_capability, reason, status, created_at
                FROM pending_capability_requests
                WHERE customer_id = ? AND product_id = ? AND environment = ?
                ORDER BY created_at ASC
                """,
                (customer_id, product_id, environment),
            ).fetchall()
        return [dict(r) for r in rows]

    def append_audit_event(self, event: dict[str, Any]) -> None:
        now = str(event.get("occurred_at") or utc_now_iso())
        redacted_event = redact_value(dict(event))
        redacted_event["occurred_at"] = now
        event_id = str(
            redacted_event.get("event_id")
            or stable_prefixed_id(
                "raud",
                [
                    redacted_event.get("trace_id", ""),
                    redacted_event.get("action", ""),
                    redacted_event.get("tool_name", ""),
                    redacted_event.get("outcome", ""),
                    now,
                    id(redacted_event),
                ],
            )
        )
        redacted_event["event_id"] = event_id
        event_json = json.dumps(redacted_event, sort_keys=True, separators=(",", ":"), ensure_ascii=True)

        with self._lock:
            self._begin_immediate()
            try:
                self._conn.execute(
                    """
                    INSERT INTO runtime_audit_events (
                        event_id, trace_id, customer_id, product_id, environment,
                        actor_id, agent_id, action, tool_name, tool_version,
                        outcome, source, latency_ms, payload_bytes, occurred_at, event_json
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        event_id,
                        str(redacted_event.get("trace_id", "")),
                        str(redacted_event.get("customer_id", "")),
                        str(redacted_event.get("product_id", "")),
                        str(redacted_event.get("environment", "")),
                        str(redacted_event.get("actor_id", "")),
                        str(redacted_event.get("agent_id", "")),
                        str(redacted_event.get("action", "")),
                        str(redacted_event.get("tool_name", "")),
                        str(redacted_event.get("tool_version", "")),
                        str(redacted_event.get("outcome", "")),
                        str(redacted_event.get("source", "")),
                        redacted_event.get("latency_ms"),
                        redacted_event.get("payload_bytes"),
                        now,
                        event_json,
                    ),
                )
                self._conn.execute("COMMIT;")
            except Exception:
                self._conn.execute("ROLLBACK;")
                raise

    def query_audit_by_trace(
        self,
        *,
        customer_id: str,
        product_id: str,
        environment: str,
        trace_id: str,
    ) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT event_json FROM runtime_audit_events
                WHERE customer_id = ? AND product_id = ? AND environment = ? AND trace_id = ?
                ORDER BY seq ASC
                """,
                (customer_id, product_id, environment, trace_id),
            ).fetchall()
        return [json.loads(r["event_json"]) for r in rows]
