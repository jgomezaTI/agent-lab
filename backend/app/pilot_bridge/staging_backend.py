from __future__ import annotations

import copy
import json
import threading
from typing import Any, Mapping
import urllib.error
import urllib.parse
import urllib.request

from .models import utc_now_iso


class InMemoryPilotStagingBackend:
    """Deterministic staging double of the real pilot product supporting composite (tenant_id, product_id) isolation,
    injectable partial-write failures, and schema-drift simulation for offline CI (008 FR-001..FR-003)."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._entities: dict[tuple[str, str, str], dict[str, Any]] = {}
        self._milestones: dict[tuple[str, str, str], dict[str, Any]] = {}
        self._pending: dict[tuple[str, str], list[dict[str, Any]]] = {}
        self._fail_on_records: set[tuple[str, str, str]] = set()
        self._inject_drift_on: set[tuple[str, str, str]] = set()
        self.compensated_records: list[tuple[str, str, str]] = []

    def seed_entity(
        self,
        *,
        tenant_id: str,
        product_id: str,
        entity_id: str,
        entity_type: str,
        status: str,
        owner_actor_id: str,
        summary_attributes: Mapping[str, Any] | None = None,
    ) -> None:
        with self._lock:
            self._entities[(tenant_id, product_id, entity_id)] = {
                "tenant_id": tenant_id,
                "product_id": product_id,
                "entity_id": entity_id,
                "entity_type": entity_type,
                "status": status,
                "owner_actor_id": owner_actor_id,
                "updated_at": utc_now_iso(),
                "summary_attributes": dict(summary_attributes or {}),
            }

    def seed_milestones(
        self,
        *,
        tenant_id: str,
        product_id: str,
        scope_id: str,
        milestones: list[dict[str, Any]],
        timezone_name: str = "America/Santiago",
    ) -> None:
        with self._lock:
            self._milestones[(tenant_id, product_id, scope_id)] = {
                "milestones": copy.deepcopy(milestones),
                "timezone": timezone_name,
            }

    def seed_pending_item(
        self,
        *,
        tenant_id: str,
        product_id: str,
        item: dict[str, Any],
    ) -> None:
        with self._lock:
            self._pending.setdefault((tenant_id, product_id), []).append(copy.deepcopy(item))

    def inject_write_failure(self, *, tenant_id: str, product_id: str, record_id: str) -> None:
        with self._lock:
            self._fail_on_records.add((tenant_id, product_id, record_id))

    def inject_schema_drift(self, *, tenant_id: str, product_id: str, entity_id: str) -> None:
        with self._lock:
            self._inject_drift_on.add((tenant_id, product_id, entity_id))

    def fetch_entity_state(
        self,
        *,
        tenant_id: str,
        product_id: str,
        entity_id: str,
        entity_type: str | None = None,
    ) -> dict[str, Any] | None:
        with self._lock:
            rec = self._entities.get((tenant_id, product_id, entity_id))
            if rec is None:
                return None
            if entity_type and rec["entity_type"] != entity_type:
                return None
            out = copy.deepcopy(rec)
            if (tenant_id, product_id, entity_id) in self._inject_drift_on:
                out["undeclared_internal_ssn"] = "123-45-6789"
            return out

    def fetch_milestone_dates(
        self,
        *,
        tenant_id: str,
        product_id: str,
        scope_id: str,
    ) -> dict[str, Any]:
        with self._lock:
            data = self._milestones.get((tenant_id, product_id, scope_id))
            return copy.deepcopy(data) if data is not None else {"milestones": [], "timezone": "UTC"}

    def fetch_pending_items(
        self,
        *,
        tenant_id: str,
        product_id: str,
        actor_id: str | None = None,
    ) -> list[dict[str, Any]]:
        with self._lock:
            items = list(self._pending.get((tenant_id, product_id), []))
        if actor_id is not None:
            items = [i for i in items if i.get("owner_actor_id") == actor_id]
        return copy.deepcopy(items)

    def apply_record_update(
        self,
        *,
        tenant_id: str,
        product_id: str,
        record_id: str,
        updates: Mapping[str, Any],
    ) -> dict[str, Any]:
        key = (tenant_id, product_id, record_id)
        with self._lock:
            if key in self._fail_on_records:
                raise RuntimeError(f"simulated staging product failure on record '{record_id}'")
            rec = self._entities.get(key)
            if rec is None:
                raise KeyError(f"record '{record_id}' not found in ({tenant_id}, {product_id})")
            previous = copy.deepcopy(rec)
            attrs = dict(rec.get("summary_attributes") or {})
            for k, v in updates.items():
                if k == "status":
                    rec["status"] = str(v)
                else:
                    attrs[k] = v
            rec["summary_attributes"] = attrs
            rec["updated_at"] = utc_now_iso()
            return previous

    def compensate_record_update(
        self,
        *,
        tenant_id: str,
        product_id: str,
        record_id: str,
        previous_snapshot: Mapping[str, Any],
    ) -> None:
        key = (tenant_id, product_id, record_id)
        with self._lock:
            self._entities[key] = copy.deepcopy(dict(previous_snapshot))
            self.compensated_records.append(key)


class HttpPilotStagingBackend:
    """Stdlib HTTPS staging client connecting PilotProductBridgeService to a real external product staging API."""

    def __init__(
        self,
        *,
        base_url: str,
        api_key: str,
        production_mode: bool = False,
        timeout_seconds: float = 5.0,
    ) -> None:
        clean = base_url.rstrip("/")
        parsed = urllib.parse.urlsplit(clean)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            raise ValueError(f"invalid staging base_url: {base_url!r}")
        if production_mode and parsed.scheme != "https":
            raise ValueError("production_mode requires HTTPS (TLS) for pilot staging backend")
        self.base_url = clean
        self._api_key = api_key
        self.timeout_seconds = float(timeout_seconds)

    def _call(self, method: str, path: str, payload: dict[str, Any] | None = None) -> Any:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
        headers = {
            "Accept": "application/json",
            "Content-Type": "application/json",
            "X-Bridge-Api-Key": self._api_key,
        }
        req = urllib.request.Request(f"{self.base_url}{path}", data=data, headers=headers, method=method)
        with urllib.request.urlopen(req, timeout=self.timeout_seconds) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw.strip() else {}

    def fetch_entity_state(self, *, tenant_id: str, product_id: str, entity_id: str, entity_type: str | None = None) -> dict[str, Any] | None:
        try:
            return self._call(
                "POST",
                "/staging/entity-state",
                {"tenant_id": tenant_id, "product_id": product_id, "entity_id": entity_id, "entity_type": entity_type},
            )
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                return None
            raise

    def fetch_milestone_dates(self, *, tenant_id: str, product_id: str, scope_id: str) -> dict[str, Any]:
        return self._call("POST", "/staging/milestones", {"tenant_id": tenant_id, "product_id": product_id, "scope_id": scope_id})

    def fetch_pending_items(self, *, tenant_id: str, product_id: str, actor_id: str | None = None) -> list[dict[str, Any]]:
        res = self._call("POST", "/staging/pending-items", {"tenant_id": tenant_id, "product_id": product_id, "actor_id": actor_id})
        return list(res.get("items") or []) if isinstance(res, dict) else []

    def apply_record_update(self, *, tenant_id: str, product_id: str, record_id: str, updates: Mapping[str, Any]) -> dict[str, Any]:
        return self._call(
            "POST",
            "/staging/apply-update",
            {"tenant_id": tenant_id, "product_id": product_id, "record_id": record_id, "updates": dict(updates)},
        )

    def compensate_record_update(self, *, tenant_id: str, product_id: str, record_id: str, previous_snapshot: Mapping[str, Any]) -> None:
        self._call(
            "POST",
            "/staging/compensate-update",
            {
                "tenant_id": tenant_id,
                "product_id": product_id,
                "record_id": record_id,
                "previous_snapshot": dict(previous_snapshot),
            },
        )
