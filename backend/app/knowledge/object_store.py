from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import hmac
from pathlib import Path
import threading
from typing import Any
import urllib.error
import urllib.parse
import urllib.request

from .models import (
    SOURCE_FORMAT_CONTENT_TYPES,
    CustodiedArtifact,
    build_custodied_object_key,
    sha256_hex,
    utc_now_iso,
)


class ObjectStorageError(RuntimeError):
    """Raised when an object storage custody operation fails or violates tenant/integrity checks."""


def _assert_tenant_key(tenant_id: str, object_key: str) -> str:
    clean_tenant = str(tenant_id).strip()
    if not clean_tenant:
        raise ObjectStorageError("tenant_id is required for object storage operations")
    expected_prefix = f"tenants/{clean_tenant}/"
    if not object_key.startswith(expected_prefix) or ".." in object_key.split("/"):
        raise ObjectStorageError(f"object_key is outside authorized tenant boundary '{clean_tenant}'")
    return object_key


def _verify_sha256(raw: bytes, expected_sha256: str | None) -> None:
    if expected_sha256:
        actual = sha256_hex(raw)
        if not hmac.compare_digest(actual, expected_sha256):
            raise ObjectStorageError(f"custodied artifact SHA-256 mismatch (expected {expected_sha256}, got {actual})")


class InMemoryObjectStore:
    """Thread-safe in-memory ObjectStoragePort adapter for offline tests."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._objects: dict[str, tuple[bytes, dict[str, Any]]] = {}

    def put_object(
        self,
        *,
        tenant_id: str,
        product_id: str,
        document_id: str,
        product_version: str,
        locale: str,
        source_format: str,
        raw_bytes: bytes,
        content_type: str = "",
    ) -> CustodiedArtifact:
        if not raw_bytes:
            raise ObjectStorageError("cannot custody empty artifact bytes")
        digest = sha256_hex(raw_bytes)
        key = build_custodied_object_key(
            tenant_id=tenant_id,
            product_id=product_id,
            document_id=document_id,
            product_version=product_version,
            locale=locale,
            source_sha256=digest,
            source_format=source_format,
        )
        ctype = content_type or SOURCE_FORMAT_CONTENT_TYPES.get(source_format, "application/octet-stream")
        now = utc_now_iso()
        artifact = CustodiedArtifact(
            object_key=key,
            tenant_id=tenant_id,
            product_id=product_id,
            document_id=document_id,
            product_version=product_version,
            locale=locale,
            source_format=source_format,
            source_sha256=digest,
            byte_size=len(raw_bytes),
            content_type=ctype,
            storage_uri=f"mem://{key}",
            stored_at=now,
        )
        with self._lock:
            self._objects[key] = (bytes(raw_bytes), artifact.to_dict())
        return artifact

    def get_object(
        self,
        *,
        tenant_id: str,
        object_key: str,
        expected_sha256: str | None = None,
    ) -> bytes:
        _assert_tenant_key(tenant_id, object_key)
        with self._lock:
            entry = self._objects.get(object_key)
        if entry is None:
            raise FileNotFoundError(f"custodied object not found: {object_key}")
        raw, meta = entry
        _verify_sha256(raw, expected_sha256 or meta.get("source_sha256"))
        return raw

    def delete_object(self, *, tenant_id: str, object_key: str) -> bool:
        _assert_tenant_key(tenant_id, object_key)
        with self._lock:
            return self._objects.pop(object_key, None) is not None

    def head_object(self, *, tenant_id: str, object_key: str) -> dict[str, Any] | None:
        _assert_tenant_key(tenant_id, object_key)
        with self._lock:
            entry = self._objects.get(object_key)
        return dict(entry[1]) if entry is not None else None


class LocalFilesystemObjectStore:
    """Durable local-disk ObjectStoragePort adapter preserving tenant isolation and SHA-256 integrity."""

    def __init__(self, root_dir: str | Path) -> None:
        self.root_dir = Path(root_dir).resolve()
        self.root_dir.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()

    def _safe_path(self, tenant_id: str, object_key: str) -> Path:
        _assert_tenant_key(tenant_id, object_key)
        target = (self.root_dir / object_key).resolve()
        try:
            target.relative_to(self.root_dir)
        except ValueError as exc:
            raise ObjectStorageError("object_key escaped storage root") from exc
        return target

    def put_object(
        self,
        *,
        tenant_id: str,
        product_id: str,
        document_id: str,
        product_version: str,
        locale: str,
        source_format: str,
        raw_bytes: bytes,
        content_type: str = "",
    ) -> CustodiedArtifact:
        if not raw_bytes:
            raise ObjectStorageError("cannot custody empty artifact bytes")
        digest = sha256_hex(raw_bytes)
        key = build_custodied_object_key(
            tenant_id=tenant_id,
            product_id=product_id,
            document_id=document_id,
            product_version=product_version,
            locale=locale,
            source_sha256=digest,
            source_format=source_format,
        )
        target = self._safe_path(tenant_id, key)
        ctype = content_type or SOURCE_FORMAT_CONTENT_TYPES.get(source_format, "application/octet-stream")
        with self._lock:
            target.parent.mkdir(parents=True, exist_ok=True)
            if not target.exists():
                tmp_path = target.with_suffix(target.suffix + ".tmp")
                tmp_path.write_bytes(raw_bytes)
                tmp_path.replace(target)
        return CustodiedArtifact(
            object_key=key,
            tenant_id=tenant_id,
            product_id=product_id,
            document_id=document_id,
            product_version=product_version,
            locale=locale,
            source_format=source_format,
            source_sha256=digest,
            byte_size=len(raw_bytes),
            content_type=ctype,
            storage_uri=f"file://{target}",
            stored_at=utc_now_iso(),
        )

    def get_object(
        self,
        *,
        tenant_id: str,
        object_key: str,
        expected_sha256: str | None = None,
    ) -> bytes:
        target = self._safe_path(tenant_id, object_key)
        if not target.exists():
            raise FileNotFoundError(f"custodied object not found: {object_key}")
        raw = target.read_bytes()
        _verify_sha256(raw, expected_sha256)
        return raw

    def delete_object(self, *, tenant_id: str, object_key: str) -> bool:
        target = self._safe_path(tenant_id, object_key)
        with self._lock:
            if not target.exists():
                return False
            target.unlink()
            return True

    def head_object(self, *, tenant_id: str, object_key: str) -> dict[str, Any] | None:
        target = self._safe_path(tenant_id, object_key)
        if not target.exists():
            return None
        raw = target.read_bytes()
        return {
            "object_key": object_key,
            "byte_size": len(raw),
            "source_sha256": sha256_hex(raw),
            "storage_uri": f"file://{target}",
        }


def _hmac_sha256(key: bytes, msg: str) -> bytes:
    return hmac.new(key, msg.encode("utf-8"), hashlib.sha256).digest()


class S3SigV4ObjectStore:
    """Zero-dependency stdlib AWS Signature Version 4 HTTP/HTTPS ObjectStoragePort (S3 / MinIO compatible)."""

    def __init__(
        self,
        *,
        endpoint_url: str,
        bucket: str,
        access_key_id: str,
        secret_access_key: str,
        region: str = "us-east-1",
        production_mode: bool = False,
        timeout_seconds: float = 10.0,
    ) -> None:
        clean_ep = endpoint_url.rstrip("/")
        parsed = urllib.parse.urlsplit(clean_ep)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            raise ValueError(f"invalid S3 endpoint_url: {endpoint_url!r}")
        if production_mode and parsed.scheme != "https":
            raise ValueError("production_mode requires HTTPS (TLS) for S3 object storage endpoint (FR-012)")
        if not bucket.strip() or not access_key_id.strip() or not secret_access_key.strip():
            raise ValueError("S3 bucket, access_key_id, and secret_access_key must be non-empty")

        self.endpoint_url = clean_ep
        self.bucket = bucket.strip()
        self.access_key_id = access_key_id
        self.secret_access_key = secret_access_key
        self.region = region
        self.production_mode = production_mode
        self.timeout_seconds = timeout_seconds

    def _sign_headers(
        self,
        *,
        method: str,
        canonical_uri: str,
        payload: bytes,
        content_type: str | None = None,
    ) -> dict[str, str]:
        now = datetime.now(timezone.utc)
        amz_date = now.strftime("%Y%m%dT%H%M%SZ")
        date_stamp = now.strftime("%Y%m%d")
        payload_hash = sha256_hex(payload)
        parsed = urllib.parse.urlsplit(self.endpoint_url)
        host = parsed.netloc

        hdrs: dict[str, str] = {
            "host": host,
            "x-amz-content-sha256": payload_hash,
            "x-amz-date": amz_date,
        }
        if content_type:
            hdrs["content-type"] = content_type

        sorted_keys = sorted(hdrs.keys())
        canonical_headers = "".join(f"{k}:{hdrs[k]}\n" for k in sorted_keys)
        signed_headers = ";".join(sorted_keys)
        canonical_request = "\n".join(
            [method.upper(), canonical_uri, "", canonical_headers, signed_headers, payload_hash]
        )
        credential_scope = f"{date_stamp}/{self.region}/s3/aws4_request"
        string_to_sign = "\n".join(
            [
                "AWS4-HMAC-SHA256",
                amz_date,
                credential_scope,
                sha256_hex(canonical_request),
            ]
        )
        k_date = _hmac_sha256(f"AWS4{self.secret_access_key}".encode("utf-8"), date_stamp)
        k_region = _hmac_sha256(k_date, self.region)
        k_service = _hmac_sha256(k_region, "s3")
        k_signing = _hmac_sha256(k_service, "aws4_request")
        signature = hmac.new(k_signing, string_to_sign.encode("utf-8"), hashlib.sha256).hexdigest()

        auth = (
            f"AWS4-HMAC-SHA256 Credential={self.access_key_id}/{credential_scope}, "
            f"SignedHeaders={signed_headers}, Signature={signature}"
        )
        out = {
            "X-Amz-Date": amz_date,
            "X-Amz-Content-Sha256": payload_hash,
            "Authorization": auth,
        }
        if content_type:
            out["Content-Type"] = content_type
        return out

    def _object_uri_path(self, object_key: str) -> str:
        encoded_key = urllib.parse.quote(object_key, safe="/-_.~")
        return f"/{self.bucket}/{encoded_key}"

    def put_object(
        self,
        *,
        tenant_id: str,
        product_id: str,
        document_id: str,
        product_version: str,
        locale: str,
        source_format: str,
        raw_bytes: bytes,
        content_type: str = "",
    ) -> CustodiedArtifact:
        if not raw_bytes:
            raise ObjectStorageError("cannot custody empty artifact bytes")
        digest = sha256_hex(raw_bytes)
        key = build_custodied_object_key(
            tenant_id=tenant_id,
            product_id=product_id,
            document_id=document_id,
            product_version=product_version,
            locale=locale,
            source_sha256=digest,
            source_format=source_format,
        )
        ctype = content_type or SOURCE_FORMAT_CONTENT_TYPES.get(source_format, "application/octet-stream")
        uri_path = self._object_uri_path(key)
        hdrs = self._sign_headers(method="PUT", canonical_uri=uri_path, payload=raw_bytes, content_type=ctype)
        req = urllib.request.Request(f"{self.endpoint_url}{uri_path}", data=raw_bytes, headers=hdrs, method="PUT")
        try:
            with urllib.request.urlopen(req, timeout=self.timeout_seconds) as resp:
                if resp.status not in (200, 201, 204):
                    raise ObjectStorageError(f"S3 PUT failed with HTTP {resp.status}")
        except urllib.error.URLError as exc:
            raise ObjectStorageError(f"S3 PUT failed: {exc}") from exc

        return CustodiedArtifact(
            object_key=key,
            tenant_id=tenant_id,
            product_id=product_id,
            document_id=document_id,
            product_version=product_version,
            locale=locale,
            source_format=source_format,
            source_sha256=digest,
            byte_size=len(raw_bytes),
            content_type=ctype,
            storage_uri=f"s3://{self.bucket}/{key}",
            stored_at=utc_now_iso(),
        )

    def get_object(
        self,
        *,
        tenant_id: str,
        object_key: str,
        expected_sha256: str | None = None,
    ) -> bytes:
        _assert_tenant_key(tenant_id, object_key)
        uri_path = self._object_uri_path(object_key)
        hdrs = self._sign_headers(method="GET", canonical_uri=uri_path, payload=b"")
        req = urllib.request.Request(f"{self.endpoint_url}{uri_path}", headers=hdrs, method="GET")
        try:
            with urllib.request.urlopen(req, timeout=self.timeout_seconds) as resp:
                raw = resp.read()
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                raise FileNotFoundError(f"custodied object not found: {object_key}") from exc
            raise ObjectStorageError(f"S3 GET failed with HTTP {exc.code}") from exc
        except urllib.error.URLError as exc:
            raise ObjectStorageError(f"S3 GET failed: {exc}") from exc
        _verify_sha256(raw, expected_sha256)
        return raw

    def delete_object(self, *, tenant_id: str, object_key: str) -> bool:
        _assert_tenant_key(tenant_id, object_key)
        uri_path = self._object_uri_path(object_key)
        hdrs = self._sign_headers(method="DELETE", canonical_uri=uri_path, payload=b"")
        req = urllib.request.Request(f"{self.endpoint_url}{uri_path}", headers=hdrs, method="DELETE")
        try:
            with urllib.request.urlopen(req, timeout=self.timeout_seconds) as resp:
                return resp.status in (200, 202, 204)
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                return False
            raise ObjectStorageError(f"S3 DELETE failed with HTTP {exc.code}") from exc
        except urllib.error.URLError as exc:
            raise ObjectStorageError(f"S3 DELETE failed: {exc}") from exc

    def head_object(self, *, tenant_id: str, object_key: str) -> dict[str, Any] | None:
        _assert_tenant_key(tenant_id, object_key)
        uri_path = self._object_uri_path(object_key)
        hdrs = self._sign_headers(method="HEAD", canonical_uri=uri_path, payload=b"")
        req = urllib.request.Request(f"{self.endpoint_url}{uri_path}", headers=hdrs, method="HEAD")
        try:
            with urllib.request.urlopen(req, timeout=self.timeout_seconds) as resp:
                return {
                    "object_key": object_key,
                    "byte_size": int(resp.headers.get("Content-Length") or 0),
                    "storage_uri": f"s3://{self.bucket}/{object_key}",
                }
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                return None
            raise ObjectStorageError(f"S3 HEAD failed with HTTP {exc.code}") from exc
        except urllib.error.URLError as exc:
            raise ObjectStorageError(f"S3 HEAD failed: {exc}") from exc
