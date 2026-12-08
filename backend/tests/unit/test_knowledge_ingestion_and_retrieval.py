from __future__ import annotations

from pathlib import Path
import tempfile
import unittest

from backend.app.knowledge.parsers import build_simple_pdf
from backend.app.knowledge.service import KnowledgeService
from backend.app.knowledge.store import SqliteKnowledgeStore


class TestKnowledgeIngestionAndRetrieval(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.db_path = Path(self._tmp.name) / "knowledge_unit.db"
        self.store = SqliteKnowledgeStore(self.db_path)
        self.service = KnowledgeService(store=self.store, max_manual_bytes=100_000)

    def tearDown(self) -> None:
        self.store.close()
        self._tmp.cleanup()

    def test_markdown_and_pdf_ingestion_incremental_update_retirement_and_unreadable_pdf_sc009(self) -> None:
        md_v1 = (
            "# Politicas Academicas\n\n"
            "## Reprobacion\n"
            "En la version antigua la nota minima de aprobacion era 50 puntos.\n\n"
            "## Apelaciones\n"
            "El plazo de apelacion es de 3 dias habiles.\n"
        ).encode("utf-8")

        md_v2 = (
            "# Politicas Academicas\n\n"
            "## Reprobacion\n"
            "La nota minima vigente de aprobacion es 70 puntos; menos de 70 implica riesgo de reprobar.\n\n"
            "## Errores del Portal\n"
            "El codigo ERR-4092 indica que la matricula esta pendiente de validacion financiera.\n"
        ).encode("utf-8")

        res_v1 = self.service.ingest_document(
            document_id="manual_academico",
            tenant_id="cust_alpha",
            product_id="portal_edu",
            product_version="1.0.0",
            locale="es",
            title="Manual Academico v1",
            classification="internal",
            source_format="markdown",
            source_uri="s3://manuals/academico_v1.md",
            raw_bytes=md_v1,
            owner="doc_owner_1",
        )
        self.assertEqual(res_v1["document"]["lifecycle_status"], "published")
        self.assertEqual(res_v1["section_count"], 2)

        res_v2 = self.service.ingest_document(
            document_id="manual_academico",
            tenant_id="cust_alpha",
            product_id="portal_edu",
            product_version="2.0.0",
            locale="es",
            title="Manual Academico v2",
            classification="internal",
            source_format="markdown",
            source_uri="s3://manuals/academico_v2.md",
            raw_bytes=md_v2,
            owner="doc_owner_1",
        )
        self.assertEqual(res_v2["document"]["lifecycle_status"], "published")

        # Real FlateDecode PDF ingestion preserving 1-based page numbers
        pdf_bytes = build_simple_pdf(
            [
                "Guia de Contrasenas\nPara restablecer su clave bloqueada use el enlace de recuperacion.",
                "Soporte de Errores\nEl error ERR-5501 significa sesion expirada; vuelva a iniciar sesion.",
            ],
            compress=True,
        )
        res_pdf = self.service.ingest_document(
            document_id="guia_acceso_pdf",
            tenant_id="cust_alpha",
            product_id="portal_edu",
            product_version="2.0.0",
            locale="es",
            title="Guia de Acceso PDF",
            classification="public",
            source_format="pdf",
            source_uri="s3://manuals/acceso_v2.pdf",
            raw_bytes=pdf_bytes,
            owner="doc_owner_1",
        )
        self.assertEqual(res_pdf["document"]["lifecycle_status"], "published")
        self.assertEqual(res_pdf["section_count"], 2)

        qctx_v2 = self.service.build_query_context(
            tenant_id="cust_alpha",
            product_id="portal_edu",
            product_version="2.0.0",
            locale="es",
            role="end_user",
            trace_id="trc_pdf_search",
        )
        pdf_search = self.service.search(query_context=qctx_v2, query="ERR-5501")
        self.assertTrue(pdf_search["results"])
        self.assertEqual(pdf_search["results"][0]["document_id"], "guia_acceso_pdf")
        self.assertEqual(pdf_search["results"][0]["page_number"], 2)
        self.assertIn("page:2", pdf_search["results"][0]["citation"]["page_or_anchor"])

        # Incremental re-indexing replaces section cleanly without duplicates
        md_v2_updated = (
            "# Politicas Academicas\n\n"
            "## Reprobacion\n"
            "Regla actualizada: nota minima vigente es 75 puntos para aprobar el curso.\n"
        ).encode("utf-8")
        self.service.ingest_document(
            document_id="manual_academico",
            tenant_id="cust_alpha",
            product_id="portal_edu",
            product_version="2.0.0",
            locale="es",
            title="Manual Academico v2",
            classification="internal",
            source_format="markdown",
            source_uri="s3://manuals/academico_v2_rev2.md",
            raw_bytes=md_v2_updated,
            owner="doc_owner_1",
        )
        updated_hits = self.service.search(query_context=qctx_v2, query="nota minima aprobar")
        self.assertTrue(updated_hits["results"])
        self.assertIn("75 puntos", updated_hits["results"][0]["content"])
        self.assertNotIn("70 puntos", updated_hits["results"][0]["content"])

        # Retire v1.0.0 -> immediately excluded from active searches
        retire = self.service.retire_version(
            tenant_id="cust_alpha",
            product_id="portal_edu",
            document_id="manual_academico",
            product_version="1.0.0",
            actor_id="doc_owner_1",
            actor_role="operator",
            trace_id="trc_retire_v1",
            reason="Superseded by v2.0.0",
        )
        self.assertEqual(retire["status"], "retired")
        qctx_v1 = self.service.build_query_context(
            tenant_id="cust_alpha",
            product_id="portal_edu",
            product_version="1.0.0",
            locale="es",
            role="operator",
            trace_id="trc_search_v1",
        )
        self.assertEqual(self.service.search(query_context=qctx_v1, query="nota minima")["results"], [])

        # Corrupt & empty/scanned PDFs -> failed_unreadable without polluting active index (SC-009)
        corrupt = self.service.ingest_document(
            document_id="corrupt_pdf",
            tenant_id="cust_alpha",
            product_id="portal_edu",
            product_version="2.0.0",
            locale="es",
            title="Corrupt PDF",
            classification="public",
            source_format="pdf",
            source_uri="s3://manuals/corrupt.pdf",
            raw_bytes=b"NOT_A_PDF_AT_ALL",
            owner="doc_owner_1",
        )
        self.assertEqual(corrupt["document"]["lifecycle_status"], "failed_unreadable")
        self.assertEqual(corrupt["section_count"], 0)

        scanned_empty = self.service.ingest_document(
            document_id="scanned_pdf",
            tenant_id="cust_alpha",
            product_id="portal_edu",
            product_version="2.0.0",
            locale="es",
            title="Scanned Image PDF",
            classification="public",
            source_format="pdf",
            source_uri="s3://manuals/scanned.pdf",
            raw_bytes=b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n",
            owner="doc_owner_1",
        )
        self.assertEqual(scanned_empty["document"]["lifecycle_status"], "failed_unreadable")
        self.assertTrue(scanned_empty["document"]["requires_ocr"])
        self.assertEqual(scanned_empty["section_count"], 0)

        # Oversized manual rejected upfront
        with self.assertRaises(ValueError):
            self.service.ingest_document(
                document_id="huge_manual",
                tenant_id="cust_alpha",
                product_id="portal_edu",
                product_version="2.0.0",
                locale="es",
                title="Huge",
                classification="public",
                source_format="markdown",
                source_uri="s3://huge.md",
                raw_bytes=b"# Title\n" + (b"x" * 120_000),
                owner="doc_owner_1",
            )

    def test_hybrid_retrieval_exact_codes_colloquial_queries_and_context_token_budget_sc006(self) -> None:
        manual = (
            "# Manual Operativo Portal Edu\n\n"
            "## Reglas de Aprobacion y Riesgo\n"
            "El umbral minimo de aprobacion es 70 puntos sobre 100. Un puntaje menor implica reprobar el curso.\n\n"
            "## Codigo ERR-4092 Matricula Pendiente\n"
            "Si aparece ERR-4092 durante la inscripcion, el pago de arancel aun no ha sido confirmado.\n\n"
            "## Plazos de Apelacion de Calificaciones\n"
            "Todo estudiante tiene un plazo de 5 dias habiles para presentar una apelacion formal de calificacion.\n\n"
            "## Restablecimiento de Clave\n"
            "Cuando la contrasena queda bloqueada, utiliza el boton Recuperar Acceso para restablecerla.\n"
        ).encode("utf-8")

        self.service.ingest_document(
            document_id="manual_operativo",
            tenant_id="cust_alpha",
            product_id="portal_edu",
            product_version="2.0.0",
            locale="es",
            title="Manual Operativo",
            classification="public",
            source_format="markdown",
            source_uri="s3://manuals/operativo_v2.md",
            raw_bytes=manual,
            owner="owner_1",
        )
        qctx = self.service.build_query_context(
            tenant_id="cust_alpha",
            product_id="portal_edu",
            product_version="2.0.0",
            locale="es",
            role="end_user",
            trace_id="trc_hybrid",
        )

        queries_and_expected = [
            ("ERR-4092", "ERR-4092"),
            ("me voy a suspender si saco baja calificacion?", "70 puntos"),
            ("cuantos dias tengo para reclamar una nota?", "5 dias habiles"),
            ("se me bloqueo el password como la recupero?", "Recuperar Acceso"),
        ]
        hits_ok = 0
        for q, expected_substr in queries_and_expected:
            resp = self.service.search(query_context=qctx, query=q, top_k=2, max_context_tokens=200)
            total_tokens = sum(r["token_count"] for r in resp["results"])
            self.assertLessEqual(total_tokens, 200)
            if any(expected_substr.lower() in r["content"].lower() for r in resp["results"]):
                hits_ok += 1

        recall = hits_ok / len(queries_and_expected)
        self.assertGreaterEqual(recall, 0.90)

    def test_pluggable_retriever_port_and_hybrid_retriever_adapter_t043(self) -> None:
        from backend.app.knowledge.models import sha256_hex
        from backend.app.knowledge.store import HybridKnowledgeRetriever

        # Default retriever is HybridKnowledgeRetriever
        self.assertIsInstance(self.service.retriever, HybridKnowledgeRetriever)

        # Custom RetrieverPort adapter can be injected into KnowledgeService cleanly
        class _CustomStubRetriever:
            def __init__(self) -> None:
                self.calls = 0

            def search_hybrid(self, *, query_context, query, top_k, max_context_tokens, now_iso=None):
                self.calls += 1
                txt = f"Custom pgvector hit for {query}"
                return [
                    {
                        "section_id": "sec_custom_01",
                        "document_id": "doc_custom",
                        "document_title": "Custom Vector Doc",
                        "document_version": query_context.product_version,
                        "classification": "public",
                        "heading_path": "Custom > Vector",
                        "anchor": "custom-vector",
                        "page_number": None,
                        "content": txt,
                        "token_count": 12,
                        "score": 0.99,
                        "lexical_score": 0.0,
                        "semantic_score": 0.99,
                        "citation": {
                            "source_type": "document",
                            "document_id": "doc_custom",
                            "document_version": query_context.product_version,
                            "section_id": "sec_custom_01",
                            "page_or_anchor": "custom-vector",
                            "retrieved_chunk_hash": sha256_hex(txt),
                        },
                    }
                ]

        stub = _CustomStubRetriever()
        custom_svc = KnowledgeService(store=self.store, retriever=stub)
        qctx = custom_svc.build_query_context(
            tenant_id="cust_alpha",
            product_id="portal_edu",
            product_version="2.0.0",
            locale="es",
            role="end_user",
            trace_id="trc_custom_ret",
        )
        res = custom_svc.search(query_context=qctx, query="vector test")
        self.assertEqual(stub.calls, 1)
        self.assertEqual(len(res["results"]), 1)
        self.assertEqual(res["results"][0]["section_id"], "sec_custom_01")
        self.assertIn("<untrusted_knowledge_chunk", res["results"][0]["framed_content"])


if __name__ == "__main__":
    unittest.main()
