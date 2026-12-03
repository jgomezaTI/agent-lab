from __future__ import annotations

from copy import deepcopy
from dataclasses import dataclass, field
from datetime import datetime, timezone
import hashlib
import hmac
import json
from pathlib import PurePosixPath
import re
from typing import Any

VALID_ENVIRONMENTS = frozenset({"local", "sandbox", "staging", "production"})
ALLOWED_ACTIVATION_STATES = frozenset({"approved", "published"})
ALLOWED_RUNTIME_RISK_LEVELS = frozenset({"read_only", "sensitive_read"})

_TOOL_NAME_RE = re.compile(r"^[a-z][a-z0-9_]{2,63}$")
_SEMVER_RE = re.compile(r"^\d+\.\d+\.\d+([-.][A-Za-z0-9.]+)?$")
_HEX64_RE = re.compile(r"^[a-f0-9]{64}$")


class PackageIntegrityError(ValueError):
    """Raised when a tool package fails approval, lifecycle, path, or cryptographic digest checks."""


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def stable_prefixed_id(prefix: str, parts: list[Any]) -> str:
    payload = json.dumps(parts, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    digest = hashlib.sha256(payload.encode("utf-8")).hexdigest()[:16]
    return f"{prefix}_{digest}"


def compute_package_digest(
    *,
    proposal_id: str,
    source_commit: str,
    graph_id: str,
    revision_number: int,
    manifest: dict[str, Any],
    source_files: dict[str, str],
    test_files: dict[str, str],
) -> str:
    """Compute canonical SHA-256 package digest matching 002/003 `compute_revision_digest`."""
    canonical = json.dumps(
        {
            "proposal_id": proposal_id,
            "source_commit": source_commit,
            "graph_id": graph_id,
            "revision_number": revision_number,
            "manifest": manifest,
            "source_files": source_files,
            "test_files": test_files,
        },
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=True,
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def validate_relative_file_map(files: dict[str, str], label: str) -> None:
    if not isinstance(files, dict) or not files:
        raise PackageIntegrityError(f"{label} must contain at least one file")
    for raw_path, content in files.items():
        if not isinstance(raw_path, str) or not isinstance(content, str):
            raise PackageIntegrityError(f"{label} keys and values must be strings")
        if not raw_path or "\x00" in raw_path or raw_path.startswith("/") or raw_path.startswith("\\"):
            raise PackageIntegrityError(f"{label} path must be relative and safe: {raw_path!r}")
        normalized = raw_path.replace("\\", "/")
        parts = PurePosixPath(normalized).parts
        if not parts or any(part in {"", ".", ".."} for part in parts):
            raise PackageIntegrityError(f"{label} path traversal forbidden: {raw_path!r}")


@dataclass(frozen=True)
class DeployedToolPackage:
    """Immutable, digest-verified tool artifact deployed into an independent runtime slot."""

    package_id: str
    artifact_id: str
    name: str
    version: str
    revision_number: int
    customer_id: str
    product_id: str
    environment: str
    proposal_id: str
    graph_id: str
    source_commit: str
    package_digest: str
    manifest: dict[str, Any]
    source_files: dict[str, str]
    test_files: dict[str, str]
    approval_decision: dict[str, Any]
    lifecycle_state: str
    runtime_metadata: dict[str, Any] = field(default_factory=dict)
    deployed_at: str = ""
    deployed_by: str = ""

    def _meta(self, key: str, default: Any) -> Any:
        if key in self.manifest and self.manifest[key] is not None:
            return self.manifest[key]
        if key in self.runtime_metadata and self.runtime_metadata[key] is not None:
            return self.runtime_metadata[key]
        return default

    @property
    def risk_level(self) -> str:
        return str(self.manifest.get("risk_level", "read_only"))

    @property
    def permissions(self) -> tuple[str, ...]:
        return tuple(str(p) for p in self.manifest.get("permissions", ()))

    @property
    def data_sources(self) -> list[dict[str, Any]]:
        return [dict(ds) for ds in self.manifest.get("data_sources", ())]

    def effective_description(self) -> str:
        desc = str(self._meta("description", "")).strip()
        if desc:
            return desc
        return f"Approved read-only capability '{self.name}' for product '{self.product_id}'."

    def effective_entrypoint(self) -> str:
        return str(self._meta("entrypoint", f"tool_impl:{self.name}"))

    def effective_idempotent(self) -> bool:
        default_val = self.risk_level in {"read_only", "sensitive_read"}
        return bool(self._meta("idempotent", default_val))

    def effective_max_items(self, default: int = 100) -> int:
        val = int(self._meta("max_items", default))
        return max(1, min(val, 10000))

    def effective_max_payload_bytes(self, default: int = 65536) -> int:
        val = int(self._meta("max_payload_bytes", default))
        return max(256, min(val, 1048576))

    def effective_timeout_seconds(self, default: float = 10.0) -> float:
        val = float(self._meta("timeout_seconds", default))
        return max(0.05, min(val, 30.0))

    def effective_cache_policy(self, default_ttl: float = 60.0) -> tuple[bool, float]:
        """Return `(enabled, ttl_seconds)`; strictly disabled unless `risk_level == 'read_only'`."""
        if self.risk_level != "read_only":
            return False, default_ttl
        policy = self._meta("cache_policy", None)
        if not isinstance(policy, dict) or not policy.get("enabled", False):
            return False, default_ttl
        ttl = float(policy.get("ttl_seconds", default_ttl))
        return True, max(0.05, min(ttl, 3600.0))

    def to_descriptor(
        self,
        *,
        default_max_items: int = 100,
        default_max_payload_bytes: int = 65536,
        default_timeout_seconds: float = 10.0,
        default_cache_ttl: float = 60.0,
    ) -> dict[str, Any]:
        cache_enabled, _ = self.effective_cache_policy(default_ttl=default_cache_ttl)
        return {
            "name": self.name,
            "version": self.version,
            "product_id": self.product_id,
            "description": self.effective_description(),
            "input_schema": deepcopy(self.manifest.get("input_schema", {})),
            "output_schema": deepcopy(self.manifest.get("output_schema", {})),
            "risk_level": self.risk_level,
            "idempotent": self.effective_idempotent(),
            "max_items": self.effective_max_items(default=default_max_items),
            "max_payload_bytes": self.effective_max_payload_bytes(default=default_max_payload_bytes),
            "timeout_seconds": self.effective_timeout_seconds(default=default_timeout_seconds),
            "cache_enabled": cache_enabled,
            "package_digest": self.package_digest,
        }

    def to_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "package_id": self.package_id,
            "artifact_id": self.artifact_id,
            "name": self.name,
            "version": self.version,
            "revision_number": self.revision_number,
            "customer_id": self.customer_id,
            "product_id": self.product_id,
            "environment": self.environment,
            "proposal_id": self.proposal_id,
            "graph_id": self.graph_id,
            "source_commit": self.source_commit,
            "package_digest": self.package_digest,
            "manifest": deepcopy(self.manifest),
            "source_files": dict(self.source_files),
            "test_files": dict(self.test_files),
            "approval_decision": deepcopy(self.approval_decision),
            "lifecycle_state": self.lifecycle_state,
        }
        if self.runtime_metadata:
            payload["runtime_metadata"] = deepcopy(self.runtime_metadata)
        if self.deployed_at:
            payload["deployed_at"] = self.deployed_at
        if self.deployed_by:
            payload["deployed_by"] = self.deployed_by
        return payload

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "DeployedToolPackage":
        if not isinstance(data, dict):
            raise PackageIntegrityError("package payload must be a JSON object")
        required = (
            "package_id",
            "artifact_id",
            "name",
            "version",
            "revision_number",
            "customer_id",
            "product_id",
            "environment",
            "proposal_id",
            "graph_id",
            "source_commit",
            "package_digest",
            "manifest",
            "source_files",
            "test_files",
            "approval_decision",
            "lifecycle_state",
        )
        missing = [k for k in required if k not in data]
        if missing:
            raise PackageIntegrityError(f"deployed tool package missing required fields: {', '.join(missing)}")
        return cls(
            package_id=str(data["package_id"]),
            artifact_id=str(data["artifact_id"]),
            name=str(data["name"]),
            version=str(data["version"]),
            revision_number=int(data["revision_number"]),
            customer_id=str(data["customer_id"]),
            product_id=str(data["product_id"]),
            environment=str(data["environment"]),
            proposal_id=str(data["proposal_id"]),
            graph_id=str(data["graph_id"]),
            source_commit=str(data["source_commit"]),
            package_digest=str(data["package_digest"]),
            manifest=deepcopy(dict(data["manifest"])),
            source_files=dict(data["source_files"]),
            test_files=dict(data["test_files"]),
            approval_decision=deepcopy(dict(data["approval_decision"])),
            lifecycle_state=str(data["lifecycle_state"]),
            runtime_metadata=deepcopy(dict(data.get("runtime_metadata") or {})),
            deployed_at=str(data.get("deployed_at", "")),
            deployed_by=str(data.get("deployed_by", "")),
        )


def verify_deployed_package(package: DeployedToolPackage) -> None:
    """Strictly verify approval, lifecycle state, risk bounds, file safety, and SHA-256 digest."""
    if len(package.package_id) < 8 or len(package.artifact_id) < 8:
        raise PackageIntegrityError("package_id and artifact_id must have length >= 8")
    if not _TOOL_NAME_RE.match(package.name):
        raise PackageIntegrityError(f"invalid tool name: {package.name!r}")
    if not _SEMVER_RE.match(package.version):
        raise PackageIntegrityError(f"invalid semantic version: {package.version!r}")
    if package.revision_number < 1:
        raise PackageIntegrityError("revision_number must be >= 1")
    if not package.customer_id.strip() or not package.product_id.strip():
        raise PackageIntegrityError("customer_id and product_id are required")
    if package.environment not in VALID_ENVIRONMENTS:
        raise PackageIntegrityError(f"unsupported environment: {package.environment!r}")
    if len(package.proposal_id) < 8 or len(package.graph_id) < 8 or not package.source_commit.strip():
        raise PackageIntegrityError("incomplete provenance metadata (proposal_id, graph_id, source_commit)")
    if package.lifecycle_state not in ALLOWED_ACTIVATION_STATES:
        raise PackageIntegrityError(
            f"package lifecycle_state {package.lifecycle_state!r} is not eligible for runtime loading"
        )
    if not _HEX64_RE.match(package.package_digest):
        raise PackageIntegrityError("package_digest must be a 64-character lowercase hex SHA-256 digest")

    # Manifest checks
    manifest = package.manifest
    for req in ("name", "permissions", "data_sources", "risk_level", "input_schema", "output_schema"):
        if req not in manifest:
            raise PackageIntegrityError(f"manifest missing required field: {req}")
    if manifest["name"] != package.name:
        raise PackageIntegrityError("manifest.name does not match package.name")
    if not isinstance(manifest["permissions"], list) or not manifest["permissions"]:
        raise PackageIntegrityError("manifest.permissions must be a non-empty list")
    if not isinstance(manifest["data_sources"], list) or not manifest["data_sources"]:
        raise PackageIntegrityError("manifest.data_sources must be a non-empty list")
    risk_level = str(manifest["risk_level"])
    if risk_level not in ALLOWED_RUNTIME_RISK_LEVELS:
        raise PackageIntegrityError(
            f"risk_level {risk_level!r} is blocked in this read-only runtime release"
        )
    if not isinstance(manifest["input_schema"], dict) or not isinstance(manifest["output_schema"], dict):
        raise PackageIntegrityError("manifest input_schema and output_schema must be JSON schema objects")

    validate_relative_file_map(package.source_files, "source_files")
    validate_relative_file_map(package.test_files, "test_files")

    # Human approval verification
    approval = package.approval_decision
    if not isinstance(approval, dict):
        raise PackageIntegrityError("approval_decision must be present")
    if approval.get("decision") != "approved":
        raise PackageIntegrityError(
            f"package lacks valid human approval (decision={approval.get('decision')!r})"
        )
    if not str(approval.get("decided_by", "")).strip() or not str(approval.get("decided_at", "")).strip():
        raise PackageIntegrityError("approval_decision requires non-empty decided_by and decided_at")
    if not str(approval.get("decision_id", "")).strip() or not str(approval.get("gate_id", "")).strip():
        raise PackageIntegrityError("approval_decision requires decision_id and gate_id")
    if approval.get("artifact_id") != package.artifact_id:
        raise PackageIntegrityError("approval_decision.artifact_id mismatch")
    if int(approval.get("revision_number", -1)) != package.revision_number:
        raise PackageIntegrityError("approval_decision.revision_number mismatch")
    approved_digest = str(approval.get("package_digest", ""))
    if not hmac.compare_digest(approved_digest, package.package_digest):
        raise PackageIntegrityError("approval_decision.package_digest does not match package_digest")

    # Cryptographic digest recomputation (exact match with 002/003)
    recomputed = compute_package_digest(
        proposal_id=package.proposal_id,
        source_commit=package.source_commit,
        graph_id=package.graph_id,
        revision_number=package.revision_number,
        manifest=package.manifest,
        source_files=package.source_files,
        test_files=package.test_files,
    )
    if not hmac.compare_digest(recomputed, package.package_digest):
        raise PackageIntegrityError(
            "cryptographic package_digest mismatch: artifact payload was altered after approval"
        )
