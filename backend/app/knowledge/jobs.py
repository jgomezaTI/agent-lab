from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
from typing import Any, Callable

from .models import (
    DEFAULT_EMBEDDING_MODEL_VERSION,
    IngestionJob,
    sha256_hex,
    stable_prefixed_id,
)
from .ports import ObjectStoragePort
from .service import KnowledgeService


class AsyncIngestionJobQueue:
    """Persistent DB-backed asynchronous ingestion & re-indexing queue with lease recovery (FR-004)."""

    def __init__(
        self,
        *,
        service: KnowledgeService,
        object_store: ObjectStoragePort,
        max_attempts: int = 3,
        processing_lease_seconds: float = 300.0,
        base_backoff_seconds: float = 2.0,
        clock: Callable[[], datetime] | None = None,
    ) -> None:
        self.service = service
        self.store = service.store
        self.object_store = object_store
        self.max_attempts = max(1, int(max_attempts))
        self.processing_lease_seconds = float(processing_lease_seconds)
        self.base_backoff_seconds = max(0.0, float(base_backoff_seconds))
        self._clock = clock or (lambda: datetime.now(timezone.utc))

    def _now_iso(self) -> str:
        return self._clock().isoformat()

    @staticmethod
    def _row_to_job(row: Any) -> IngestionJob:
        return IngestionJob(
            job_id=row["job_id"],
            trace_id=row["trace_id"],
            job_type=row["job_type"],
            tenant_id=row["tenant_id"],
            product_id=row["product_id"],
            document_id=row["document_id"],
            product_version=row["product_version"],
            locale=row["locale"],
            source_format=row["source_format"],
            source_sha256=row["source_sha256"],
            object_key=row["object_key"],
            status=row["status"],
            attempt_count=int(row["attempt_count"]),
            max_attempts=int(row["max_attempts"]),
            lease_expires_at=row["lease_expires_at"],
            embedding_model_version=row["embedding_model_version"],
            security_findings=tuple(json.loads(row["security_findings_json"])),
            error_summary=row["error_summary"],
            created_at=row["created_at"],
            updated_at=row["updated_at"],
            completed_at=row["completed_at"],
        )

    def enqueue_ingest(
        self,
        *,
        document_id: str,
        tenant_id: str,
        product_id: str,
        product_version: str,
        locale: str,
        title: str,
        classification: str,
        source_format: str,
        source_uri: str,
        raw_bytes: bytes,
        owner: str,
        actor_role: str = "operator",
        trace_id: str = "trc_job",
        publish: bool = True,
        effective_from: str | None = None,
        effective_until: str | None = None,
        embedding_model_version: str | None = None,
    ) -> IngestionJob:
        if len(raw_bytes) > self.service.max_manual_bytes:
            raise ValueError(f"Manual exceeds maximum allowed size ({self.service.max_manual_bytes} bytes)")
        digest = sha256_hex(raw_bytes)
        emb_ver = embedding_model_version or self.service.embedding_model_version
        now = self._now_iso()

        # Idempotent deduplication for identical active/completed SHA-256 job in same scope
        with self.store._lock:
            existing = self.store._conn.execute(
                """
                SELECT * FROM knowledge_ingestion_jobs
                WHERE tenant_id = ? AND product_id = ? AND document_id = ?
                  AND product_version = ? AND locale = ? AND source_sha256 = ?
                  AND job_type = 'ingest' AND status IN ('queued', 'processing', 'published')
                ORDER BY created_at DESC LIMIT 1
                """,
                (tenant_id, product_id, document_id, product_version, locale, digest),
            ).fetchone()
            if existing is not None:
                return self._row_to_job(existing)

        # Custody raw artifact immediately (if non-empty; empty bytes handled cleanly as unreadable job)
        object_key = ""
        if raw_bytes:
            artifact = self.object_store.put_object(
                tenant_id=tenant_id,
                product_id=product_id,
                document_id=document_id,
                product_version=product_version,
                locale=locale,
                source_format=source_format,
                raw_bytes=raw_bytes,
            )
            object_key = artifact.object_key

        job_id = stable_prefixed_id(
            "job",
            [tenant_id, product_id, document_id, product_version, locale, digest, "ingest", now],
        )
        payload_meta = {
            "title": title,
            "classification": classification,
            "source_uri": source_uri,
            "owner": owner,
            "actor_role": actor_role,
            "publish": publish,
            "effective_from": effective_from,
            "effective_until": effective_until,
            "empty_payload": len(raw_bytes) == 0,
        }
        job = IngestionJob(
            job_id=job_id,
            trace_id=trace_id,
            job_type="ingest",
            tenant_id=tenant_id,
            product_id=product_id,
            document_id=document_id,
            product_version=product_version,
            locale=locale,
            source_format=source_format,
            source_sha256=digest,
            object_key=object_key,
            status="queued",
            attempt_count=0,
            max_attempts=self.max_attempts,
            embedding_model_version=emb_ver,
            created_at=now,
            updated_at=now,
        )
        with self.store._lock:
            self.store._conn.execute("BEGIN IMMEDIATE;")
            try:
                self.store._conn.execute(
                    """
                    INSERT INTO knowledge_ingestion_jobs (
                        job_id, trace_id, job_type, tenant_id, product_id, document_id,
                        product_version, locale, source_format, source_sha256, object_key,
                        status, attempt_count, max_attempts, lease_expires_at,
                        embedding_model_version, payload_meta_json, security_findings_json,
                        error_summary, created_at, updated_at, completed_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        job.job_id,
                        job.trace_id,
                        job.job_type,
                        job.tenant_id,
                        job.product_id,
                        job.document_id,
                        job.product_version,
                        job.locale,
                        job.source_format,
                        job.source_sha256,
                        job.object_key,
                        job.status,
                        job.attempt_count,
                        job.max_attempts,
                        job.lease_expires_at,
                        job.embedding_model_version,
                        json.dumps(payload_meta, sort_keys=True, ensure_ascii=False),
                        "[]",
                        None,
                        job.created_at,
                        job.updated_at,
                        None,
                    ),
                )
                self.store._conn.execute("COMMIT;")
            except Exception:
                self.store._conn.execute("ROLLBACK;")
                raise
        return job

    def enqueue_reindex(
        self,
        *,
        tenant_id: str,
        product_id: str,
        document_id: str,
        product_version: str,
        locale: str,
        actor_id: str,
        actor_role: str,
        trace_id: str,
        reason: str,
        embedding_model_version: str | None = None,
    ) -> IngestionJob:
        doc = self.store.get_document(
            tenant_id=tenant_id,
            product_id=product_id,
            document_id=document_id,
            product_version=product_version,
            locale=locale,
        )
        if doc is None or not doc.object_key:
            raise FileNotFoundError("Custodied document version not found for re-indexing")

        emb_ver = embedding_model_version or self.service.embedding_model_version
        now = self._now_iso()
        job_id = stable_prefixed_id(
            "job",
            [tenant_id, product_id, document_id, product_version, locale, doc.source_sha256, "reindex", emb_ver, now],
        )
        payload_meta = {
            "title": doc.title,
            "classification": doc.classification,
            "source_uri": doc.source_uri,
            "owner": actor_id,
            "actor_role": actor_role,
            "publish": doc.lifecycle_status == "published",
            "effective_from": doc.effective_from,
            "effective_until": doc.effective_until,
            "reason": reason,
        }
        job = IngestionJob(
            job_id=job_id,
            trace_id=trace_id,
            job_type="reindex",
            tenant_id=tenant_id,
            product_id=product_id,
            document_id=document_id,
            product_version=product_version,
            locale=locale,
            source_format=doc.source_format,
            source_sha256=doc.source_sha256,
            object_key=doc.object_key,
            status="queued",
            attempt_count=0,
            max_attempts=self.max_attempts,
            embedding_model_version=emb_ver,
            created_at=now,
            updated_at=now,
        )
        with self.store._lock:
            self.store._conn.execute("BEGIN IMMEDIATE;")
            try:
                self.store._conn.execute(
                    """
                    INSERT INTO knowledge_ingestion_jobs (
                        job_id, trace_id, job_type, tenant_id, product_id, document_id,
                        product_version, locale, source_format, source_sha256, object_key,
                        status, attempt_count, max_attempts, lease_expires_at,
                        embedding_model_version, payload_meta_json, security_findings_json,
                        error_summary, created_at, updated_at, completed_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        job.job_id,
                        job.trace_id,
                        job.job_type,
                        job.tenant_id,
                        job.product_id,
                        job.document_id,
                        job.product_version,
                        job.locale,
                        job.source_format,
                        job.source_sha256,
                        job.object_key,
                        job.status,
                        job.attempt_count,
                        job.max_attempts,
                        None,
                        job.embedding_model_version,
                        json.dumps(payload_meta, sort_keys=True, ensure_ascii=False),
                        "[]",
                        None,
                        job.created_at,
                        job.updated_at,
                        None,
                    ),
                )
                self.store._conn.execute("COMMIT;")
            except Exception:
                self.store._conn.execute("ROLLBACK;")
                raise
        return job

    def get_job(self, *, tenant_id: str, product_id: str, job_id: str) -> IngestionJob | None:
        with self.store._lock:
            row = self.store._conn.execute(
                """
                SELECT * FROM knowledge_ingestion_jobs
                WHERE tenant_id = ? AND product_id = ? AND job_id = ?
                """,
                (tenant_id, product_id, job_id),
            ).fetchone()
        return self._row_to_job(row) if row is not None else None

    def list_dead_letter(self, *, tenant_id: str, product_id: str) -> list[IngestionJob]:
        with self.store._lock:
            rows = self.store._conn.execute(
                """
                SELECT * FROM knowledge_ingestion_jobs
                WHERE tenant_id = ? AND product_id = ?
                  AND status IN ('failed_unreadable', 'quarantined_suspicious')
                ORDER BY updated_at DESC
                """,
                (tenant_id, product_id),
            ).fetchall()
        return [self._row_to_job(r) for r in rows]

    def cancel_job(self, *, tenant_id: str, product_id: str, job_id: str) -> IngestionJob | None:
        now = self._now_iso()
        with self.store._lock:
            self.store._conn.execute("BEGIN IMMEDIATE;")
            try:
                cur = self.store._conn.execute(
                    """
                    UPDATE knowledge_ingestion_jobs
                    SET status = 'cancelled', updated_at = ?, completed_at = ?
                    WHERE tenant_id = ? AND product_id = ? AND job_id = ? AND status = 'queued'
                    """,
                    (now, now, tenant_id, product_id, job_id),
                )
                self.store._conn.execute("COMMIT;")
            except Exception:
                self.store._conn.execute("ROLLBACK;")
                raise
        if cur.rowcount == 0:
            return None
        return self.get_job(tenant_id=tenant_id, product_id=product_id, job_id=job_id)

    def claim_next_job(self) -> tuple[IngestionJob, dict[str, Any]] | None:
        """Atomically claim next queued job OR recover a stale processing job whose lease expired."""
        now_dt = self._clock()
        now_iso = now_dt.isoformat()
        lease_until = (now_dt + timedelta(seconds=self.processing_lease_seconds)).isoformat()
        with self.store._lock:
            self.store._conn.execute("BEGIN IMMEDIATE;")
            try:
                # Recover crashed workers whose lease expired (FR-004)
                self.store._conn.execute(
                    """
                    UPDATE knowledge_ingestion_jobs
                    SET status = CASE WHEN attempt_count >= max_attempts THEN 'failed_unreadable' ELSE 'queued' END,
                        lease_expires_at = NULL,
                        error_summary = COALESCE(error_summary, 'worker_lease_expired_recovered'),
                        updated_at = ?,
                        completed_at = CASE WHEN attempt_count >= max_attempts THEN ? ELSE completed_at END
                    WHERE status = 'processing' AND lease_expires_at IS NOT NULL AND lease_expires_at <= ?
                    """,
                    (now_iso, now_iso, now_iso),
                )
                row = self.store._conn.execute(
                    """
                    SELECT * FROM knowledge_ingestion_jobs
                    WHERE status = 'queued'
                      AND (next_attempt_at IS NULL OR next_attempt_at <= ?)
                    ORDER BY created_at ASC
                    LIMIT 1
                    """,
                    (now_iso,),
                ).fetchone()
                if row is None:
                    self.store._conn.execute("COMMIT;")
                    return None
                next_attempt = int(row["attempt_count"]) + 1
                self.store._conn.execute(
                    """
                    UPDATE knowledge_ingestion_jobs
                    SET status = 'processing',
                        attempt_count = ?,
                        lease_expires_at = ?,
                        updated_at = ?
                    WHERE job_id = ?
                    """,
                    (next_attempt, lease_until, now_iso, row["job_id"]),
                )
                claimed = self.store._conn.execute(
                    "SELECT * FROM knowledge_ingestion_jobs WHERE job_id = ?",
                    (row["job_id"],),
                ).fetchone()
                self.store._conn.execute("COMMIT;")
                return self._row_to_job(claimed), json.loads(claimed["payload_meta_json"])
            except Exception:
                self.store._conn.execute("ROLLBACK;")
                raise

    def mark_job_finished(
        self,
        *,
        job_id: str,
        status: str,
        security_findings: list[str] | None = None,
        error_summary: str | None = None,
    ) -> IngestionJob:
        now = self._now_iso()
        with self.store._lock:
            self.store._conn.execute("BEGIN IMMEDIATE;")
            try:
                self.store._conn.execute(
                    """
                    UPDATE knowledge_ingestion_jobs
                    SET status = ?,
                        lease_expires_at = NULL,
                        security_findings_json = ?,
                        error_summary = ?,
                        updated_at = ?,
                        completed_at = ?
                    WHERE job_id = ?
                    """,
                    (
                        status,
                        json.dumps(security_findings or [], ensure_ascii=True),
                        error_summary,
                        now,
                        now,
                        job_id,
                    ),
                )
                row = self.store._conn.execute(
                    "SELECT * FROM knowledge_ingestion_jobs WHERE job_id = ?",
                    (job_id,),
                ).fetchone()
                self.store._conn.execute("COMMIT;")
                return self._row_to_job(row)
            except Exception:
                self.store._conn.execute("ROLLBACK;")
                raise

    def mark_job_retry_or_dead_letter(self, *, job: IngestionJob, error_summary: str) -> IngestionJob:
        now_dt = self._clock()
        now = now_dt.isoformat()
        terminal = job.attempt_count >= job.max_attempts
        next_status = "failed_unreadable" if terminal else "queued"
        backoff_seconds = self.base_backoff_seconds * (2 ** max(0, job.attempt_count - 1))
        next_attempt_at = None if terminal else (now_dt + timedelta(seconds=backoff_seconds)).isoformat()
        with self.store._lock:
            self.store._conn.execute("BEGIN IMMEDIATE;")
            try:
                self.store._conn.execute(
                    """
                    UPDATE knowledge_ingestion_jobs
                    SET status = ?,
                        lease_expires_at = NULL,
                        next_attempt_at = ?,
                        error_summary = ?,
                        updated_at = ?,
                        completed_at = ?
                    WHERE job_id = ?
                    """,
                    (next_status, next_attempt_at, error_summary, now, now if terminal else None, job.job_id),
                )
                row = self.store._conn.execute(
                    "SELECT * FROM knowledge_ingestion_jobs WHERE job_id = ?",
                    (job.job_id,),
                ).fetchone()
                self.store._conn.execute("COMMIT;")
                return self._row_to_job(row)
            except Exception:
                self.store._conn.execute("ROLLBACK;")
                raise


class IngestionWorker:
    """Bounded worker draining `AsyncIngestionJobQueue` using custodied artifacts and `KnowledgeService`."""

    def __init__(self, *, queue: AsyncIngestionJobQueue) -> None:
        self.queue = queue

    def process_next(self) -> IngestionJob | None:
        claimed = self.queue.claim_next_job()
        if claimed is None:
            return None
        job, meta = claimed
        try:
            if meta.get("empty_payload") or not job.object_key:
                raw_bytes = b""
            else:
                raw_bytes = self.queue.object_store.get_object(
                    tenant_id=job.tenant_id,
                    object_key=job.object_key,
                    expected_sha256=job.source_sha256,
                )
            res = self.queue.service.ingest_document(
                document_id=job.document_id,
                tenant_id=job.tenant_id,
                product_id=job.product_id,
                product_version=job.product_version,
                locale=job.locale,
                title=str(meta["title"]),
                classification=str(meta["classification"]),
                source_format=job.source_format,
                source_uri=str(meta["source_uri"]),
                raw_bytes=raw_bytes,
                owner=str(meta["owner"]),
                actor_role=str(meta.get("actor_role", "operator")),
                trace_id=job.trace_id,
                publish=bool(meta.get("publish", True)),
                effective_from=meta.get("effective_from"),
                effective_until=meta.get("effective_until"),
                embedding_model_version=job.embedding_model_version or DEFAULT_EMBEDDING_MODEL_VERSION,
            )
            doc_status = res["document"]["lifecycle_status"]
            if doc_status == "failed_unreadable":
                return self.queue.mark_job_finished(
                    job_id=job.job_id,
                    status="failed_unreadable",
                    error_summary=str(res.get("error") or "document_unreadable"),
                )
            if doc_status == "quarantined_suspicious":
                return self.queue.mark_job_finished(
                    job_id=job.job_id,
                    status="quarantined_suspicious",
                    security_findings=list(res.get("security_findings") or []),
                    error_summary="prompt_injection_quarantined",
                )
            return self.queue.mark_job_finished(job_id=job.job_id, status="published")
        except Exception as exc:
            return self.queue.mark_job_retry_or_dead_letter(job=job, error_summary=f"{type(exc).__name__}: {exc}")

    def drain_all(self, *, max_jobs: int = 100) -> list[IngestionJob]:
        processed: list[IngestionJob] = []
        for _ in range(max_jobs):
            item = self.process_next()
            if item is None:
                break
            processed.append(item)
        return processed
