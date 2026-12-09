from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
import hashlib
import json
import re
from typing import Any, Mapping

VALID_COMPENSATION_POLICIES = frozenset({"rollback_all", "itemized_reconcile"})
VALID_OVERALL_STATUSES = frozenset({"succeeded", "compensated", "partial_reconciled", "failed"})
VALID_ITEM_STATUSES = frozenset({"succeeded", "failed", "compensated", "compensation_failed"})

_RECEIPT_ID_RE = re.compile(r"^bwr_[a-f0-9]{16}$")
_HEX64_RE = re.compile(r"^[a-f0-9]{64}$")

ENTITY_ALLOWED_FIELDS = frozenset(
    {"tenant_id", "product_id", "entity_id", "entity_type", "status", "owner_actor_id", "updated_at", "summary_attributes"}
)
MILESTONE_ALLOWED_FIELDS = frozenset({"milestone_id", "label", "due_at", "status"})
PENDING_ALLOWED_FIELDS = frozenset({"item_id", "category", "title", "status", "due_at", "documented_rule_ref", "owner_actor_id"})


class SchemaDriftError(RuntimeError):
    """Raised fail-closed when upstream product payload contains undeclared fields or breaks contract (Edge Case 1)."""


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def state_digest(data: Mapping[str, Any]) -> str:
    raw = json.dumps(dict(data), sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


def make_receipt_id(*parts: Any) -> str:
    raw = "|".join(str(p) for p in parts).encode("utf-8")
    return f"bwr_{hashlib.sha256(raw).hexdigest()[:16]}"


def assert_strict_fields(payload: Mapping[str, Any], allowed: frozenset[str], *, context: str) -> None:
    extra = sorted(set(payload.keys()) - allowed)
    if extra:
        raise SchemaDriftError(f"{context} contains undeclared fields from upstream product: {', '.join(extra)}")


@dataclass(frozen=True)
class EntityStateResponse:
    tenant_id: str
    product_id: str
    entity_id: str
    entity_type: str
    status: str
    owner_actor_id: str
    updated_at: str
    summary_attributes: Mapping[str, Any] = field(default_factory=dict)

    @classmethod
    def from_raw(cls, raw: Mapping[str, Any]) -> "EntityStateResponse":
        assert_strict_fields(raw, ENTITY_ALLOWED_FIELDS, context="EntityStateResponse")
        for req in ("tenant_id", "product_id", "entity_id", "entity_type", "status", "owner_actor_id", "updated_at"):
            if not str(raw.get(req, "")).strip():
                raise SchemaDriftError(f"EntityStateResponse missing required field '{req}'")
        attrs = raw.get("summary_attributes") or {}
        if not isinstance(attrs, Mapping):
            raise SchemaDriftError("summary_attributes must be a mapping")
        return cls(
            tenant_id=str(raw["tenant_id"]),
            product_id=str(raw["product_id"]),
            entity_id=str(raw["entity_id"]),
            entity_type=str(raw["entity_type"]),
            status=str(raw["status"]),
            owner_actor_id=str(raw["owner_actor_id"]),
            updated_at=str(raw["updated_at"]),
            summary_attributes=dict(attrs),
        )

    def to_dict(self) -> dict[str, Any]:
        return {
            "tenant_id": self.tenant_id,
            "product_id": self.product_id,
            "entity_id": self.entity_id,
            "entity_type": self.entity_type,
            "status": self.status,
            "owner_actor_id": self.owner_actor_id,
            "updated_at": self.updated_at,
            "summary_attributes": dict(self.summary_attributes),
        }


@dataclass(frozen=True)
class MilestoneDatesResponse:
    tenant_id: str
    product_id: str
    scope_id: str
    milestones: tuple[dict[str, Any], ...]
    timezone: str = "UTC"

    @classmethod
    def from_raw(cls, *, tenant_id: str, product_id: str, scope_id: str, raw: Mapping[str, Any]) -> "MilestoneDatesResponse":
        assert_strict_fields(raw, frozenset({"milestones", "timezone"}), context="MilestoneDatesResponse")
        items = raw.get("milestones")
        if not isinstance(items, list):
            raise SchemaDriftError("milestones must be a list")
        validated: list[dict[str, Any]] = []
        for m in items:
            if not isinstance(m, Mapping):
                raise SchemaDriftError("milestone item must be an object")
            assert_strict_fields(m, MILESTONE_ALLOWED_FIELDS, context="MilestoneItem")
            for req in ("milestone_id", "label", "due_at", "status"):
                if not str(m.get(req, "")).strip():
                    raise SchemaDriftError(f"MilestoneItem missing '{req}'")
            validated.append(dict(m))
        return cls(
            tenant_id=tenant_id,
            product_id=product_id,
            scope_id=scope_id,
            milestones=tuple(validated),
            timezone=str(raw.get("timezone") or "UTC"),
        )

    def to_dict(self) -> dict[str, Any]:
        return {
            "tenant_id": self.tenant_id,
            "product_id": self.product_id,
            "scope_id": self.scope_id,
            "milestones": list(self.milestones),
            "timezone": self.timezone,
        }


@dataclass(frozen=True)
class PendingItemsResponse:
    tenant_id: str
    product_id: str
    actor_id: str
    items: tuple[dict[str, Any], ...]

    @classmethod
    def from_raw(cls, *, tenant_id: str, product_id: str, actor_id: str, raw_items: list[Mapping[str, Any]]) -> "PendingItemsResponse":
        validated: list[dict[str, Any]] = []
        for item in raw_items:
            assert_strict_fields(item, PENDING_ALLOWED_FIELDS, context="PendingItem")
            for req in ("item_id", "category", "title", "status", "due_at", "documented_rule_ref"):
                if not str(item.get(req, "")).strip():
                    raise SchemaDriftError(f"PendingItem missing '{req}'")
            validated.append(
                {
                    "item_id": str(item["item_id"]),
                    "category": str(item["category"]),
                    "title": str(item["title"]),
                    "status": str(item["status"]),
                    "due_at": str(item["due_at"]),
                    "documented_rule_ref": str(item["documented_rule_ref"]),
                }
            )
        return cls(tenant_id=tenant_id, product_id=product_id, actor_id=actor_id, items=tuple(validated))

    def to_dict(self) -> dict[str, Any]:
        return {
            "tenant_id": self.tenant_id,
            "product_id": self.product_id,
            "actor_id": self.actor_id,
            "items": list(self.items),
            "total_count": len(self.items),
        }


@dataclass(frozen=True)
class BatchWriteItem:
    record_id: str
    updates: Mapping[str, Any]

    def __post_init__(self) -> None:
        if len(self.record_id.strip()) < 2:
            raise ValueError("record_id must have length >= 2")
        if not isinstance(self.updates, Mapping) or not self.updates:
            raise ValueError("updates must be a non-empty mapping")


@dataclass(frozen=True)
class BatchWriteItemResult:
    record_id: str
    status: str
    previous_state_digest: str = ""
    error_summary: str | None = None

    def __post_init__(self) -> None:
        if self.status not in VALID_ITEM_STATUSES:
            raise ValueError(f"invalid item status: {self.status!r}")

    def to_dict(self) -> dict[str, Any]:
        return {
            "record_id": self.record_id,
            "status": self.status,
            "previous_state_digest": self.previous_state_digest,
            "error_summary": self.error_summary,
        }


@dataclass(frozen=True)
class BatchWriteReceipt:
    receipt_id: str
    trace_id: str
    tenant_id: str
    product_id: str
    preview_id: str
    preview_digest: str
    compensation_policy: str
    overall_status: str
    items: tuple[BatchWriteItemResult, ...]
    occurred_at: str = field(default_factory=utc_now_iso)

    def __post_init__(self) -> None:
        if not _RECEIPT_ID_RE.match(self.receipt_id):
            raise ValueError(f"invalid receipt_id: {self.receipt_id!r}")
        if not _HEX64_RE.match(self.preview_digest):
            raise ValueError("preview_digest must be a 64-character lowercase SHA-256 hex digest")
        if self.compensation_policy not in VALID_COMPENSATION_POLICIES:
            raise ValueError(f"invalid compensation_policy: {self.compensation_policy!r}")
        if self.overall_status not in VALID_OVERALL_STATUSES:
            raise ValueError(f"invalid overall_status: {self.overall_status!r}")

    def to_dict(self) -> dict[str, Any]:
        return {
            "receipt_id": self.receipt_id,
            "trace_id": self.trace_id,
            "tenant_id": self.tenant_id,
            "product_id": self.product_id,
            "preview_id": self.preview_id,
            "preview_digest": self.preview_digest,
            "compensation_policy": self.compensation_policy,
            "overall_status": self.overall_status,
            "items": [i.to_dict() for i in self.items],
            "occurred_at": self.occurred_at,
        }
