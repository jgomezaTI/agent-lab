from __future__ import annotations

import time
from typing import Any, Mapping

from .models import (
    DEFAULT_EMBEDDING_MODEL_VERSION,
    DocumentVersion,
    KnowledgeQueryContext,
    Section,
    allowed_classifications_for_role,
    estimate_tokens,
    sha256_hex,
    stable_prefixed_id,
    utc_now_iso,
)
from .parsers import (
    MarkdownDocumentParser,
    ParserRegistry,
    StdlibPdfExtractor,
    UnreadableDocumentError,
)
from .ports import ObjectStoragePort, PdfExtractorPort, RetrieverPort
from .sanitizer import IngestionSanitizer
from .store import HybridKnowledgeRetriever, SqliteKnowledgeStore


class KnowledgeService:
    """Transport-neutral Knowledge Platform service for ingestion, lifecycle, and permission-filtered retrieval."""

    def __init__(
        self,
        *,
        store: SqliteKnowledgeStore,
        retriever: RetrieverPort | None = None,
        object_store: ObjectStoragePort | None = None,
        parser_registry: ParserRegistry | None = None,
        pdf_extractor: PdfExtractorPort | None = None,
        sanitizer: IngestionSanitizer | None = None,
        max_manual_bytes: int = 5 * 1024 * 1024,
        role_ceilings: Mapping[str, frozenset[str]] | None = None,
        embedding_model_version: str = DEFAULT_EMBEDDING_MODEL_VERSION,
        siem: Any | None = None,
    ) -> None:
        self.store = store
        self.retriever: RetrieverPort = retriever or HybridKnowledgeRetriever(store)
        self.object_store = object_store
        self.md_parser = MarkdownDocumentParser()
        self.pdf_extractor = pdf_extractor or StdlibPdfExtractor()
        self.parser_registry = parser_registry or ParserRegistry(pdf_extractor=self.pdf_extractor)
        self.sanitizer = sanitizer or IngestionSanitizer()
        self.max_manual_bytes = max_manual_bytes
        self.role_ceilings = dict(role_ceilings) if role_ceilings else None
        self._product_role_ceilings: dict[tuple[str, str], dict[str, frozenset[str]]] = {}
        self.embedding_model_version = embedding_model_version
        self.siem = siem

    def set_product_role_ceilings(
        self,
        *,
        tenant_id: str,
        product_id: str,
        role_ceilings: Mapping[str, frozenset[str] | tuple[str, ...] | list[str]],
    ) -> None:
        """Configure per-(tenant_id, product_id) classification ceilings without affecting other products (008 FR-008)."""
        normalized: dict[str, frozenset[str]] = {
            str(role): frozenset(str(c) for c in classes)
            for role, classes in role_ceilings.items()
        }
        self._product_role_ceilings[(tenant_id, product_id)] = normalized

    def _effective_role_ceilings(
        self,
        *,
        tenant_id: str,
        product_id: str,
    ) -> dict[str, frozenset[str]] | None:
        return self._product_role_ceilings.get((tenant_id, product_id), self.role_ceilings)

    def _audit(
        self,
        *,
        trace_id: str,
        tenant_id: str,
        product_id: str,
        actor_id: str,
        role: str,
        action: str,
        outcome: str,
        latency_ms: float | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> None:
        self.store.append_audit_event(
            {
                "trace_id": trace_id,
                "tenant_id": tenant_id,
                "product_id": product_id,
                "actor_id": actor_id,
                "role": role,
                "action": action,
                "outcome": outcome,
                "latency_ms": round(latency_ms, 3) if latency_ms is not None else None,
                "metadata": metadata or {},
            }
        )

    def build_query_context(
        self,
        *,
        tenant_id: str,
        product_id: str,
        product_version: str,
        locale: str,
        role: str,
        trace_id: str,
        actor_id: str = "",
    ) -> KnowledgeQueryContext:
        ceilings = self._effective_role_ceilings(tenant_id=tenant_id, product_id=product_id)
        allowed = allowed_classifications_for_role(role, ceilings)
        return KnowledgeQueryContext(
            tenant_id=tenant_id,
            product_id=product_id,
            product_version=product_version,
            locale=locale,
            role=role,
            allowed_classifications=allowed,
            trace_id=trace_id,
            actor_id=actor_id,
        )

    def ingest_document(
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
        trace_id: str = "trc_ingest",
        publish: bool = True,
        effective_from: str | None = None,
        effective_until: str | None = None,
        embedding_model_version: str | None = None,
    ) -> dict[str, Any]:
        started = time.monotonic()
        if len(raw_bytes) > self.max_manual_bytes:
            raise ValueError(f"Manual exceeds maximum allowed size ({self.max_manual_bytes} bytes)")

        source_sha = sha256_hex(raw_bytes)
        now = utc_now_iso()
        emb_ver = embedding_model_version or self.embedding_model_version

        # Custody original bytes in ObjectStoragePort when configured and non-empty (FR-001)
        custodied_object_key: str | None = None
        if self.object_store is not None and raw_bytes:
            artifact = self.object_store.put_object(
                tenant_id=tenant_id,
                product_id=product_id,
                document_id=document_id,
                product_version=product_version,
                locale=locale,
                source_format=source_format,
                raw_bytes=raw_bytes,
            )
            custodied_object_key = artifact.object_key

        # 1. Parse source format (Markdown primary + text/latex + optional pdf) — fail closed on error
        try:
            drafts = self.parser_registry.parse(
                source_format=source_format,
                raw_bytes=raw_bytes,
                default_title=title,
            )
        except UnreadableDocumentError as exc:
            failed_doc = DocumentVersion(
                document_id=document_id,
                tenant_id=tenant_id,
                product_id=product_id,
                product_version=product_version,
                locale=locale,
                title=title,
                classification=classification,
                lifecycle_status="failed_unreadable",
                source_format=source_format,
                source_uri=source_uri,
                source_sha256=source_sha,
                owner=owner,
                effective_from=effective_from,
                effective_until=effective_until,
                requires_ocr=exc.requires_ocr,
                object_key=custodied_object_key,
                created_at=now,
                updated_at=now,
            )
            self.store.upsert_document_with_sections(failed_doc, [])
            self._audit(
                trace_id=trace_id,
                tenant_id=tenant_id,
                product_id=product_id,
                actor_id=owner,
                role=actor_role,
                action="ingest",
                outcome="failed_unreadable",
                latency_ms=(time.monotonic() - started) * 1000.0,
                metadata={"document_id": document_id, "requires_ocr": exc.requires_ocr, "reason": str(exc)},
            )
            return {
                "document": failed_doc.to_dict(),
                "section_count": 0,
                "error": str(exc),
            }

        # 2. Scan sections for prompt injection & strip invisible/hidden comment payloads (FR-010)
        all_findings: list[str] = []
        cleaned_sections: list[Section] = []
        quarantine = False
        for idx, draft in enumerate(drafts, 1):
            san = self.sanitizer.inspect_and_clean(f"{draft.heading_path}\n{draft.content}")
            for finding in san.security_findings:
                if finding not in all_findings:
                    all_findings.append(finding)
            if san.should_quarantine:
                quarantine = True
            body_san = self.sanitizer.inspect_and_clean(draft.content)
            clean_body = body_san.cleaned_text or draft.content.strip()
            chunk_hash = sha256_hex(clean_body)
            sec_id = stable_prefixed_id(
                "sec",
                [tenant_id, product_id, document_id, product_version, locale, idx, draft.anchor],
            )
            cleaned_sections.append(
                Section(
                    section_id=sec_id,
                    document_id=document_id,
                    document_version=product_version,
                    heading_path=draft.heading_path,
                    anchor=draft.anchor,
                    page_number=draft.page_number,
                    content=clean_body,
                    chunk_hash=chunk_hash,
                    token_count=estimate_tokens(clean_body),
                    embedding_model_version=emb_ver,
                )
            )

        status = "quarantined_suspicious" if quarantine else ("published" if publish else "ingested")
        doc = DocumentVersion(
            document_id=document_id,
            tenant_id=tenant_id,
            product_id=product_id,
            product_version=product_version,
            locale=locale,
            title=title,
            classification=classification,
            lifecycle_status=status,
            source_format=source_format,
            source_uri=source_uri,
            source_sha256=source_sha,
            owner=owner,
            effective_from=effective_from,
            effective_until=effective_until,
            requires_ocr=False,
            security_findings=tuple(all_findings),
            object_key=custodied_object_key,
            created_at=now,
            updated_at=now,
        )
        # Do not expose quarantined sections to active index (stored only as metadata/quarantine)
        self.store.upsert_document_with_sections(doc, [] if quarantine else cleaned_sections)
        if quarantine and self.siem is not None:
            self.siem.emit_event(
                severity="high",
                category="prompt_injection_quarantined",
                plane="knowledge_mcp",
                trace_id=trace_id,
                tenant_id=tenant_id,
                product_id=product_id,
                actor_id=owner,
                summary=f"Manual {document_id}@{product_version} quarantined for prompt injection",
                metadata={"document_id": document_id, "product_version": product_version, "finding_count": len(all_findings)},
            )
        self._audit(
            trace_id=trace_id,
            tenant_id=tenant_id,
            product_id=product_id,
            actor_id=owner,
            role=actor_role,
            action="ingest",
            outcome=status,
            latency_ms=(time.monotonic() - started) * 1000.0,
            metadata={
                "document_id": document_id,
                "product_version": product_version,
                "section_count": 0 if quarantine else len(cleaned_sections),
                "security_findings": all_findings,
            },
        )
        return {
            "document": doc.to_dict(),
            "section_count": 0 if quarantine else len(cleaned_sections),
            "security_findings": all_findings,
        }

    def reindex_version(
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
    ) -> dict[str, Any]:
        """Atomically rebuild sections from immutable custodied ObjectStoragePort artifact (FR-001, FR-003)."""
        if self.object_store is None:
            raise RuntimeError("ObjectStoragePort is not configured on KnowledgeService")
        doc = self.store.get_document(
            tenant_id=tenant_id,
            product_id=product_id,
            document_id=document_id,
            product_version=product_version,
            locale=locale,
        )
        if doc is None or not doc.object_key:
            raise FileNotFoundError("Custodied document version not found")
        raw_bytes = self.object_store.get_object(
            tenant_id=tenant_id,
            object_key=doc.object_key,
            expected_sha256=doc.source_sha256,
        )
        res = self.ingest_document(
            document_id=doc.document_id,
            tenant_id=doc.tenant_id,
            product_id=doc.product_id,
            product_version=doc.product_version,
            locale=doc.locale,
            title=doc.title,
            classification=doc.classification,
            source_format=doc.source_format,
            source_uri=doc.source_uri,
            raw_bytes=raw_bytes,
            owner=doc.owner,
            actor_role=actor_role,
            trace_id=trace_id,
            publish=doc.lifecycle_status == "published",
            effective_from=doc.effective_from,
            effective_until=doc.effective_until,
            embedding_model_version=embedding_model_version or self.embedding_model_version,
        )
        self._audit(
            trace_id=trace_id,
            tenant_id=tenant_id,
            product_id=product_id,
            actor_id=actor_id,
            role=actor_role,
            action="reindex",
            outcome=res["document"]["lifecycle_status"],
            metadata={
                "document_id": document_id,
                "product_version": product_version,
                "embedding_model_version": embedding_model_version or self.embedding_model_version,
                "reason": reason,
            },
        )
        return res

    def release_quarantined_version(
        self,
        *,
        tenant_id: str,
        product_id: str,
        document_id: str,
        product_version: str,
        locale: str,
        expected_updated_at: str,
        actor_id: str,
        actor_role: str,
        trace_id: str,
        reason: str,
        remediated_bytes: bytes | None = None,
    ) -> dict[str, Any]:
        """Release a quarantined/unreadable manual after operator remediation by atomically re-indexing sanitized sections."""
        doc = self.store.get_document(
            tenant_id=tenant_id,
            product_id=product_id,
            document_id=document_id,
            product_version=product_version,
            locale=locale,
        )
        if doc is None:
            raise FileNotFoundError("Document version not found")
        if doc.updated_at != expected_updated_at:
            raise ValueError(
                f"stale_state_conflict: expected updated_at '{expected_updated_at}', current '{doc.updated_at}'"
            )
        if doc.lifecycle_status == "failed_unreadable" and not remediated_bytes:
            raise ValueError("Cannot release failed_unreadable document without clean remediated_content_base64")
        if doc.lifecycle_status not in {"quarantined_suspicious", "failed_unreadable"}:
            raise ValueError(f"Document status '{doc.lifecycle_status}' is not awaiting remediation release")

        raw_bytes = remediated_bytes
        if raw_bytes is None:
            if self.object_store is None or not doc.object_key:
                raise ValueError("Remediated content or custodied object is required to re-index quarantined document")
            raw_bytes = self.object_store.get_object(
                tenant_id=tenant_id,
                object_key=doc.object_key,
                expected_sha256=doc.source_sha256,
            )

        drafts = self.parser_registry.parse(
            source_format=doc.source_format,
            raw_bytes=raw_bytes,
            default_title=doc.title,
        )
        cleaned_sections: list[Section] = []
        for idx, draft in enumerate(drafts, 1):
            san = self.sanitizer.inspect_and_clean(draft.content)
            # Strip flagged injection lines when operator explicitly approves sanitized release
            clean_lines = [
                ln
                for ln in (san.cleaned_text or draft.content).splitlines()
                if not self.sanitizer.inspect_and_clean(ln).should_quarantine
            ]
            clean_body = "\n".join(clean_lines).strip()
            if not clean_body:
                continue
            chunk_hash = sha256_hex(clean_body)
            sec_id = stable_prefixed_id(
                "sec",
                [tenant_id, product_id, document_id, product_version, locale, idx, draft.anchor],
            )
            cleaned_sections.append(
                Section(
                    section_id=sec_id,
                    document_id=document_id,
                    document_version=product_version,
                    heading_path=draft.heading_path,
                    anchor=draft.anchor,
                    page_number=draft.page_number,
                    content=clean_body,
                    chunk_hash=chunk_hash,
                    token_count=estimate_tokens(clean_body),
                    embedding_model_version=self.embedding_model_version,
                )
            )
        if not cleaned_sections:
            raise ValueError("Remediated manual produced zero safe publishable sections")

        # Re-check optimistic concurrency token before publishing
        latest = self.store.get_document(
            tenant_id=tenant_id,
            product_id=product_id,
            document_id=document_id,
            product_version=product_version,
            locale=locale,
        )
        if latest is None or latest.updated_at != expected_updated_at:
            raise ValueError("stale_state_conflict: document modified concurrently")

        now = utc_now_iso()
        new_sha = sha256_hex(raw_bytes)
        new_obj_key = doc.object_key
        if remediated_bytes is not None and self.object_store is not None:
            art = self.object_store.put_object(
                tenant_id=tenant_id,
                product_id=product_id,
                document_id=document_id,
                product_version=product_version,
                locale=locale,
                source_format=doc.source_format,
                raw_bytes=raw_bytes,
            )
            new_obj_key = art.object_key

        published_doc = DocumentVersion(
            document_id=doc.document_id,
            tenant_id=doc.tenant_id,
            product_id=doc.product_id,
            product_version=doc.product_version,
            locale=doc.locale,
            title=doc.title,
            classification=doc.classification,
            lifecycle_status="published",
            source_format=doc.source_format,
            source_uri=doc.source_uri,
            source_sha256=new_sha,
            owner=doc.owner,
            effective_from=doc.effective_from,
            effective_until=doc.effective_until,
            requires_ocr=False,
            security_findings=(),
            object_key=new_obj_key,
            created_at=doc.created_at,
            updated_at=now,
        )
        self.store.upsert_document_with_sections(published_doc, cleaned_sections)
        self._audit(
            trace_id=trace_id,
            tenant_id=tenant_id,
            product_id=product_id,
            actor_id=actor_id,
            role=actor_role,
            action="release_after_remediation",
            outcome="published",
            metadata={
                "document_id": document_id,
                "product_version": product_version,
                "section_count": len(cleaned_sections),
                "reason": reason,
            },
        )
        return {"document": published_doc.to_dict(), "section_count": len(cleaned_sections)}

    def retire_version(
        self,
        *,
        tenant_id: str,
        product_id: str,
        document_id: str,
        product_version: str,
        actor_id: str,
        actor_role: str,
        trace_id: str,
        reason: str,
        locale: str | None = None,
    ) -> dict[str, Any]:
        started = time.monotonic()
        updated = self.store.update_lifecycle_status(
            tenant_id=tenant_id,
            product_id=product_id,
            document_id=document_id,
            product_version=product_version,
            new_status="retired",
            locale=locale,
        )
        self._audit(
            trace_id=trace_id,
            tenant_id=tenant_id,
            product_id=product_id,
            actor_id=actor_id,
            role=actor_role,
            action="retire",
            outcome="retired" if updated > 0 else "not_found",
            latency_ms=(time.monotonic() - started) * 1000.0,
            metadata={
                "document_id": document_id,
                "product_version": product_version,
                "updated_rows": updated,
                "reason": reason,
            },
        )
        return {
            "status": "retired" if updated > 0 else "not_found",
            "document_id": document_id,
            "product_version": product_version,
            "updated_rows": updated,
        }

    def search(
        self,
        *,
        query_context: KnowledgeQueryContext,
        query: str,
        top_k: int = 5,
        max_context_tokens: int = 2048,
        now_iso: str | None = None,
    ) -> dict[str, Any]:
        started = time.monotonic()
        hits = self.retriever.search_hybrid(
            query_context=query_context,
            query=query,
            top_k=top_k,
            max_context_tokens=max_context_tokens,
            now_iso=now_iso,
        )
        framed_results: list[dict[str, Any]] = []
        total_signals: list[str] = []
        for hit in hits:
            framed, signals = self.sanitizer.frame_retrieved_chunk(
                document_id=hit["document_id"],
                document_version=hit["document_version"],
                section_id=hit["section_id"],
                content=hit["content"],
            )
            for s in signals:
                if s not in total_signals:
                    total_signals.append(s)
            framed_results.append(
                {
                    **hit,
                    "content_trust": "untrusted_external_data",
                    "framed_content": framed,
                    "injection_signals_detected": signals,
                }
            )
        latency_ms = (time.monotonic() - started) * 1000.0
        self._audit(
            trace_id=query_context.trace_id,
            tenant_id=query_context.tenant_id,
            product_id=query_context.product_id,
            actor_id=query_context.actor_id,
            role=query_context.role,
            action="search_product_knowledge",
            outcome="allowed",
            latency_ms=latency_ms,
            metadata={
                "product_version": query_context.product_version,
                "locale": query_context.locale,
                "result_count": len(framed_results),
                "injection_signals_detected": total_signals,
            },
        )
        return {
            "trace_id": query_context.trace_id,
            "product_id": query_context.product_id,
            "product_version": query_context.product_version,
            "locale": query_context.locale,
            "content_trust": "untrusted_external_data",
            "results": framed_results,
            "latency_ms": round(latency_ms, 3),
        }

    def get_section(
        self,
        *,
        query_context: KnowledgeQueryContext,
        section_id: str,
        document_id: str | None = None,
        now_iso: str | None = None,
    ) -> dict[str, Any] | None:
        started = time.monotonic()
        hit = self.store.get_section_authorized(
            query_context=query_context,
            section_id=section_id,
            document_id=document_id,
            now_iso=now_iso,
        )
        latency_ms = (time.monotonic() - started) * 1000.0
        if hit is None:
            self._audit(
                trace_id=query_context.trace_id,
                tenant_id=query_context.tenant_id,
                product_id=query_context.product_id,
                actor_id=query_context.actor_id,
                role=query_context.role,
                action="get_document_section",
                outcome="denied_or_not_found",
                latency_ms=latency_ms,
                metadata={"section_id": section_id, "document_id": document_id or ""},
            )
            return None

        framed, signals = self.sanitizer.frame_retrieved_chunk(
            document_id=hit["document_id"],
            document_version=hit["document_version"],
            section_id=hit["section_id"],
            content=hit["content"],
        )
        self._audit(
            trace_id=query_context.trace_id,
            tenant_id=query_context.tenant_id,
            product_id=query_context.product_id,
            actor_id=query_context.actor_id,
            role=query_context.role,
            action="get_document_section",
            outcome="allowed",
            latency_ms=latency_ms,
            metadata={"section_id": section_id, "injection_signals_detected": signals},
        )
        return {
            **hit,
            "trace_id": query_context.trace_id,
            "content_trust": "untrusted_external_data",
            "framed_content": framed,
            "injection_signals_detected": signals,
        }

    def list_supported_products(
        self,
        *,
        tenant_id: str,
        product_id: str,
        role: str,
        actor_id: str,
        trace_id: str,
    ) -> list[dict[str, Any]]:
        ceilings = self._effective_role_ceilings(tenant_id=tenant_id, product_id=product_id)
        allowed = allowed_classifications_for_role(role, ceilings)
        products = self.store.list_supported_products(tenant_id=tenant_id, allowed_classifications=allowed)
        self._audit(
            trace_id=trace_id,
            tenant_id=tenant_id,
            product_id=product_id,
            actor_id=actor_id,
            role=role,
            action="list_supported_products",
            outcome="allowed",
            metadata={"product_count": len(products)},
        )
        return products

    def get_product_versions(
        self,
        *,
        tenant_id: str,
        product_id: str,
        role: str,
        actor_id: str,
        trace_id: str,
    ) -> list[dict[str, Any]]:
        ceilings = self._effective_role_ceilings(tenant_id=tenant_id, product_id=product_id)
        allowed = allowed_classifications_for_role(role, ceilings)
        versions = self.store.get_product_versions(
            tenant_id=tenant_id,
            product_id=product_id,
            allowed_classifications=allowed,
        )
        self._audit(
            trace_id=trace_id,
            tenant_id=tenant_id,
            product_id=product_id,
            actor_id=actor_id,
            role=role,
            action="get_product_versions",
            outcome="allowed",
            metadata={"version_count": len(versions)},
        )
        return versions
