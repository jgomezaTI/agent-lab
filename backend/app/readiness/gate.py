from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
import re
from typing import Any, Mapping

_PRODUCT_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_.-]{2,63}$")


@dataclass(frozen=True)
class ProductionReadinessPackage:
    """Versioned Pilot Production Readiness Package manifest (008 FR-004, SC-002)."""

    release_version: str
    product_id: str
    threat_model_path: str
    compliance_matrix_path: str
    incident_runbook_path: str
    mcp_separation_guide_path: str
    security_suite_passed: bool
    eval_report_path: str
    signed_off_by: tuple[str, ...]
    created_at: str

    def __post_init__(self) -> None:
        if len(self.release_version.strip()) < 3:
            raise ValueError("release_version must have length >= 3")
        if not _PRODUCT_ID_RE.match(self.product_id):
            raise ValueError(f"invalid product_id: {self.product_id!r}")

    @classmethod
    def from_dict(cls, data: Mapping[str, Any]) -> "ProductionReadinessPackage":
        """Validate and deserialize strictly against `contracts/production-readiness-package.schema.json`."""
        required = frozenset(
            {
                "release_version",
                "product_id",
                "threat_model_path",
                "compliance_matrix_path",
                "incident_runbook_path",
                "mcp_separation_guide_path",
                "security_suite_passed",
                "eval_report_path",
                "signed_off_by",
                "created_at",
            }
        )
        extra = sorted(set(data.keys()) - required)
        if extra:
            raise ValueError(f"ProductionReadinessPackage has unexpected fields: {', '.join(extra)}")
        missing = sorted(required - set(data.keys()))
        if missing:
            raise ValueError(f"ProductionReadinessPackage missing required fields: {', '.join(missing)}")
        if not isinstance(data["security_suite_passed"], bool):
            raise ValueError("security_suite_passed must be a boolean")
        signoffs = data["signed_off_by"]
        if not isinstance(signoffs, (list, tuple)) or not signoffs:
            raise ValueError("signed_off_by must be a non-empty list")
        clean_signoffs = tuple(str(s) for s in signoffs)
        if any(len(s.strip()) < 2 for s in clean_signoffs):
            raise ValueError("each signed_off_by reviewer must have length >= 2")
        for path_key in (
            "threat_model_path",
            "compliance_matrix_path",
            "incident_runbook_path",
            "mcp_separation_guide_path",
            "eval_report_path",
        ):
            if len(str(data[path_key]).strip()) < 5:
                raise ValueError(f"{path_key} must have length >= 5")
        if not str(data["created_at"]).strip():
            raise ValueError("created_at must be a non-empty ISO-8601 date-time string")
        return cls(
            release_version=str(data["release_version"]),
            product_id=str(data["product_id"]),
            threat_model_path=str(data["threat_model_path"]),
            compliance_matrix_path=str(data["compliance_matrix_path"]),
            incident_runbook_path=str(data["incident_runbook_path"]),
            mcp_separation_guide_path=str(data["mcp_separation_guide_path"]),
            security_suite_passed=bool(data["security_suite_passed"]),
            eval_report_path=str(data["eval_report_path"]),
            signed_off_by=clean_signoffs,
            created_at=str(data["created_at"]),
        )

    def to_dict(self) -> dict[str, Any]:
        return {
            "release_version": self.release_version,
            "product_id": self.product_id,
            "threat_model_path": self.threat_model_path,
            "compliance_matrix_path": self.compliance_matrix_path,
            "incident_runbook_path": self.incident_runbook_path,
            "mcp_separation_guide_path": self.mcp_separation_guide_path,
            "security_suite_passed": bool(self.security_suite_passed),
            "eval_report_path": self.eval_report_path,
            "signed_off_by": list(self.signed_off_by),
            "created_at": self.created_at,
        }


@dataclass(frozen=True)
class ReadinessGateResult:
    passed: bool
    release_version: str
    product_id: str
    checks: Mapping[str, bool] = field(default_factory=dict)
    blocking_reasons: tuple[str, ...] = ()

    def to_dict(self) -> dict[str, Any]:
        return {
            "passed": self.passed,
            "release_version": self.release_version,
            "product_id": self.product_id,
            "checks": dict(self.checks),
            "blocking_reasons": list(self.blocking_reasons),
        }


class ProductionReadinessGate:
    """Automated release gate blocking production promotion if any mandatory artifact or evidence is missing/failing (SC-002)."""

    def __init__(self, *, repo_root: str | Path) -> None:
        self.repo_root = Path(repo_root).resolve()

    def _resolve_doc(self, rel_or_abs: str) -> Path:
        p = Path(rel_or_abs)
        return p if p.is_absolute() else (self.repo_root / p)

    def _check_doc(self, rel_path: str, required_markers: tuple[str, ...]) -> tuple[bool, str]:
        if not rel_path.strip():
            return False, "path is empty"
        full = self._resolve_doc(rel_path)
        if not full.exists() or not full.is_file():
            return False, f"missing required file: {rel_path}"
        content = full.read_text(encoding="utf-8")
        if len(content.strip()) < 50:
            return False, f"file is empty or stub: {rel_path}"
        for marker in required_markers:
            if marker.lower() not in content.lower():
                return False, f"file '{rel_path}' missing required section/evidence '{marker}'"
        return True, "ok"

    def evaluate(self, package: ProductionReadinessPackage) -> ReadinessGateResult:
        checks: dict[str, bool] = {}
        reasons: list[str] = []

        doc_requirements = (
            ("threat_model", package.threat_model_path, ("threat", "control")),
            ("compliance_matrix", package.compliance_matrix_path, ("retention", "redaction")),
            ("incident_runbook", package.incident_runbook_path, ("revocation", "forensic")),
            ("mcp_separation_guide", package.mcp_separation_guide_path, ("shared_operational_mcp", "dedicated_product_mcp")),
            ("eval_report", package.eval_report_path, ("PASS", "0 failures")),
        )
        for key, path_str, markers in doc_requirements:
            ok, msg = self._check_doc(path_str, markers)
            checks[key] = ok
            if not ok:
                reasons.append(f"{key}: {msg}")

        sec_ok = bool(package.security_suite_passed)
        checks["security_suite_passed"] = sec_ok
        if not sec_ok:
            reasons.append("security_suite_passed: zero-leak security test suite has not passed")

        signoffs_ok = len([s for s in package.signed_off_by if str(s).strip()]) >= 2
        checks["sign_offs"] = signoffs_ok
        if not signoffs_ok:
            reasons.append("sign_offs: at least 2 reviewers (security + product owner) must sign off")

        return ReadinessGateResult(
            passed=len(reasons) == 0,
            release_version=package.release_version,
            product_id=package.product_id,
            checks=checks,
            blocking_reasons=tuple(reasons),
        )
