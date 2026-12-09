from __future__ import annotations

import hashlib
import hmac
import json
import time
from typing import Any, Mapping
import urllib.error
import urllib.parse
import urllib.request
import uuid

from .models import utc_now_iso


def _validate_base_url(base_url: str, *, production_mode: bool, label: str) -> str:
    clean = base_url.rstrip("/")
    parsed = urllib.parse.urlsplit(clean)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise ValueError(f"invalid {label} base_url: {base_url!r}")
    if production_mode and parsed.scheme != "https":
        raise ValueError(f"production_mode requires HTTPS (TLS) for {label}")
    return clean


def sign_ticketera_widget_request(
    *,
    method: str,
    request_uri: str,
    body_text: str,
    widget_key: str,
    signing_secret: str,
    idempotency_key: str,
    timestamp: int | None = None,
    nonce: str | None = None,
) -> dict[str, str]:
    """Produce exact HMAC-SHA256 headers verified by MAS-Consultores/mas-ticketera AuthenticateWidgetRequest.php."""
    ts = str(int(time.time()) if timestamp is None else int(timestamp))
    n = nonce or f"ag_{uuid.uuid4().hex[:20]}"
    verb = method.upper()
    canonical = ".".join((ts, n, verb, request_uri, body_text))
    sig_hex = hmac.new(signing_secret.encode("utf-8"), canonical.encode("utf-8"), hashlib.sha256).hexdigest()
    return {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "X-Widget-Key": widget_key,
        "X-Widget-Timestamp": ts,
        "X-Widget-Nonce": n,
        "X-Widget-Signature": f"sha256={sig_hex}",
        "X-Idempotency-Key": idempotency_key,
    }


class MoodleClientAdminBackend:
    """PilotProductBackendPort adapter speaking real Moodle External Web Services for MAS-Consultores/masclientadmin."""

    ALLOWED_FUNCTIONS = frozenset(
        {
            "local_masclientadmin_get_progress_state",
            "local_masclientadmin_get_enrollment_batches",
            "local_masclientadmin_set_supervisor_designation",
        }
    )

    def __init__(
        self,
        *,
        base_url: str,
        wstoken: str,
        production_mode: bool = False,
        timeout_seconds: float = 8.0,
    ) -> None:
        self.base_url = _validate_base_url(base_url, production_mode=production_mode, label="MoodleClientAdminBackend")
        if not wstoken.strip():
            raise ValueError("MoodleClientAdminBackend requires non-empty wstoken")
        self._wstoken = wstoken.strip()
        self.timeout_seconds = float(timeout_seconds)

    def _call_ws(self, wsfunction: str, params: Mapping[str, Any]) -> Any:
        if wsfunction not in self.ALLOWED_FUNCTIONS:
            raise PermissionError(f"Moodle wsfunction '{wsfunction}' is not in strict bridge allowlist")
        form: dict[str, str] = {
            "wstoken": self._wstoken,
            "wsfunction": wsfunction,
            "moodlewsrestformat": "json",
        }
        for k, v in params.items():
            if v is not None:
                form[str(k)] = str(v)
        encoded = urllib.parse.urlencode(form).encode("utf-8")
        req = urllib.request.Request(
            f"{self.base_url}/webservice/rest/server.php",
            data=encoded,
            headers={
                "Content-Type": "application/x-www-form-urlencoded",
                "Accept": "application/json",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=self.timeout_seconds) as resp:
            raw = resp.read().decode("utf-8")
            parsed = json.loads(raw) if raw.strip() else {}
        if isinstance(parsed, dict) and ("exception" in parsed or "errorcode" in parsed):
            code = str(parsed.get("errorcode") or parsed.get("exception") or "moodle_ws_error")
            msg = str(parsed.get("message") or "Moodle external function failed")
            raise RuntimeError(f"Moodle WS error ({code}): {msg}")
        return parsed

    @staticmethod
    def _parse_formation_entity(entity_id: str, entity_type: str | None) -> tuple[str, int]:
        # Accept formats like "course:42", "malla:7", "bundle:12", or bare numeric "42"
        clean = entity_id.strip()
        if ":" in clean:
            kind, raw_id = clean.split(":", 1)
            return kind.strip().lower(), int(raw_id.strip())
        kind = (entity_type or "course").strip().lower()
        digits = "".join(ch for ch in clean if ch.isdigit())
        if not digits:
            raise ValueError(f"Invalid Moodle formation entity_id: {entity_id!r}")
        return kind, int(digits)

    def fetch_entity_state(
        self,
        *,
        tenant_id: str,
        product_id: str,
        entity_id: str,
        entity_type: str | None = None,
    ) -> dict[str, Any] | None:
        formation_type, formation_id = self._parse_formation_entity(entity_id, entity_type)
        origin = "mallas" if formation_type == "malla" else "reports"
        data = self._call_ws(
            "local_masclientadmin_get_progress_state",
            {"type": formation_type, "id": formation_id, "origin": origin, "page": 0},
        )
        if not isinstance(data, dict) or not data.get("context"):
            return None
        ctx = data.get("context") or {}
        summary = data.get("summary") or {}
        rows = data.get("rows") or []
        first_owner = str(rows[0].get("userid")) if rows and isinstance(rows[0], dict) and rows[0].get("userid") else "tenant_admin"
        return {
            "tenant_id": tenant_id,
            "product_id": product_id,
            "entity_id": f"{ctx.get('type', formation_type)}:{ctx.get('id', formation_id)}",
            "entity_type": str(ctx.get("type") or formation_type),
            "status": "active" if int(summary.get("participants", 0)) >= 0 else "unknown",
            "owner_actor_id": first_owner,
            "updated_at": utc_now_iso(),
            "summary_attributes": {
                "name": str(ctx.get("name") or ""),
                "participants": int(summary.get("participants", 0)),
                "averageprogress": summary.get("averageprogress"),
                "counts": dict(summary.get("counts") or {}),
            },
        }

    def fetch_milestone_dates(
        self,
        *,
        tenant_id: str,
        product_id: str,
        scope_id: str,
    ) -> dict[str, Any]:
        del tenant_id, product_id
        formation_type, formation_id = self._parse_formation_entity(scope_id, "course")
        data = self._call_ws(
            "local_masclientadmin_get_enrollment_batches",
            {"type": formation_type, "id": formation_id},
        )
        batches = data.get("batches") if isinstance(data, dict) else (data if isinstance(data, list) else [])
        milestones: list[dict[str, Any]] = []
        for idx, b in enumerate(batches or [], 1):
            if not isinstance(b, dict):
                continue
            milestones.append(
                {
                    "milestone_id": str(b.get("id") or f"batch_{idx}"),
                    "label": str(b.get("reference") or b.get("label") or f"Lote {idx}"),
                    "due_at": str(b.get("due_at") or b.get("timecreated_iso") or utc_now_iso()),
                    "status": str(b.get("status") or "open"),
                }
            )
        return {"milestones": milestones, "timezone": "America/Santiago"}

    def fetch_pending_items(
        self,
        *,
        tenant_id: str,
        product_id: str,
        actor_id: str | None = None,
    ) -> list[dict[str, Any]]:
        del tenant_id, product_id
        data = self._call_ws(
            "local_masclientadmin_get_progress_state",
            {"type": "course", "id": 1, "origin": "reports", "personquery": actor_id or "", "page": 0},
        )
        rows = data.get("rows") if isinstance(data, dict) else []
        pending: list[dict[str, Any]] = []
        for row in rows or []:
            if not isinstance(row, dict):
                continue
            status = str(row.get("status") or "")
            if status not in {"pendiente", "en-progreso"}:
                continue
            owner = str(row.get("userid") or actor_id or "")
            if actor_id and owner != actor_id:
                continue
            pending.append(
                {
                    "item_id": f"moodle_row_{owner}_{row.get('groupid', 0)}",
                    "category": "course_progress",
                    "title": f"Avance pendiente ({row.get('progressdisplay', '0%')})",
                    "status": status,
                    "due_at": str(row.get("enrollmentdate") or utc_now_iso()),
                    "documented_rule_ref": "local_masclientadmin#progress",
                    "owner_actor_id": owner,
                }
            )
        return pending

    def apply_record_update(
        self,
        *,
        tenant_id: str,
        product_id: str,
        record_id: str,
        updates: Mapping[str, Any],
    ) -> dict[str, Any]:
        del tenant_id, product_id
        previous_snapshot = {"record_id": record_id, "issupervisor": int(updates.get("previous_issupervisor", 0))}
        self._call_ws(
            "local_masclientadmin_set_supervisor_designation",
            {
                "userid": int(record_id),
                "issupervisor": int(bool(updates.get("issupervisor", True))),
            },
        )
        return previous_snapshot

    def compensate_record_update(
        self,
        *,
        tenant_id: str,
        product_id: str,
        record_id: str,
        previous_snapshot: Mapping[str, Any],
    ) -> None:
        del tenant_id, product_id
        self._call_ws(
            "local_masclientadmin_set_supervisor_designation",
            {
                "userid": int(record_id),
                "issupervisor": int(previous_snapshot.get("issupervisor", 0)),
            },
        )


class TicketeraPilotBackend:
    """PilotProductBackendPort adapter for MAS-Consultores/mas-ticketera (HMAC widget intake + Jira/Hour-Packages + /reverse)."""

    def __init__(
        self,
        *,
        base_url: str,
        bearer_token: str = "",
        widget_key: str = "",
        widget_signing_secret: str = "",
        production_mode: bool = False,
        timeout_seconds: float = 8.0,
    ) -> None:
        self.base_url = _validate_base_url(base_url, production_mode=production_mode, label="TicketeraPilotBackend")
        self._bearer_token = bearer_token.strip()
        self._widget_key = widget_key.strip()
        self._widget_signing_secret = widget_signing_secret.strip()
        self.timeout_seconds = float(timeout_seconds)

    def _call_json(
        self,
        method: str,
        path: str,
        *,
        payload: Mapping[str, Any] | None = None,
        extra_headers: Mapping[str, str] | None = None,
    ) -> Any:
        body_text = json.dumps(dict(payload), ensure_ascii=False, separators=(",", ":")) if payload is not None else ""
        data = body_text.encode("utf-8") if payload is not None else None
        headers: dict[str, str] = {"Accept": "application/json"}
        if payload is not None:
            headers["Content-Type"] = "application/json"
        if self._bearer_token:
            headers["Authorization"] = f"Bearer {self._bearer_token}"
        if extra_headers:
            headers.update(dict(extra_headers))
        req = urllib.request.Request(f"{self.base_url}{path}", data=data, headers=headers, method=method.upper())
        with urllib.request.urlopen(req, timeout=self.timeout_seconds) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw.strip() else {}

    def submit_signed_intake(
        self,
        *,
        module_key: str,
        request_type_key: str,
        summary: str,
        description: str,
        requester: Mapping[str, Any],
        idempotency_key: str,
    ) -> dict[str, Any]:
        """Submit an intake request to POST /api/intake/requests signed with AuthenticateWidgetRequest.php HMAC."""
        if not self._widget_key or not self._widget_signing_secret:
            raise ValueError("TicketeraPilotBackend requires widget_key and widget_signing_secret for signed intake")
        path = "/api/intake/requests"
        payload = {
            "widget_key": self._widget_key,
            "module_key": module_key,
            "request_type_key": request_type_key,
            "summary": summary,
            "description": description,
            "requester": dict(requester),
            "client_request_id": idempotency_key,
        }
        body_text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        headers = sign_ticketera_widget_request(
            method="POST",
            request_uri=path,
            body_text=body_text,
            widget_key=self._widget_key,
            signing_secret=self._widget_signing_secret,
            idempotency_key=idempotency_key,
        )
        req = urllib.request.Request(
            f"{self.base_url}{path}",
            data=body_text.encode("utf-8"),
            headers=headers,
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=self.timeout_seconds) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw.strip() else {}

    def fetch_entity_state(
        self,
        *,
        tenant_id: str,
        product_id: str,
        entity_id: str,
        entity_type: str | None = None,
    ) -> dict[str, Any] | None:
        kind = (entity_type or "jira_issue").strip().lower()
        path = f"/api/hour-packages/{urllib.parse.quote(entity_id)}" if kind == "hour_package" else f"/api/jira/issues/{urllib.parse.quote(entity_id)}"
        try:
            raw = self._call_json("GET", path)
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                return None
            raise
        if not isinstance(raw, dict):
            return None
        return {
            "tenant_id": tenant_id,
            "product_id": product_id,
            "entity_id": str(raw.get("key") or raw.get("id") or entity_id),
            "entity_type": kind,
            "status": str(raw.get("status") or "open"),
            "owner_actor_id": str(raw.get("requester_id") or raw.get("owner_actor_id") or "counterpart"),
            "updated_at": str(raw.get("updated_at") or utc_now_iso()),
            "summary_attributes": {
                "summary": str(raw.get("summary") or raw.get("name") or ""),
                "priority": str(raw.get("priority") or ""),
            },
        }

    def fetch_milestone_dates(
        self,
        *,
        tenant_id: str,
        product_id: str,
        scope_id: str,
    ) -> dict[str, Any]:
        del tenant_id, product_id
        raw = self._call_json("GET", f"/api/jira/issues?scope={urllib.parse.quote(scope_id)}")
        issues = raw.get("issues") if isinstance(raw, dict) else (raw if isinstance(raw, list) else [])
        milestones = [
            {
                "milestone_id": str(it.get("key") or f"issue_{idx}"),
                "label": str(it.get("summary") or "Ticket SLA"),
                "due_at": str(it.get("sla_due_at") or it.get("updated_at") or utc_now_iso()),
                "status": str(it.get("status") or "open"),
            }
            for idx, it in enumerate(issues or [], 1)
            if isinstance(it, dict)
        ]
        return {"milestones": milestones, "timezone": "America/Santiago"}

    def fetch_pending_items(
        self,
        *,
        tenant_id: str,
        product_id: str,
        actor_id: str | None = None,
    ) -> list[dict[str, Any]]:
        del tenant_id, product_id
        raw = self._call_json("GET", "/api/jira/issues")
        issues = raw.get("issues") if isinstance(raw, dict) else (raw if isinstance(raw, list) else [])
        out: list[dict[str, Any]] = []
        for it in issues or []:
            if not isinstance(it, dict):
                continue
            owner = str(it.get("requester_id") or it.get("owner_actor_id") or "")
            if actor_id and owner != actor_id:
                continue
            out.append(
                {
                    "item_id": str(it.get("key") or it.get("id") or "ticket"),
                    "category": "support_ticket",
                    "title": str(it.get("summary") or "Ticket pendiente"),
                    "status": str(it.get("status") or "open"),
                    "due_at": str(it.get("sla_due_at") or utc_now_iso()),
                    "documented_rule_ref": "mas-ticketera#sla",
                    "owner_actor_id": owner,
                }
            )
        return out

    def apply_record_update(
        self,
        *,
        tenant_id: str,
        product_id: str,
        record_id: str,
        updates: Mapping[str, Any],
    ) -> dict[str, Any]:
        del tenant_id, product_id
        # Record a bounded work-record adjustment on an hour package so rollback maps natively to `/reverse`
        res = self._call_json(
            "POST",
            f"/api/hour-packages/{urllib.parse.quote(record_id)}/work-records",
            payload=updates,
        )
        created_id = str(res.get("id") or res.get("work_record_id") or record_id)
        return {"work_record_id": created_id, "package_id": record_id}

    def compensate_record_update(
        self,
        *,
        tenant_id: str,
        product_id: str,
        record_id: str,
        previous_snapshot: Mapping[str, Any],
    ) -> None:
        del tenant_id, product_id
        work_record_id = str(previous_snapshot.get("work_record_id") or record_id)
        self._call_json(
            "POST",
            f"/api/hour-work-records/{urllib.parse.quote(work_record_id)}/reverse",
            payload={"reason": "agentlab_compensating_rollback"},
        )
