from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path
import re
import sqlite3
import threading
from typing import Any

from backend.app.audit.events import redact_value

from .models import (
    DocumentVersion,
    KnowledgeQueryContext,
    Section,
    stable_prefixed_id,
    utc_now_iso,
)
from .ports import EmbeddingProviderPort

_TOKEN_RE = re.compile(r"[a-z0-9_]+(?:-[a-z0-9]+)*", flags=re.IGNORECASE)
_CODE_RE = re.compile(r"\b[A-Z]{2,6}-\d{2,6}\b")

_STOPWORDS = frozenset(
    {
        "de", "la", "el", "en", "es", "un", "una", "unos", "unas", "los", "las", "que",
        "por", "para", "con", "del", "al", "si", "se", "me", "mi", "mis", "tu", "tus",
        "su", "sus", "lo", "le", "les", "te", "nos", "como", "cual", "cuales", "sobre",
        "esta", "este", "estos", "estas", "son", "ser", "hay", "una", "pero", "mas", "sin",
        "the", "and", "for", "with", "from", "this", "that", "these", "those", "are", "was",
        "were", "is", "of", "to", "in", "on", "at", "an", "as", "be", "my", "your", "what",
        "how", "can", "does", "do", "am", "if", "or", "by", "it",
    }
)

# Lightweight bilingual stem/synonym folding for offline semantic matching (Spanish + English)
_SYNONYM_GROUPS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("concept_fail_grade", ("reprobar", "repro", "suspender", "suspe", "desaprobar", "fail", "failing", "riesgo", "riesg", "risk", "minima", "minim", "minimum", "threshold", "umbral", "umbra", "nota", "notas", "grade", "grades", "score", "calificacion", "calificaciones", "calif", "promedio", "aprobar", "aprob")),
    ("concept_appeal", ("apelacion", "apela", "apelar", "reclamo", "reclamar", "recla", "revision", "revis", "appeal", "appea", "dispute", "plazo", "deadline", "dias")),
    ("concept_enrollment", ("matricula", "matri", "matricular", "inscripcion", "inscr", "inscribir", "enroll", "enrol", "enrollment", "curso", "cursos", "course", "courses", "lote", "batch")),
    ("concept_convalidation", ("convalidacion", "conva", "convalidar", "homologacion", "homol", "homologar", "credit", "transfer")),
    ("concept_auth_error", ("token", "expirado", "expir", "expired", "audiencia", "audience", "permiso", "permisos", "permi", "permission", "unauthorized", "acceso", "acces", "access", "denegado", "denied")),
    ("concept_password_reset", ("clave", "contrasena", "contr", "password", "passw", "reset", "restablecer", "resta", "recuperar", "recupero", "recup", "bloqueo", "bloqueada", "bloqu", "locked")),
)

_SYNONYM_MAP: dict[str, str] = {}
for _canonical, _words in _SYNONYM_GROUPS:
    for _w in _words:
        _SYNONYM_MAP[_w] = _canonical


def _normalize_ascii(text: str) -> str:
    replacements = str.maketrans("áéíóúüñÁÉÍÓÚÜÑ", "aeiouunAEIOUUN")
    return text.translate(replacements).lower()


class DeterministicNgramEmbeddingProvider:
    """Zero-dependency deterministic 256-dim semantic vector provider (word stems + synonyms + char n-grams)."""

    def __init__(self, *, dims: int = 256) -> None:
        self.dims = dims

    def _add_feature(self, vec: list[float], feature: str, weight: float) -> None:
        h = hashlib.sha256(feature.encode("utf-8")).digest()
        idx = int.from_bytes(h[:2], "big") % self.dims
        sign = 1.0 if (h[2] & 1) == 0 else -1.0
        vec[idx] += sign * weight

    def embed(self, text: str) -> list[float]:
        norm = _normalize_ascii(text)
        vec = [0.0] * self.dims
        tokens = _TOKEN_RE.findall(norm)
        for tok in tokens:
            if len(tok) < 3 or tok in _STOPWORDS:
                continue
            self._add_feature(vec, f"w:{tok}", 2.0)
            stem = tok[:5] if len(tok) > 5 else tok
            self._add_feature(vec, f"s:{stem}", 1.2)
            concept = _SYNONYM_MAP.get(tok) or _SYNONYM_MAP.get(stem)
            if concept:
                self._add_feature(vec, f"c:{concept}", 3.5)
            if len(tok) >= 4:
                for i in range(len(tok) - 2):
                    self._add_feature(vec, f"g3:{tok[i:i+3]}", 0.4)
        magnitude = math.sqrt(sum(v * v for v in vec))
        if magnitude > 0:
            return [round(v / magnitude, 6) for v in vec]
        return vec


def cosine_similarity(a: list[float] | tuple[float, ...], b: list[float] | tuple[float, ...]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    return float(sum(x * y for x, y in zip(a, b)))


class SqliteKnowledgeStore:
    """Dedicated SQLite WAL knowledge store with FTS5 lexical + vector hybrid pre-filtered retrieval."""

    def __init__(
        self,
        db_path: str | Path,
        *,
        embedder: EmbeddingProviderPort | None = None,
    ) -> None:
        self.db_path = Path(db_path)
        if str(db_path) != ":memory:":
            self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.embedder = embedder or DeterministicNgramEmbeddingProvider()
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(str(db_path), check_same_thread=False, isolation_level=None)
        self._conn.row_factory = sqlite3.Row
        self._init_schema()

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    def _init_schema(self) -> None:
        with self._lock:
            self._conn.execute("PRAGMA journal_mode = WAL;")
            self._conn.execute("PRAGMA synchronous = NORMAL;")
            self._conn.execute("PRAGMA foreign_keys = ON;")
            self._conn.execute("PRAGMA busy_timeout = 5000;")
            self._conn.executescript(
                """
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
                    effective_from TEXT,
                    effective_until TEXT,
                    requires_ocr INTEGER NOT NULL DEFAULT 0,
                    security_findings_json TEXT NOT NULL DEFAULT '[]',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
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
                    vector_json TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_sections_scope
                    ON knowledge_sections (tenant_id, product_id, product_version, locale, document_id);

                CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_sections_fts USING fts5(
                    section_id UNINDEXED,
                    heading_path,
                    content,
                    tokenize = 'unicode61'
                );

                CREATE TABLE IF NOT EXISTS knowledge_ingestion_jobs (
                    job_id TEXT PRIMARY KEY,
                    trace_id TEXT NOT NULL,
                    job_type TEXT NOT NULL,
                    tenant_id TEXT NOT NULL,
                    product_id TEXT NOT NULL,
                    document_id TEXT NOT NULL,
                    product_version TEXT NOT NULL,
                    locale TEXT NOT NULL,
                    source_format TEXT NOT NULL,
                    source_sha256 TEXT NOT NULL,
                    object_key TEXT NOT NULL,
                    status TEXT NOT NULL,
                    attempt_count INTEGER NOT NULL DEFAULT 0,
                    max_attempts INTEGER NOT NULL DEFAULT 3,
                    lease_expires_at TEXT,
                    next_attempt_at TEXT,
                    embedding_model_version TEXT NOT NULL DEFAULT 'det-ngram-256-v1',
                    payload_meta_json TEXT NOT NULL,
                    security_findings_json TEXT NOT NULL DEFAULT '[]',
                    error_summary TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    completed_at TEXT
                );

                CREATE INDEX IF NOT EXISTS idx_jobs_status
                    ON knowledge_ingestion_jobs (status, lease_expires_at, created_at);

                CREATE TABLE IF NOT EXISTS knowledge_audit_events (
                    seq INTEGER PRIMARY KEY AUTOINCREMENT,
                    event_id TEXT NOT NULL UNIQUE,
                    trace_id TEXT NOT NULL,
                    tenant_id TEXT NOT NULL,
                    product_id TEXT NOT NULL,
                    actor_id TEXT NOT NULL,
                    role TEXT NOT NULL,
                    action TEXT NOT NULL,
                    outcome TEXT NOT NULL,
                    latency_ms REAL,
                    occurred_at TEXT NOT NULL,
                    event_json TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_knowledge_audit_trace
                    ON knowledge_audit_events (trace_id, seq);
                """
            )
            # Idempotent upgrades for databases created prior to 006
            doc_cols = {r["name"] for r in self._conn.execute("PRAGMA table_info(knowledge_documents)").fetchall()}
            if "object_key" not in doc_cols:
                self._conn.execute("ALTER TABLE knowledge_documents ADD COLUMN object_key TEXT;")
            sec_cols = {r["name"] for r in self._conn.execute("PRAGMA table_info(knowledge_sections)").fetchall()}
            if "embedding_model_version" not in sec_cols:
                self._conn.execute(
                    "ALTER TABLE knowledge_sections ADD COLUMN embedding_model_version TEXT NOT NULL DEFAULT 'det-ngram-256-v1';"
                )
            job_cols = {r["name"] for r in self._conn.execute("PRAGMA table_info(knowledge_ingestion_jobs)").fetchall()}
            if "next_attempt_at" not in job_cols:
                self._conn.execute("ALTER TABLE knowledge_ingestion_jobs ADD COLUMN next_attempt_at TEXT;")

    def upsert_document_with_sections(
        self,
        doc: DocumentVersion,
        sections: list[Section],
    ) -> None:
        """Atomically persist document version and replace its sections + FTS5 entries."""
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE;")
            try:
                existing = self._conn.execute(
                    """
                    SELECT created_at FROM knowledge_documents
                    WHERE tenant_id = ? AND product_id = ? AND document_id = ?
                      AND product_version = ? AND locale = ?
                    """,
                    (doc.tenant_id, doc.product_id, doc.document_id, doc.product_version, doc.locale),
                ).fetchone()
                created_at = existing["created_at"] if existing is not None else doc.created_at
                updated_at = utc_now_iso()

                self._conn.execute(
                    """
                    INSERT INTO knowledge_documents (
                        tenant_id, product_id, document_id, product_version, locale,
                        title, classification, lifecycle_status, source_format, source_uri,
                        source_sha256, object_key, owner, effective_from, effective_until, requires_ocr,
                        security_findings_json, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(tenant_id, product_id, document_id, product_version, locale) DO UPDATE SET
                        title = excluded.title,
                        classification = excluded.classification,
                        lifecycle_status = excluded.lifecycle_status,
                        source_format = excluded.source_format,
                        source_uri = excluded.source_uri,
                        source_sha256 = excluded.source_sha256,
                        object_key = COALESCE(excluded.object_key, knowledge_documents.object_key),
                        owner = excluded.owner,
                        effective_from = excluded.effective_from,
                        effective_until = excluded.effective_until,
                        requires_ocr = excluded.requires_ocr,
                        security_findings_json = excluded.security_findings_json,
                        updated_at = excluded.updated_at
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
                        1 if doc.requires_ocr else 0,
                        json.dumps(list(doc.security_findings), ensure_ascii=True),
                        created_at,
                        updated_at,
                    ),
                )

                # Cleanly replace prior sections + FTS rows for incremental update
                old_ids = [
                    r["section_id"]
                    for r in self._conn.execute(
                        """
                        SELECT section_id FROM knowledge_sections
                        WHERE tenant_id = ? AND product_id = ? AND document_id = ?
                          AND product_version = ? AND locale = ?
                        """,
                        (doc.tenant_id, doc.product_id, doc.document_id, doc.product_version, doc.locale),
                    ).fetchall()
                ]
                for sid in old_ids:
                    self._conn.execute("DELETE FROM knowledge_sections_fts WHERE section_id = ?", (sid,))
                self._conn.execute(
                    """
                    DELETE FROM knowledge_sections
                    WHERE tenant_id = ? AND product_id = ? AND document_id = ?
                      AND product_version = ? AND locale = ?
                    """,
                    (doc.tenant_id, doc.product_id, doc.document_id, doc.product_version, doc.locale),
                )

                for sec in sections:
                    vec = list(sec.vector) if sec.vector else self.embedder.embed(f"{sec.heading_path}\n{sec.content}")
                    self._conn.execute(
                        """
                        INSERT INTO knowledge_sections (
                            section_id, tenant_id, product_id, document_id, product_version,
                            locale, classification, heading_path, anchor, page_number,
                            content, chunk_hash, token_count, embedding_model_version, vector_json
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
                            sec.embedding_model_version,
                            json.dumps(vec, separators=(",", ":")),
                        ),
                    )
                    self._conn.execute(
                        "INSERT INTO knowledge_sections_fts (section_id, heading_path, content) VALUES (?, ?, ?)",
                        (sec.section_id, sec.heading_path, sec.content),
                    )

                self._conn.execute("COMMIT;")
            except Exception:
                self._conn.execute("ROLLBACK;")
                raise

    def update_lifecycle_status(
        self,
        *,
        tenant_id: str,
        product_id: str,
        document_id: str,
        product_version: str,
        new_status: str,
        locale: str | None = None,
    ) -> int:
        now = utc_now_iso()
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE;")
            try:
                if locale:
                    cur = self._conn.execute(
                        """
                        UPDATE knowledge_documents
                        SET lifecycle_status = ?, updated_at = ?
                        WHERE tenant_id = ? AND product_id = ? AND document_id = ?
                          AND product_version = ? AND locale = ?
                        """,
                        (new_status, now, tenant_id, product_id, document_id, product_version, locale),
                    )
                else:
                    cur = self._conn.execute(
                        """
                        UPDATE knowledge_documents
                        SET lifecycle_status = ?, updated_at = ?
                        WHERE tenant_id = ? AND product_id = ? AND document_id = ?
                          AND product_version = ?
                        """,
                        (new_status, now, tenant_id, product_id, document_id, product_version),
                    )
                self._conn.execute("COMMIT;")
                return cur.rowcount
            except Exception:
                self._conn.execute("ROLLBACK;")
                raise

    def get_document(
        self,
        *,
        tenant_id: str,
        product_id: str,
        document_id: str,
        product_version: str,
        locale: str,
    ) -> DocumentVersion | None:
        with self._lock:
            row = self._conn.execute(
                """
                SELECT * FROM knowledge_documents
                WHERE tenant_id = ? AND product_id = ? AND document_id = ?
                  AND product_version = ? AND locale = ?
                """,
                (tenant_id, product_id, document_id, product_version, locale),
            ).fetchone()
        if row is None:
            return None
        return DocumentVersion(
            document_id=row["document_id"],
            tenant_id=row["tenant_id"],
            product_id=row["product_id"],
            product_version=row["product_version"],
            locale=row["locale"],
            title=row["title"],
            classification=row["classification"],
            lifecycle_status=row["lifecycle_status"],
            source_format=row["source_format"],
            source_uri=row["source_uri"],
            source_sha256=row["source_sha256"],
            owner=row["owner"],
            effective_from=row["effective_from"],
            effective_until=row["effective_until"],
            requires_ocr=bool(row["requires_ocr"]),
            security_findings=tuple(json.loads(row["security_findings_json"])),
            object_key=row["object_key"] if "object_key" in row.keys() else None,
            created_at=row["created_at"],
            updated_at=row["updated_at"],
        )

    def list_supported_products(
        self,
        *,
        tenant_id: str,
        allowed_classifications: frozenset[str],
    ) -> list[dict[str, Any]]:
        cls_list = sorted(allowed_classifications)
        placeholders = ",".join("?" for _ in cls_list)
        with self._lock:
            rows = self._conn.execute(
                f"""
                SELECT product_id, COUNT(DISTINCT document_id) AS doc_count,
                       GROUP_CONCAT(DISTINCT product_version) AS versions,
                       GROUP_CONCAT(DISTINCT locale) AS locales
                FROM knowledge_documents
                WHERE tenant_id = ? AND lifecycle_status = 'published'
                  AND classification IN ({placeholders})
                GROUP BY product_id
                ORDER BY product_id ASC
                """,
                (tenant_id, *cls_list),
            ).fetchall()
        return [
            {
                "product_id": r["product_id"],
                "document_count": int(r["doc_count"]),
                "versions": sorted((r["versions"] or "").split(",")) if r["versions"] else [],
                "locales": sorted((r["locales"] or "").split(",")) if r["locales"] else [],
            }
            for r in rows
        ]

    def get_product_versions(
        self,
        *,
        tenant_id: str,
        product_id: str,
        allowed_classifications: frozenset[str],
    ) -> list[dict[str, Any]]:
        cls_list = sorted(allowed_classifications)
        placeholders = ",".join("?" for _ in cls_list)
        with self._lock:
            rows = self._conn.execute(
                f"""
                SELECT product_version, COUNT(DISTINCT document_id) AS doc_count,
                       GROUP_CONCAT(DISTINCT locale) AS locales
                FROM knowledge_documents
                WHERE tenant_id = ? AND product_id = ? AND lifecycle_status = 'published'
                  AND classification IN ({placeholders})
                GROUP BY product_version
                ORDER BY product_version ASC
                """,
                (tenant_id, product_id, *cls_list),
            ).fetchall()
        return [
            {
                "product_version": r["product_version"],
                "document_count": int(r["doc_count"]),
                "locales": sorted((r["locales"] or "").split(",")) if r["locales"] else [],
            }
            for r in rows
        ]

    def get_section_authorized(
        self,
        *,
        query_context: KnowledgeQueryContext,
        section_id: str,
        document_id: str | None = None,
        now_iso: str | None = None,
    ) -> dict[str, Any] | None:
        now = now_iso or utc_now_iso()
        cls_list = sorted(query_context.allowed_classifications)
        placeholders = ",".join("?" for _ in cls_list)
        params: list[Any] = [
            section_id,
            query_context.tenant_id,
            query_context.product_id,
            query_context.product_version,
            query_context.locale,
            *cls_list,
            now,
            now,
        ]
        doc_filter = ""
        if document_id:
            doc_filter = " AND s.document_id = ?"
            params.append(document_id)

        with self._lock:
            row = self._conn.execute(
                f"""
                SELECT s.*, d.title AS doc_title, d.source_uri
                FROM knowledge_sections s
                JOIN knowledge_documents d
                  ON d.tenant_id = s.tenant_id
                 AND d.product_id = s.product_id
                 AND d.document_id = s.document_id
                 AND d.product_version = s.product_version
                 AND d.locale = s.locale
                WHERE s.section_id = ?
                  AND d.tenant_id = ?
                  AND d.product_id = ?
                  AND d.product_version = ?
                  AND d.locale = ?
                  AND d.lifecycle_status = 'published'
                  AND d.classification IN ({placeholders})
                  AND (d.effective_from IS NULL OR d.effective_from <= ?)
                  AND (d.effective_until IS NULL OR d.effective_until >= ?)
                  {doc_filter}
                """,
                params,
            ).fetchone()
        if row is None:
            return None
        return self._row_to_hit(row, score=1.0, lexical_score=1.0, semantic_score=1.0)

    @staticmethod
    def _row_to_hit(
        row: sqlite3.Row,
        *,
        score: float,
        lexical_score: float,
        semantic_score: float,
    ) -> dict[str, Any]:
        page_num = row["page_number"]
        anchor = row["anchor"]
        page_or_anchor = f"page:{page_num}#{anchor}" if page_num is not None else anchor
        return {
            "section_id": row["section_id"],
            "document_id": row["document_id"],
            "document_title": row["doc_title"],
            "document_version": row["product_version"],
            "classification": row["classification"],
            "heading_path": row["heading_path"],
            "anchor": anchor,
            "page_number": page_num,
            "content": row["content"],
            "token_count": int(row["token_count"]),
            "embedding_model_version": (
                row["embedding_model_version"]
                if "embedding_model_version" in row.keys() and row["embedding_model_version"]
                else "det-ngram-256-v1"
            ),
            "score": round(score, 5),
            "lexical_score": round(lexical_score, 5),
            "semantic_score": round(semantic_score, 5),
            "citation": {
                "source_type": "document",
                "document_id": row["document_id"],
                "document_version": row["product_version"],
                "section_id": row["section_id"],
                "page_or_anchor": page_or_anchor,
                "retrieved_chunk_hash": row["chunk_hash"],
            },
        }

    def search_hybrid(
        self,
        *,
        query_context: KnowledgeQueryContext,
        query: str,
        top_k: int = 5,
        max_context_tokens: int = 2048,
        now_iso: str | None = None,
    ) -> list[dict[str, Any]]:
        """Pre-filter strictly server-side by tenant/product/version/locale/role, then hybrid RRF score."""
        now = now_iso or utc_now_iso()
        cls_list = sorted(query_context.allowed_classifications)
        placeholders = ",".join("?" for _ in cls_list)

        with self._lock:
            candidates = self._conn.execute(
                f"""
                SELECT s.*, d.title AS doc_title, d.source_uri
                FROM knowledge_sections s
                JOIN knowledge_documents d
                  ON d.tenant_id = s.tenant_id
                 AND d.product_id = s.product_id
                 AND d.document_id = s.document_id
                 AND d.product_version = s.product_version
                 AND d.locale = s.locale
                WHERE d.tenant_id = ?
                  AND d.product_id = ?
                  AND d.product_version = ?
                  AND d.locale = ?
                  AND d.lifecycle_status = 'published'
                  AND d.classification IN ({placeholders})
                  AND (d.effective_from IS NULL OR d.effective_from <= ?)
                  AND (d.effective_until IS NULL OR d.effective_until >= ?)
                """,
                (
                    query_context.tenant_id,
                    query_context.product_id,
                    query_context.product_version,
                    query_context.locale,
                    *cls_list,
                    now,
                    now,
                ),
            ).fetchall()

            if not candidates:
                return []

            candidate_ids = {r["section_id"] for r in candidates}

            # 1. Lexical FTS5 BM25 ranking over candidate pool
            fts_ranks: dict[str, int] = {}
            fts_scores: dict[str, float] = {}
            tokens = [t for t in _TOKEN_RE.findall(_normalize_ascii(query)) if len(t) >= 3 and t not in _STOPWORDS]
            if tokens:
                safe_fts_query = " OR ".join(f'"{t}"' for t in tokens[:16])
                try:
                    fts_rows = self._conn.execute(
                        """
                        SELECT section_id, bm25(knowledge_sections_fts) AS rank_score
                        FROM knowledge_sections_fts
                        WHERE knowledge_sections_fts MATCH ?
                        ORDER BY rank_score ASC
                        LIMIT 100
                        """,
                        (safe_fts_query,),
                    ).fetchall()
                    rank_pos = 1
                    for fr in fts_rows:
                        sid = fr["section_id"]
                        if sid in candidate_ids:
                            fts_ranks[sid] = rank_pos
                            fts_scores[sid] = 1.0 / (1.0 + max(0.0, float(fr["rank_score"])))
                            rank_pos += 1
                except sqlite3.OperationalError:
                    pass

        # 2. Semantic cosine ranking + exact code boost
        q_vec = self.embedder.embed(query)
        exact_codes = _CODE_RE.findall(query.upper())
        sem_scored: list[tuple[float, sqlite3.Row]] = []
        for row in candidates:
            s_vec = json.loads(row["vector_json"])
            sim = max(0.0, cosine_similarity(q_vec, s_vec))
            sem_scored.append((sim, row))

        sem_scored.sort(key=lambda pair: (-pair[0], pair[1]["section_id"]))
        sem_ranks = {row["section_id"]: idx for idx, (_, row) in enumerate(sem_scored, 1)}
        sem_scores = {row["section_id"]: sim for sim, row in sem_scored}

        # 3. Reciprocal Rank Fusion (RRF) + exact-code boost
        fused: list[tuple[float, sqlite3.Row]] = []
        for row in candidates:
            sid = row["section_id"]
            lex_r = fts_ranks.get(sid)
            sem_r = sem_ranks[sid]
            sem_s = sem_scores[sid]
            lex_s = fts_scores.get(sid, 0.0)

            rrf = (0.5 / (20 + lex_r) if lex_r is not None else 0.0) + (0.5 / (20 + sem_r))
            code_boost = 0.0
            if exact_codes:
                haystack = f"{row['heading_path']} {row['content']}".upper()
                if any(code in haystack for code in exact_codes):
                    code_boost = 1.0
            total = rrf + sem_s + (0.35 * lex_s) + code_boost

            # Filter completely irrelevant chunks (0 lexical match, 0 exact code, low semantic sim)
            if lex_r is None and code_boost == 0.0 and sem_s < 0.14:
                continue
            fused.append((total, row))

        fused.sort(key=lambda pair: (-pair[0], pair[1]["section_id"]))

        # 4. Enforce top_k and max_context_tokens budget
        selected: list[dict[str, Any]] = []
        used_tokens = 0
        for total_score, row in fused:
            if len(selected) >= top_k:
                break
            sec_tokens = int(row["token_count"])
            if selected and (used_tokens + sec_tokens) > max_context_tokens:
                continue
            if not selected and sec_tokens > max_context_tokens:
                # Never exceed max_context_tokens even for a single oversized chunk: skip if budget tiny
                continue
            sid = row["section_id"]
            selected.append(
                self._row_to_hit(
                    row,
                    score=total_score,
                    lexical_score=fts_scores.get(sid, 0.0),
                    semantic_score=sem_scores.get(sid, 0.0),
                )
            )
            used_tokens += sec_tokens
        return selected

    def append_audit_event(self, event: dict[str, Any]) -> None:
        now = str(event.get("occurred_at") or utc_now_iso())
        redacted = redact_value(dict(event))
        redacted["occurred_at"] = now
        event_id = str(
            redacted.get("event_id")
            or stable_prefixed_id(
                "kaud",
                [redacted.get("trace_id", ""), redacted.get("action", ""), redacted.get("outcome", ""), now, id(redacted)],
            )
        )
        redacted["event_id"] = event_id
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE;")
            try:
                self._conn.execute(
                    """
                    INSERT INTO knowledge_audit_events (
                        event_id, trace_id, tenant_id, product_id, actor_id, role,
                        action, outcome, latency_ms, occurred_at, event_json
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        event_id,
                        str(redacted.get("trace_id", "")),
                        str(redacted.get("tenant_id", "")),
                        str(redacted.get("product_id", "")),
                        str(redacted.get("actor_id", "")),
                        str(redacted.get("role", "")),
                        str(redacted.get("action", "")),
                        str(redacted.get("outcome", "")),
                        redacted.get("latency_ms"),
                        now,
                        json.dumps(redacted, sort_keys=True, separators=(",", ":"), ensure_ascii=True),
                    ),
                )
                self._conn.execute("COMMIT;")
            except Exception:
                self._conn.execute("ROLLBACK;")
                raise

    def query_audit_by_trace(
        self,
        *,
        tenant_id: str,
        product_id: str,
        trace_id: str,
        actor_id: str | None = None,
    ) -> list[dict[str, Any]]:
        with self._lock:
            if actor_id is not None:
                rows = self._conn.execute(
                    """
                    SELECT event_json FROM knowledge_audit_events
                    WHERE tenant_id = ? AND product_id = ? AND trace_id = ? AND actor_id = ?
                    ORDER BY seq ASC
                    """,
                    (tenant_id, product_id, trace_id, actor_id),
                ).fetchall()
            else:
                rows = self._conn.execute(
                    """
                    SELECT event_json FROM knowledge_audit_events
                    WHERE tenant_id = ? AND product_id = ? AND trace_id = ?
                    ORDER BY seq ASC
                    """,
                    (tenant_id, product_id, trace_id),
                ).fetchall()
        return [json.loads(r["event_json"]) for r in rows]

    def list_retired_documents_older_than(
        self,
        *,
        cutoff_iso: str,
        tenant_id: str | None = None,
    ) -> list[dict[str, Any]]:
        with self._lock:
            if tenant_id:
                rows = self._conn.execute(
                    """
                    SELECT tenant_id, product_id, document_id, product_version, locale, object_key
                    FROM knowledge_documents
                    WHERE tenant_id = ? AND lifecycle_status = 'retired' AND updated_at < ?
                    """,
                    (tenant_id, cutoff_iso),
                ).fetchall()
            else:
                rows = self._conn.execute(
                    """
                    SELECT tenant_id, product_id, document_id, product_version, locale, object_key
                    FROM knowledge_documents
                    WHERE lifecycle_status = 'retired' AND updated_at < ?
                    """,
                    (cutoff_iso,),
                ).fetchall()
        return [dict(r) for r in rows]

    def purge_document_version(
        self,
        *,
        tenant_id: str,
        product_id: str,
        document_id: str,
        product_version: str,
        locale: str,
    ) -> dict[str, Any]:
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE;")
            try:
                doc_row = self._conn.execute(
                    """
                    SELECT object_key FROM knowledge_documents
                    WHERE tenant_id = ? AND product_id = ? AND document_id = ?
                      AND product_version = ? AND locale = ?
                    """,
                    (tenant_id, product_id, document_id, product_version, locale),
                ).fetchone()
                sec_ids = [
                    r["section_id"]
                    for r in self._conn.execute(
                        """
                        SELECT section_id FROM knowledge_sections
                        WHERE tenant_id = ? AND product_id = ? AND document_id = ?
                          AND product_version = ? AND locale = ?
                        """,
                        (tenant_id, product_id, document_id, product_version, locale),
                    ).fetchall()
                ]
                for sid in sec_ids:
                    self._conn.execute("DELETE FROM knowledge_sections_fts WHERE section_id = ?", (sid,))
                c_sec = self._conn.execute(
                    """
                    DELETE FROM knowledge_sections
                    WHERE tenant_id = ? AND product_id = ? AND document_id = ?
                      AND product_version = ? AND locale = ?
                    """,
                    (tenant_id, product_id, document_id, product_version, locale),
                ).rowcount
                c_doc = self._conn.execute(
                    """
                    DELETE FROM knowledge_documents
                    WHERE tenant_id = ? AND product_id = ? AND document_id = ?
                      AND product_version = ? AND locale = ?
                    """,
                    (tenant_id, product_id, document_id, product_version, locale),
                ).rowcount
                self._conn.execute("COMMIT;")
                return {
                    "documents": c_doc,
                    "sections": c_sec,
                    "object_key": doc_row["object_key"] if doc_row else None,
                }
            except Exception:
                self._conn.execute("ROLLBACK;")
                raise

    def purge_tenant_knowledge(self, *, tenant_id: str) -> dict[str, Any]:
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE;")
            try:
                obj_keys = [
                    r["object_key"]
                    for r in self._conn.execute(
                        "SELECT DISTINCT object_key FROM knowledge_documents WHERE tenant_id = ? AND object_key IS NOT NULL",
                        (tenant_id,),
                    ).fetchall()
                ]
                job_obj_keys = [
                    r["object_key"]
                    for r in self._conn.execute(
                        "SELECT DISTINCT object_key FROM knowledge_ingestion_jobs WHERE tenant_id = ? AND object_key != ''",
                        (tenant_id,),
                    ).fetchall()
                ]
                all_keys = sorted(set(obj_keys + job_obj_keys))
                sec_ids = [
                    r["section_id"]
                    for r in self._conn.execute(
                        "SELECT section_id FROM knowledge_sections WHERE tenant_id = ?",
                        (tenant_id,),
                    ).fetchall()
                ]
                for sid in sec_ids:
                    self._conn.execute("DELETE FROM knowledge_sections_fts WHERE section_id = ?", (sid,))
                c_sec = self._conn.execute(
                    "DELETE FROM knowledge_sections WHERE tenant_id = ?", (tenant_id,)
                ).rowcount
                c_doc = self._conn.execute(
                    "DELETE FROM knowledge_documents WHERE tenant_id = ?", (tenant_id,)
                ).rowcount
                c_jobs = self._conn.execute(
                    "DELETE FROM knowledge_ingestion_jobs WHERE tenant_id = ?", (tenant_id,)
                ).rowcount
                c_aud = self._conn.execute(
                    "DELETE FROM knowledge_audit_events WHERE tenant_id = ?", (tenant_id,)
                ).rowcount
                self._conn.execute("COMMIT;")
                return {
                    "documents": c_doc,
                    "sections": c_sec,
                    "ingestion_jobs": c_jobs,
                    "audit_events": c_aud,
                    "object_keys": all_keys,
                }
            except Exception:
                self._conn.execute("ROLLBACK;")
                raise

    def purge_audit_older_than(self, *, cutoff_iso: str, tenant_id: str | None = None) -> int:
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE;")
            try:
                if tenant_id:
                    cur = self._conn.execute(
                        "DELETE FROM knowledge_audit_events WHERE tenant_id = ? AND occurred_at < ?",
                        (tenant_id, cutoff_iso),
                    )
                else:
                    cur = self._conn.execute(
                        "DELETE FROM knowledge_audit_events WHERE occurred_at < ?",
                        (cutoff_iso,),
                    )
                self._conn.execute("COMMIT;")
                return cur.rowcount
            except Exception:
                self._conn.execute("ROLLBACK;")
                raise

    def erase_user_audit(self, *, tenant_id: str, actor_id: str) -> int:
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE;")
            try:
                cur = self._conn.execute(
                    "DELETE FROM knowledge_audit_events WHERE tenant_id = ? AND actor_id = ?",
                    (tenant_id, actor_id),
                )
                self._conn.execute("COMMIT;")
                return cur.rowcount
            except Exception:
                self._conn.execute("ROLLBACK;")
                raise

    def list_documents_by_status(
        self,
        *,
        tenant_id: str | None = None,
        statuses: tuple[str, ...] | list[str] | None = None,
    ) -> list[DocumentVersion]:
        sql = "SELECT * FROM knowledge_documents WHERE 1=1"
        params: list[Any] = []
        if tenant_id is not None:
            sql += " AND tenant_id = ?"
            params.append(tenant_id)
        if statuses:
            ph = ",".join("?" for _ in statuses)
            sql += f" AND lifecycle_status IN ({ph})"
            params.extend(statuses)
        sql += " ORDER BY updated_at DESC"
        with self._lock:
            rows = self._conn.execute(sql, tuple(params)).fetchall()
        return [
            DocumentVersion(
                document_id=r["document_id"],
                tenant_id=r["tenant_id"],
                product_id=r["product_id"],
                product_version=r["product_version"],
                locale=r["locale"],
                title=r["title"],
                classification=r["classification"],
                lifecycle_status=r["lifecycle_status"],
                source_format=r["source_format"],
                source_uri=r["source_uri"],
                source_sha256=r["source_sha256"],
                owner=r["owner"],
                effective_from=r["effective_from"],
                effective_until=r["effective_until"],
                requires_ocr=bool(r["requires_ocr"]),
                security_findings=tuple(json.loads(r["security_findings_json"])),
                object_key=r["object_key"] if "object_key" in r.keys() else None,
                created_at=r["created_at"],
                updated_at=r["updated_at"],
            )
            for r in rows
        ]

    def transition_document_status(
        self,
        *,
        tenant_id: str,
        product_id: str,
        document_id: str,
        product_version: str,
        locale: str,
        expected_updated_at: str,
        new_status: str,
    ) -> DocumentVersion:
        """Optimistic-concurrency status transition (raises ValueError on stale expected_updated_at)."""
        now = utc_now_iso()
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE;")
            try:
                row = self._conn.execute(
                    """
                    SELECT * FROM knowledge_documents
                    WHERE tenant_id = ? AND product_id = ? AND document_id = ?
                      AND product_version = ? AND locale = ?
                    """,
                    (tenant_id, product_id, document_id, product_version, locale),
                ).fetchone()
                if row is None:
                    raise FileNotFoundError("Document version not found")
                if row["updated_at"] != expected_updated_at:
                    raise ValueError(
                        f"stale_state_conflict: expected updated_at '{expected_updated_at}', current '{row['updated_at']}'"
                    )
                self._conn.execute(
                    """
                    UPDATE knowledge_documents
                    SET lifecycle_status = ?, updated_at = ?
                    WHERE tenant_id = ? AND product_id = ? AND document_id = ?
                      AND product_version = ? AND locale = ?
                    """,
                    (new_status, now, tenant_id, product_id, document_id, product_version, locale),
                )
                self._conn.execute("COMMIT;")
            except Exception:
                self._conn.execute("ROLLBACK;")
                raise
        doc = self.get_document(
            tenant_id=tenant_id,
            product_id=product_id,
            document_id=document_id,
            product_version=product_version,
            locale=locale,
        )
        assert doc is not None
        return doc


class HybridKnowledgeRetriever:
    """Default zero-dependency RetrieverPort adapter combining SQLite FTS5 BM25 + semantic vectors."""

    def __init__(self, store: SqliteKnowledgeStore) -> None:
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
