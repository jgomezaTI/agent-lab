from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
import hashlib
import json
import re
from typing import Any, Mapping

VALID_CLASSIFICATIONS = frozenset({"public", "internal", "confidential", "restricted"})
VALID_LIFECYCLE_STATUSES = frozenset(
    {"draft", "ingested", "failed_unreadable", "quarantined_suspicious", "published", "retired"}
)
VALID_SOURCE_FORMATS = frozenset({"markdown", "text", "latex", "pdf"})
VALID_JOB_STATUSES = frozenset(
    {"queued", "processing", "published", "failed_unreadable", "quarantined_suspicious", "cancelled"}
)
VALID_JOB_TYPES = frozenset({"ingest", "reindex"})
VALID_PRODUCT_ROLES = frozenset({"end_user", "customer_admin", "operator"})
DEFAULT_EMBEDDING_MODEL_VERSION = "det-ngram-256-v1"

SOURCE_FORMAT_EXTENSIONS: dict[str, str] = {
    "markdown": "md",
    "text": "txt",
    "latex": "tex",
    "pdf": "pdf",
}

SOURCE_FORMAT_CONTENT_TYPES: dict[str, str] = {
    "markdown": "text/markdown",
    "text": "text/plain",
    "latex": "application/x-tex",
    "pdf": "application/pdf",
}

DEFAULT_ROLE_CLASSIFICATION_CEILINGS: dict[str, frozenset[str]] = {
    "end_user": frozenset({"public", "internal"}),
    "customer_admin": frozenset({"public", "internal", "confidential"}),
    "operator": frozenset({"public", "internal", "confidential", "restricted"}),
}

_DOC_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_.-]{2,127}$")
_HEX64_RE = re.compile(r"^[a-f0-9]{64}$")


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def sha256_hex(data: bytes | str) -> str:
    raw = data.encode("utf-8") if isinstance(data, str) else data
    return hashlib.sha256(raw).hexdigest()


def stable_prefixed_id(prefix: str, parts: list[Any]) -> str:
    canonical = json.dumps(parts, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    return f"{prefix}_{hashlib.sha256(canonical.encode('utf-8')).hexdigest()[:16]}"


def estimate_tokens(text: str) -> int:
    return max(1, (len(text) + 3) // 4)


def resolve_product_role(roles: frozenset[str] | set[str] | tuple[str, ...] | list[str]) -> str:
    """Resolve highest authorized product role (operator > customer_admin > end_user)."""
    role_set = {str(r).strip() for r in roles}
    if "operator" in role_set or "runtime_operator" in role_set or "approver" in role_set:
        return "operator"
    if "customer_admin" in role_set:
        return "customer_admin"
    if "end_user" in role_set or "consumer_agent" in role_set:
        return "end_user"
    raise PermissionError("caller lacks a recognized product support role (end_user, customer_admin, operator)")


def allowed_classifications_for_role(
    role: str,
    custom_ceilings: Mapping[str, frozenset[str]] | None = None,
) -> frozenset[str]:
    table = custom_ceilings or DEFAULT_ROLE_CLASSIFICATION_CEILINGS
    if role not in table:
        raise PermissionError(f"unsupported product role for classification ceiling: {role!r}")
    return table[role]


@dataclass(frozen=True)
class DocumentVersion:
    document_id: str
    tenant_id: str
    product_id: str
    product_version: str
    locale: str
    title: str
    classification: str
    lifecycle_status: str
    source_format: str
    source_uri: str
    source_sha256: str
    owner: str
    effective_from: str | None = None
    effective_until: str | None = None
    requires_ocr: bool = False
    security_findings: tuple[str, ...] = ()
    object_key: str | None = None
    created_at: str = field(default_factory=utc_now_iso)
    updated_at: str = field(default_factory=utc_now_iso)

    def __post_init__(self) -> None:
        if not _DOC_ID_RE.match(self.document_id):
            raise ValueError(f"invalid document_id: {self.document_id!r}")
        for req in ("tenant_id", "product_id", "product_version", "title", "source_uri", "owner"):
            if not str(getattr(self, req)).strip():
                raise ValueError(f"{req} must be non-empty")
        if len(self.locale.strip()) < 2:
            raise ValueError(f"locale must have length >= 2: {self.locale!r}")
        if self.classification not in VALID_CLASSIFICATIONS:
            raise ValueError(f"unsupported classification: {self.classification!r}")
        if self.lifecycle_status not in VALID_LIFECYCLE_STATUSES:
            raise ValueError(f"unsupported lifecycle_status: {self.lifecycle_status!r}")
        if self.source_format not in VALID_SOURCE_FORMATS:
            raise ValueError(f"unsupported source_format: {self.source_format!r}")
        if not _HEX64_RE.match(self.source_sha256):
            raise ValueError("source_sha256 must be a 64-char lowercase hex SHA-256")

    def to_dict(self) -> dict[str, Any]:
        return {
            "document_id": self.document_id,
            "tenant_id": self.tenant_id,
            "product_id": self.product_id,
            "product_version": self.product_version,
            "locale": self.locale,
            "title": self.title,
            "classification": self.classification,
            "lifecycle_status": self.lifecycle_status,
            "source_format": self.source_format,
            "source_uri": self.source_uri,
            "source_sha256": self.source_sha256,
            "owner": self.owner,
            "effective_from": self.effective_from,
            "effective_until": self.effective_until,
            "requires_ocr": self.requires_ocr,
            "security_findings": list(self.security_findings),
            "object_key": self.object_key,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
        }


# Alias preserving spec terminology (`Document` / `DocumentVersion`)
Document = DocumentVersion


@dataclass(frozen=True)
class Section:
    section_id: str
    document_id: str
    document_version: str
    heading_path: str
    anchor: str
    content: str
    chunk_hash: str
    token_count: int
    page_number: int | None = None
    vector: tuple[float, ...] = ()
    embedding_model_version: str = DEFAULT_EMBEDDING_MODEL_VERSION

    @property
    def page_or_anchor(self) -> str:
        if self.page_number is not None:
            return f"page:{self.page_number}#{self.anchor}" if self.anchor else f"page:{self.page_number}"
        return self.anchor

    def to_citation(self) -> "Citation":
        return Citation(
            source_type="document",
            document_id=self.document_id,
            document_version=self.document_version,
            section_id=self.section_id,
            page_or_anchor=self.page_or_anchor,
            retrieved_chunk_hash=self.chunk_hash,
        )


@dataclass(frozen=True)
class Citation:
    source_type: str  # "document" | "operational_tool"
    document_id: str = ""
    document_version: str = ""
    section_id: str = ""
    page_or_anchor: str = ""
    retrieved_chunk_hash: str = ""
    tool_name: str = ""
    tool_version: str = ""
    invocation_timestamp: str = ""
    trace_id: str = ""

    def __post_init__(self) -> None:
        if self.source_type not in {"document", "operational_tool"}:
            raise ValueError(f"unsupported citation source_type: {self.source_type!r}")
        if self.source_type == "document":
            if not (self.document_id and self.document_version and self.section_id and _HEX64_RE.match(self.retrieved_chunk_hash)):
                raise ValueError("document citation requires document_id, document_version, section_id, and 64-hex retrieved_chunk_hash")
        else:
            if not (self.tool_name and self.tool_version and self.invocation_timestamp and self.trace_id):
                raise ValueError("operational_tool citation requires tool_name, tool_version, invocation_timestamp, and trace_id")

    def to_dict(self) -> dict[str, Any]:
        if self.source_type == "document":
            return {
                "source_type": "document",
                "document_id": self.document_id,
                "document_version": self.document_version,
                "section_id": self.section_id,
                "page_or_anchor": self.page_or_anchor,
                "retrieved_chunk_hash": self.retrieved_chunk_hash,
            }
        return {
            "source_type": "operational_tool",
            "tool_name": self.tool_name,
            "tool_version": self.tool_version,
            "invocation_timestamp": self.invocation_timestamp,
            "trace_id": self.trace_id,
        }


@dataclass(frozen=True)
class KnowledgeQueryContext:
    tenant_id: str
    product_id: str
    product_version: str
    locale: str
    role: str
    allowed_classifications: frozenset[str]
    trace_id: str
    actor_id: str = ""

    def __post_init__(self) -> None:
        for req in ("tenant_id", "product_id", "product_version", "locale", "trace_id"):
            if not str(getattr(self, req)).strip():
                raise ValueError(f"KnowledgeQueryContext requires non-empty {req}")
        if self.role not in VALID_PRODUCT_ROLES:
            raise ValueError(f"unsupported role: {self.role!r}")
        if not self.allowed_classifications or not self.allowed_classifications.issubset(VALID_CLASSIFICATIONS):
            raise ValueError("allowed_classifications must be a non-empty subset of valid classifications")


def build_custodied_object_key(
    *,
    tenant_id: str,
    product_id: str,
    document_id: str,
    product_version: str,
    locale: str,
    source_sha256: str,
    source_format: str,
) -> str:
    if source_format not in SOURCE_FORMAT_EXTENSIONS:
        raise ValueError(f"unsupported source_format: {source_format!r}")
    if not _HEX64_RE.match(source_sha256):
        raise ValueError("source_sha256 must be a 64-char lowercase hex SHA-256")
    for name, val in (
        ("tenant_id", tenant_id),
        ("product_id", product_id),
        ("document_id", document_id),
        ("product_version", product_version),
        ("locale", locale),
    ):
        clean = str(val).strip()
        if not clean or ".." in clean or "/" in clean or "\\" in clean:
            raise ValueError(f"invalid object key component {name}: {val!r}")
    ext = SOURCE_FORMAT_EXTENSIONS[source_format]
    return f"tenants/{tenant_id}/products/{product_id}/docs/{document_id}/{product_version}/{locale}/{source_sha256}.{ext}"


@dataclass(frozen=True)
class CustodiedArtifact:
    object_key: str
    tenant_id: str
    product_id: str
    document_id: str
    product_version: str
    locale: str
    source_format: str
    source_sha256: str
    byte_size: int
    content_type: str
    storage_uri: str
    stored_at: str = field(default_factory=utc_now_iso)

    def __post_init__(self) -> None:
        if not self.object_key.startswith(f"tenants/{self.tenant_id}/"):
            raise ValueError("object_key must be scoped under tenants/{tenant_id}/")
        if self.source_format not in VALID_SOURCE_FORMATS:
            raise ValueError(f"unsupported source_format: {self.source_format!r}")
        if not _HEX64_RE.match(self.source_sha256):
            raise ValueError("source_sha256 must be a 64-char lowercase hex SHA-256")
        if self.byte_size < 1:
            raise ValueError("byte_size must be >= 1")

    def to_dict(self) -> dict[str, Any]:
        return {
            "object_key": self.object_key,
            "tenant_id": self.tenant_id,
            "product_id": self.product_id,
            "document_id": self.document_id,
            "product_version": self.product_version,
            "locale": self.locale,
            "source_format": self.source_format,
            "source_sha256": self.source_sha256,
            "byte_size": self.byte_size,
            "content_type": self.content_type,
            "storage_uri": self.storage_uri,
            "stored_at": self.stored_at,
        }


@dataclass(frozen=True)
class IngestionJob:
    job_id: str
    trace_id: str
    job_type: str
    tenant_id: str
    product_id: str
    document_id: str
    product_version: str
    locale: str
    source_format: str
    source_sha256: str
    object_key: str
    status: str
    attempt_count: int
    max_attempts: int
    embedding_model_version: str = DEFAULT_EMBEDDING_MODEL_VERSION
    lease_expires_at: str | None = None
    security_findings: tuple[str, ...] = ()
    error_summary: str | None = None
    created_at: str = field(default_factory=utc_now_iso)
    updated_at: str = field(default_factory=utc_now_iso)
    completed_at: str | None = None

    def __post_init__(self) -> None:
        if self.job_type not in VALID_JOB_TYPES:
            raise ValueError(f"unsupported job_type: {self.job_type!r}")
        if self.status not in VALID_JOB_STATUSES:
            raise ValueError(f"unsupported job status: {self.status!r}")
        if self.source_format not in VALID_SOURCE_FORMATS:
            raise ValueError(f"unsupported source_format: {self.source_format!r}")
        if not _HEX64_RE.match(self.source_sha256):
            raise ValueError("source_sha256 must be a 64-char lowercase hex SHA-256")
        if self.attempt_count < 0 or self.max_attempts < 1:
            raise ValueError("invalid attempt_count or max_attempts")

    def to_dict(self) -> dict[str, Any]:
        return {
            "job_id": self.job_id,
            "trace_id": self.trace_id,
            "job_type": self.job_type,
            "tenant_id": self.tenant_id,
            "product_id": self.product_id,
            "document_id": self.document_id,
            "product_version": self.product_version,
            "locale": self.locale,
            "source_format": self.source_format,
            "source_sha256": self.source_sha256,
            "object_key": self.object_key,
            "status": self.status,
            "attempt_count": self.attempt_count,
            "max_attempts": self.max_attempts,
            "lease_expires_at": self.lease_expires_at,
            "embedding_model_version": self.embedding_model_version,
            "security_findings": list(self.security_findings),
            "error_summary": self.error_summary,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
            "completed_at": self.completed_at,
        }
