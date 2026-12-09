from __future__ import annotations

from typing import Any, Mapping, Protocol


class PilotProductBackendPort(Protocol):
    """Transport-neutral port binding the pilot operational bridge to an approved product backend (008 FR-001)."""

    def fetch_entity_state(
        self,
        *,
        tenant_id: str,
        product_id: str,
        entity_id: str,
        entity_type: str | None = None,
    ) -> dict[str, Any] | None: ...

    def fetch_milestone_dates(
        self,
        *,
        tenant_id: str,
        product_id: str,
        scope_id: str,
    ) -> dict[str, Any]: ...

    def fetch_pending_items(
        self,
        *,
        tenant_id: str,
        product_id: str,
        actor_id: str | None = None,
    ) -> list[dict[str, Any]]: ...

    def apply_record_update(
        self,
        *,
        tenant_id: str,
        product_id: str,
        record_id: str,
        updates: Mapping[str, Any],
    ) -> dict[str, Any]:
        """Apply one record update and return its previous snapshot for compensating rollback."""
        ...

    def compensate_record_update(
        self,
        *,
        tenant_id: str,
        product_id: str,
        record_id: str,
        previous_snapshot: Mapping[str, Any],
    ) -> None:
        """Restore a record to its pre-update snapshot during compensating rollback (FR-003)."""
        ...
