from __future__ import annotations

from typing import Any, Protocol


class PdfExtractorPort(Protocol):
    def extract_pages(self, raw_bytes: bytes) -> list[tuple[int, str]]: ...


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
