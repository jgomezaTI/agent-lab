from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Callable, Mapping

from backend.app.audit.events import redact_text


class HealthProbeEvaluator:
    """Standardized /health/live and /health/ready evaluator across all AgentLab planes (FR-011)."""

    def __init__(
        self,
        *,
        plane: str,
        checks: Mapping[str, Callable[[], bool | tuple[bool, str]]] | None = None,
    ) -> None:
        self.plane = plane
        self._checks: dict[str, Callable[[], bool | tuple[bool, str]]] = dict(checks or {})

    def register_check(self, name: str, check_fn: Callable[[], bool | tuple[bool, str]]) -> None:
        self._checks[name] = check_fn

    def liveness(self) -> tuple[int, dict[str, Any]]:
        return 200, {
            "status": "alive",
            "plane": self.plane,
            "checked_at": datetime.now(timezone.utc).isoformat(),
        }

    def readiness(self) -> tuple[int, dict[str, Any]]:
        results: dict[str, dict[str, Any]] = {}
        all_ok = True
        for name, fn in sorted(self._checks.items()):
            try:
                res = fn()
                if isinstance(res, tuple):
                    ok, detail = bool(res[0]), redact_text(str(res[1]))
                else:
                    ok, detail = bool(res), "ok" if res else "degraded"
            except Exception as exc:
                ok = False
                detail = redact_text(f"{type(exc).__name__}: dependency check failed")
            results[name] = {"ready": ok, "detail": detail}
            if not ok:
                all_ok = False
        status_code = 200 if all_ok else 503
        return status_code, {
            "status": "ready" if all_ok else "degraded",
            "plane": self.plane,
            "checks": results,
            "checked_at": datetime.now(timezone.utc).isoformat(),
        }
