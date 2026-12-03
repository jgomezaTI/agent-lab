from __future__ import annotations

from collections import OrderedDict
from copy import deepcopy
from dataclasses import dataclass
import hashlib
import json
import threading
import time
from typing import Any, Callable


def build_partition_cache_key(
    *,
    customer_id: str,
    product_id: str,
    environment: str,
    permissions: frozenset[str],
    tool_name: str,
    tool_version: str,
    arguments: dict[str, Any],
) -> tuple[str, str, str, str, str, str, str]:
    """Build strict 7-tuple cache partition key isolating tenant, product, env, permissions, version & args."""
    perm_canonical = json.dumps(sorted(permissions), separators=(",", ":"), ensure_ascii=True)
    perm_hash = hashlib.sha256(perm_canonical.encode("utf-8")).hexdigest()
    args_canonical = json.dumps(arguments, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    args_hash = hashlib.sha256(args_canonical.encode("utf-8")).hexdigest()
    return (
        customer_id,
        product_id,
        environment,
        perm_hash,
        tool_name,
        tool_version,
        args_hash,
    )


@dataclass
class _CacheEntry:
    value: dict[str, Any]
    payload_bytes: int
    created_at_mono: float
    expires_at_mono: float


class PartitionedReadCache:
    """Opt-in thread-safe LRU+TTL read cache strictly partitioned by customer/scope/version (FR-014)."""

    def __init__(
        self,
        *,
        max_entries: int = 1000,
        clock: Callable[[], float] | None = None,
    ) -> None:
        if max_entries < 1:
            raise ValueError("max_entries must be >= 1")
        self.max_entries = max_entries
        self._clock = clock or time.monotonic
        self._lock = threading.Lock()
        self._entries: OrderedDict[tuple[str, ...], _CacheEntry] = OrderedDict()

    def __len__(self) -> int:
        with self._lock:
            return len(self._entries)

    def get(self, key: tuple[str, ...]) -> dict[str, Any] | None:
        now = float(self._clock())
        with self._lock:
            entry = self._entries.get(key)
            if entry is None:
                return None
            if now >= entry.expires_at_mono:
                del self._entries[key]
                return None
            self._entries.move_to_end(key)
            return deepcopy(entry.value)

    def put(
        self,
        key: tuple[str, ...],
        value: dict[str, Any],
        *,
        ttl_seconds: float,
        payload_bytes: int,
    ) -> None:
        if ttl_seconds <= 0:
            return
        now = float(self._clock())
        with self._lock:
            self._entries[key] = _CacheEntry(
                value=deepcopy(value),
                payload_bytes=payload_bytes,
                created_at_mono=now,
                expires_at_mono=now + float(ttl_seconds),
            )
            self._entries.move_to_end(key)
            while len(self._entries) > self.max_entries:
                self._entries.popitem(last=False)

    def invalidate_slot(
        self,
        customer_id: str,
        product_id: str,
        environment: str,
        tool_name: str,
    ) -> int:
        """Immediately purge all cached entries for a `(customer_id, product_id, environment, tool_name)` slot."""
        with self._lock:
            to_delete = [
                k
                for k in self._entries
                if len(k) >= 5
                and k[0] == customer_id
                and k[1] == product_id
                and k[2] == environment
                and k[4] == tool_name
            ]
            for k in to_delete:
                del self._entries[k]
            return len(to_delete)
