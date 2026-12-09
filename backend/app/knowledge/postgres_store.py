from __future__ import annotations

import json
from typing import Any

from .models import (
    DEFAULT_EMBEDDING_MODEL_VERSION,
    DocumentVersion,
    KnowledgeQueryContext,
    Section,
    utc_now_iso,
)
from .ports import EmbeddingProviderPort
from .store import DeterministicNgramEmbeddingProvider

POSTGRES_PGVECTOR_DDL = """
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS knowledge_documents (
    tenant_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    document_id TEXT NOT NULL,
    product_version TEXT NOT NULL,
    locale TEXT NOT NULL,
    title TEXT NOT NULL,
    classification TEXT NOT NULL,
    lifecycle_status TEXT NOT NULL,
    source_format TEXT NOT NULL,
    source_uri TEXT NOT NULL,
    source_sha256 TEXT NOT NULL,
    object_key TEXT,
    owner TEXT NOT NULL,
    effective_from TIMESTAMPTZ,
    effective_until TIMESTAMPTZ,
    requires_ocr BOOLEAN NOT NULL DEFAULT FALSE,
    security_findings_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (tenant_id, product_id, document_id, product_version, locale)
);

CREATE TABLE IF NOT EXISTS knowledge_sections (
    section_id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    document_id TEXT NOT NULL,
    product_version TEXT NOT NULL,
    locale TEXT NOT NULL,
    classification TEXT NOT NULL,
    heading_path TEXT NOT NULL,
    anchor TEXT NOT NULL,
    page_number INTEGER,
    content TEXT NOT NULL,
    chunk_hash TEXT NOT NULL,
    token_count INTEGER NOT NULL,
    embedding_model_version TEXT NOT NULL DEFAULT 'det-ngram-256-v1',
    embedding vector(256) NOT NULL,
    search_tsv tsvector GENERATED ALWAYS AS (
        to_tsvector('simple', coalesce(heading_path, '') || ' ' || coalesce(content, ''))
    ) STORED
);

CREATE INDEX IF NOT EXISTS idx_pg_sections_scope
    ON knowledge_sections (tenant_id, product_id, product_version, locale, classification);
CREATE INDEX IF NOT EXISTS idx_pg_sections_tsv
    ON knowledge_sections USING GIN (search_tsv);
"""


def format_pgvector_literal(vec: list[float] | tuple[float, ...]) -> str:
    return "[" + ",".join(f"{float(v):.6f}" for v in vec) + "]"


class PostgresPgVectorKnowledgeStore:
    """Production PostgreSQL + pgvector knowledge store adapter (optional psycopg driver or injectable DB-API conn)."""

    def __init__(
        self,
        *,
        dsn: str = "",
        connection: Any | None = None,
        embedder: EmbeddingProviderPort | None = None,
        embedding_model_version: str = DEFAULT_EMBEDDING_MODEL_VERSION,
        production_mode: bool = False,
    ) -> None:
        if connection is None:
            if not dsn.strip():
                raise ValueError("either a DB-API connection or PostgreSQL dsn is required")
            if production_mode and "sslmode=disable" in dsn.lower():
                raise ValueError("production_mode forbids sslmode=disable for PostgreSQL connections (FR-012)")
            try:
                import psycopg  # type: ignore[import-not-found]
            except ImportError as exc:
                raise ImportError(
                    "psycopg is not installed; install psycopg[binary] or pass a DB-API connection"
                ) from exc
            self._conn = psycopg.connect(dsn)
        else:
            self._conn = connection
        self.embedder = embedder or DeterministicNgramEmbeddingProvider()
        self.embedding_model_version = embedding_model_version

    def init_schema(self) -> None:
        with self._conn.cursor() as cur:
            cur.execute(POSTGRES_PGVECTOR_DDL)
        self._conn.commit()

    def upsert_document_with_sections(self, doc: DocumentVersion, sections: list[Section]) -> None:
        now = utc_now_iso()
        with self._conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO knowledge_documents (
                    tenant_id, product_id, document_id, product_version, locale,
                    title, classification, lifecycle_status, source_format, source_uri,
                    source_sha256, object_key, owner, effective_from, effective_until,
                    requires_ocr, security_findings_json, created_at, updated_at
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s, %s)
                ON CONFLICT (tenant_id, product_id, document_id, product_version, locale) DO UPDATE SET
                    title = EXCLUDED.title,
                    classification = EXCLUDED.classification,
                    lifecycle_status = EXCLUDED.lifecycle_status,
                    source_format = EXCLUDED.source_format,
                    source_uri = EXCLUDED.source_uri,
                    source_sha256 = EXCLUDED.source_sha256,
                    object_key = COALESCE(EXCLUDED.object_key, knowledge_documents.object_key),
                    owner = EXCLUDED.owner,
                    effective_from = EXCLUDED.effective_from,
                    effective_until = EXCLUDED.effective_until,
                    requires_ocr = EXCLUDED.requires_ocr,
                    security_findings_json = EXCLUDED.security_findings_json,
                    updated_at = EXCLUDED.updated_at
                """,
                (
                    doc.tenant_id,
                    doc.product_id,
                    doc.document_id,
                    doc.product_version,
                    doc.locale,
                    doc.title,
                    doc.classification,
                    doc.lifecycle_status,
                    doc.source_format,
                    doc.source_uri,
                    doc.source_sha256,
                    doc.object_key,
                    doc.owner,
                    doc.effective_from,
                    doc.effective_until,
                    bool(doc.requires_ocr),
                    json.dumps(list(doc.security_findings), ensure_ascii=True),
                    doc.created_at,
                    now,
                ),
            )
            cur.execute(
                """
                DELETE FROM knowledge_sections
                WHERE tenant_id = %s AND product_id = %s AND document_id = %s
                  AND product_version = %s AND locale = %s
                """,
                (doc.tenant_id, doc.product_id, doc.document_id, doc.product_version, doc.locale),
            )
            for sec in sections:
                vec = list(sec.vector) if sec.vector else self.embedder.embed(f"{sec.heading_path}\n{sec.content}")
                cur.execute(
                    """
                    INSERT INTO knowledge_sections (
                        section_id, tenant_id, product_id, document_id, product_version,
                        locale, classification, heading_path, anchor, page_number,
                        content, chunk_hash, token_count, embedding_model_version, embedding
                    ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::vector)
                    """,
                    (
                        sec.section_id,
                        doc.tenant_id,
                        doc.product_id,
                        doc.document_id,
                        doc.product_version,
                        doc.locale,
                        doc.classification,
                        sec.heading_path,
                        sec.anchor,
                        sec.page_number,
                        sec.content,
                        sec.chunk_hash,
                        sec.token_count,
                        sec.embedding_model_version or self.embedding_model_version,
                        format_pgvector_literal(vec),
                    ),
                )
        self._conn.commit()

    def search_hybrid(
        self,
        *,
        query_context: KnowledgeQueryContext,
        query: str,
        top_k: int = 5,
        max_context_tokens: int = 2048,
        now_iso: str | None = None,
    ) -> list[dict[str, Any]]:
        """Pre-filtered server-side SQL combining pgvector cosine similarity + PostgreSQL tsvector BM25/ts_rank."""
        now = now_iso or utc_now_iso()
        cls_list = sorted(query_context.allowed_classifications)
        cls_placeholders = ",".join("%s" for _ in cls_list)
        q_vec_lit = format_pgvector_literal(self.embedder.embed(query))

        sql = f"""
        SELECT
            s.section_id,
            s.document_id,
            d.title AS doc_title,
            s.product_version,
            s.classification,
            s.heading_path,
            s.anchor,
            s.page_number,
            s.content,
            s.chunk_hash,
            s.token_count,
            s.embedding_model_version,
            ts_rank_cd(s.search_tsv, plainto_tsquery('simple', %s)) AS lexical_score,
            GREATEST(0.0, 1.0 - (s.embedding <=> %s::vector)) AS semantic_score
        FROM knowledge_sections s
        JOIN knowledge_documents d
          ON d.tenant_id = s.tenant_id
         AND d.product_id = s.product_id
         AND d.document_id = s.document_id
         AND d.product_version = s.product_version
         AND d.locale = s.locale
        WHERE d.tenant_id = %s
          AND d.product_id = %s
          AND d.product_version = %s
          AND d.locale = %s
          AND d.lifecycle_status = 'published'
          AND d.classification IN ({cls_placeholders})
          AND (d.effective_from IS NULL OR d.effective_from <= %s)
          AND (d.effective_until IS NULL OR d.effective_until >= %s)
        ORDER BY (0.35 * ts_rank_cd(s.search_tsv, plainto_tsquery('simple', %s)) + GREATEST(0.0, 1.0 - (s.embedding <=> %s::vector))) DESC
        LIMIT %s
        """
        params: tuple[Any, ...] = (
            query,
            q_vec_lit,
            query_context.tenant_id,
            query_context.product_id,
            query_context.product_version,
            query_context.locale,
            *cls_list,
            now,
            now,
            query,
            q_vec_lit,
            max(1, top_k * 3),
        )
        with self._conn.cursor() as cur:
            cur.execute(sql, params)
            rows = cur.fetchall()

        selected: list[dict[str, Any]] = []
        used_tokens = 0
        for row in rows:
            if len(selected) >= top_k:
                break
            if isinstance(row, dict):
                r = row
            else:
                cols = (
                    "section_id",
                    "document_id",
                    "doc_title",
                    "product_version",
                    "classification",
                    "heading_path",
                    "anchor",
                    "page_number",
                    "content",
                    "chunk_hash",
                    "token_count",
                    "embedding_model_version",
                    "lexical_score",
                    "semantic_score",
                )
                r = dict(zip(cols, row))

            tok = int(r["token_count"])
            if (used_tokens + tok) > max_context_tokens:
                continue
            lex = float(r["lexical_score"])
            sem = float(r["semantic_score"])
            score = round(sem + 0.35 * lex, 5)
            page_num = r["page_number"]
            anchor = r["anchor"]
            page_or_anchor = f"page:{page_num}#{anchor}" if page_num is not None else anchor
            selected.append(
                {
                    "section_id": r["section_id"],
                    "document_id": r["document_id"],
                    "document_title": r["doc_title"],
                    "document_version": r["product_version"],
                    "classification": r["classification"],
                    "heading_path": r["heading_path"],
                    "anchor": anchor,
                    "page_number": page_num,
                    "content": r["content"],
                    "token_count": tok,
                    "embedding_model_version": r.get("embedding_model_version") or self.embedding_model_version,
                    "score": score,
                    "lexical_score": round(lex, 5),
                    "semantic_score": round(sem, 5),
                    "citation": {
                        "source_type": "document",
                        "document_id": r["document_id"],
                        "document_version": r["product_version"],
                        "section_id": r["section_id"],
                        "page_or_anchor": page_or_anchor,
                        "retrieved_chunk_hash": r["chunk_hash"],
                    },
                }
            )
            used_tokens += tok
        return selected


class PostgresPgVectorRetriever:
    """RetrieverPort adapter delegating hybrid queries to `PostgresPgVectorKnowledgeStore`."""

    def __init__(self, store: PostgresPgVectorKnowledgeStore) -> None:
        self.store = store

    def search_hybrid(
        self,
        *,
        query_context: KnowledgeQueryContext,
        query: str,
        top_k: int = 5,
        max_context_tokens: int = 2048,
        now_iso: str | None = None,
    ) -> list[dict[str, Any]]:
        return self.store.search_hybrid(
            query_context=query_context,
            query=query,
            top_k=top_k,
            max_context_tokens=max_context_tokens,
            now_iso=now_iso,
        )
