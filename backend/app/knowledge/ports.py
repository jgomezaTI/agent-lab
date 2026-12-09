from __future__ import annotations

from typing import Any, Protocol


class PdfExtractorPort(Protocol):
    def extract_pages(self, raw_bytes: bytes) -> list[tuple[int, str]]: ...


class DocumentParserPort(Protocol):
    def parse(self, raw_bytes: bytes, *, default_title: str = "Document") -> list[Any]: ...


class ObjectStoragePort(Protocol):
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
        content_type: str = "application/octet-stream",
    ) -> Any: ...

    def get_object(
        self,
        *,
        tenant_id: str,
        object_key: str,
        expected_sha256: str | None = None,
    ) -> bytes: ...

    def delete_object(self, *, tenant_id: str, object_key: str) -> bool: ...

    def head_object(self, *, tenant_id: str, object_key: str) -> dict[str, Any] | None: ...


class EmbeddingProviderPort(Protocol):
    def embed(self, text: str) -> list[float]: ...


class RetrieverPort(Protocol):
    def search_hybrid(
        self,
        *,
        query_context: Any,
        query: str,
        top_k: int,
        max_context_tokens: int,
        now_iso: str | None = None,
    ) -> list[dict[str, Any]]: ...
