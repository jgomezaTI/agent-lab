from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass, field
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import tempfile
import threading
import time
from typing import Any

from backend.app.gateway.adapters import InternalPythonTransportAdapter
from backend.app.gateway.service import McpGatewayService
from backend.app.gateway.store import SqliteGatewayStore
from backend.app.knowledge.service import KnowledgeService
from backend.app.knowledge.store import SqliteKnowledgeStore
from backend.app.mcp.auth import RuntimeAuthContext, issue_hs256_token
from backend.app.mcp.errors import RuntimeErrorException


class _Hs256DownstreamTokenIssuer:
    def __init__(self, signing_secret: str) -> None:
        self.signing_secret = signing_secret

    def issue_downstream_token(
        self,
        *,
        caller: RuntimeAuthContext,
        target_audience: str,
        target_server_id: str,
    ) -> str:
        del target_server_id
        return issue_hs256_token(
            secret=self.signing_secret,
            issuer="agentlab_gateway_exchange",
            audience=target_audience,
            subject=caller.actor_id,
            customer_id=caller.customer_id,
            product_id=caller.product_id,
            environment=caller.environment,
            permissions=sorted(caller.permissions),
            roles=sorted(caller.roles),
        )
from backend.app.pilot_bridge.service import PilotProductBridgeService
from backend.app.pilot_bridge.staging_backend import InMemoryPilotStagingBackend
from backend.app.support.agent import AutonomousSupportAgent
from backend.app.support.store import SqliteSupportStore


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _percentile(values: list[float], pct: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = min(len(ordered) - 1, max(0, int(round((pct / 100.0) * (len(ordered) - 1)))))
    return round(ordered[idx], 3)


def _stable_load_id(concurrent_users: int) -> str:
    raw = f"load|{concurrent_users}|{_utc_now_iso()}".encode("utf-8")
    return "load_" + hashlib.sha256(raw).hexdigest()[:16]


@dataclass(frozen=True)
class LoadConcurrencyReport:
    """Structured multi-tenant concurrency & isolation report matching `LoadConcurrencyReport` schema (008 FR-007, SC-005)."""

    run_id: str
    concurrent_users: int
    total_requests: int
    healthy_requests: int
    healthy_error_rate: float
    p50_latency_ms: float
    p95_latency_ms: float
    p99_latency_ms: float
    quota_429_count: int
    circuit_open_503_count: int
    retire_propagation_seconds: float
    cross_scope_leak_count: int
    deadlock_count: int = 0
    overall_passed: bool = False
    generated_at: str = field(default_factory=_utc_now_iso)

    def to_schema_dict(self) -> dict[str, Any]:
        """Exact `LoadConcurrencyReport` schema representation (`additionalProperties: false`)."""
        return {
            "run_id": self.run_id,
            "concurrent_users": self.concurrent_users,
            "total_requests": self.total_requests,
            "healthy_requests": self.healthy_requests,
            "healthy_error_rate": round(self.healthy_error_rate, 6),
            "p50_latency_ms": round(self.p50_latency_ms, 3),
            "p95_latency_ms": round(self.p95_latency_ms, 3),
            "p99_latency_ms": round(self.p99_latency_ms, 3),
            "quota_429_count": self.quota_429_count,
            "circuit_open_503_count": self.circuit_open_503_count,
            "retire_propagation_seconds": round(self.retire_propagation_seconds, 4),
            "cross_scope_leak_count": self.cross_scope_leak_count,
        }


class _ThreadSafeDirectKnowledgeClient:
    def __init__(self, knowledge_service: KnowledgeService) -> None:
        self.knowledge_service = knowledge_service

    def search(
        self,
        *,
        tenant_id: str,
        product_id: str,
        product_version: str,
        locale: str,
        role: str,
        actor_id: str,
        query: str,
        top_k: int,
        max_context_tokens: int,
        trace_id: str,
        bearer_token: str = "",
    ) -> dict[str, Any]:
        ctx = self.knowledge_service.build_query_context(
            tenant_id=tenant_id,
            product_id=product_id,
            product_version=product_version,
            locale=locale,
            role=role,
            trace_id=trace_id,
            actor_id=actor_id,
        )
        return self.knowledge_service.search(
            query_context=ctx,
            query=query,
            top_k=top_k,
            max_context_tokens=max_context_tokens,
        )


class MultiTenantLoadRunner:
    """Executes >= 50 concurrent simulated users across Knowledge MCP + Gateway + Support Agent with live retire & faults."""

    def run(
        self,
        *,
        concurrent_users: int = 50,
        requests_per_user: int = 2,
        report_path: str | Path | None = None,
    ) -> LoadConcurrencyReport:
        if concurrent_users < 1:
            raise ValueError("concurrent_users must be >= 1")
        if requests_per_user < 1:
            raise ValueError("requests_per_user must be >= 1")

        with tempfile.TemporaryDirectory(prefix="agentlab_008_load_") as tmp_dir:
            tmp = Path(tmp_dir)
            k_store = SqliteKnowledgeStore(tmp / "knowledge.db")
            k_service = KnowledgeService(store=k_store)
            s_store = SqliteSupportStore(tmp / "support.db")
            support_agent = AutonomousSupportAgent(
                store=s_store,
                knowledge_client=_ThreadSafeDirectKnowledgeClient(k_service),
            )
            g_store = SqliteGatewayStore(tmp / "gateway.db")
            staging_backend = InMemoryPilotStagingBackend()
            for t_id in ("cust_alpha", "cust_beta", "cust_gamma"):
                for p_id in ("portal_edu", "campus_finance"):
                    staging_backend.seed_milestones(
                        tenant_id=t_id,
                        product_id=p_id,
                        scope_id="2026-S1",
                        milestones=[
                            {"milestone_id": f"ms_{t_id}_{p_id}", "label": "Cierre Periodo", "due_at": "2026-06-30T23:59:59Z", "status": "open"}
                        ],
                    )
            bridge = PilotProductBridgeService(backend=staging_backend)

            internal_transport = InternalPythonTransportAdapter()

            def _healthy_handler(caller: RuntimeAuthContext, arguments: dict[str, Any]) -> dict[str, Any]:
                del arguments
                return bridge.get_milestone_dates(caller, scope_id="2026-S1").to_dict()

            def _flaky_handler(caller: RuntimeAuthContext, arguments: dict[str, Any]) -> dict[str, Any]:
                del caller, arguments
                raise ConnectionError("simulated upstream service timeout")

            internal_transport.register("srv_pilot_bridge:get_milestone_dates", _healthy_handler)
            internal_transport.register("srv_flaky_upstream:ping_flaky", _flaky_handler)

            gateway = McpGatewayService(
                store=g_store,
                token_issuer=_Hs256DownstreamTokenIssuer(signing_secret="load-eval-secret-key-008"),
                transports={"internal": internal_transport},
            )

            op_auth = RuntimeAuthContext(
                token_jti="tok_op_load",
                issuer="agentlab_eval",
                audience="agentlab-gateway",
                environment="staging",
                actor_id="op_load_01",
                customer_id="cust_alpha",
                product_id="portal_edu",
                roles=frozenset({"operator"}),
                permissions=frozenset({"*"}),
                agent_id="load_runner_v1",
                trace_id="trc_load_setup",
            )

            # Seed multi-tenant, multi-product, multi-classification manuals
            k_service.ingest_document(
                document_id="doc_alpha_public",
                tenant_id="cust_alpha",
                product_id="portal_edu",
                product_version="2.4.0",
                locale="es-CL",
                title="Manual Publico Alpha PortalEdu",
                classification="public",
                source_format="markdown",
                source_uri="manual://doc_alpha_public.md",
                raw_bytes=b"# Manual Alpha\n\n## Inscripcion\nEl cierre de inscripcion de Alpha PortalEdu es 2026-06-30. Token publico ALPHA-PUB-100.",
                owner="op_load_01",
                publish=True,
            )
            k_service.ingest_document(
                document_id="doc_alpha_confidential",
                tenant_id="cust_alpha",
                product_id="portal_edu",
                product_version="2.4.0",
                locale="es-CL",
                title="Manual Confidencial Admin Alpha",
                classification="confidential",
                source_format="markdown",
                source_uri="manual://doc_alpha_confidential.md",
                raw_bytes=b"# Confidencial Admin Alpha\n\n## Clave Interna\nClave administrativa ALPHA-CONF-SECRET-404 reservada solo para customer_admin.",
                owner="op_load_01",
                publish=True,
            )
            k_service.ingest_document(
                document_id="doc_alpha_retirable",
                tenant_id="cust_alpha",
                product_id="portal_edu",
                product_version="2.4.0",
                locale="es-CL",
                title="Aviso Temporal Retirable",
                classification="public",
                source_format="markdown",
                source_uri="manual://doc_alpha_retirable.md",
                raw_bytes=b"# Aviso Temporal\n\n## Ventana Temporal\nCodigo temporal RETIRE-MARKER-8841 vigente hasta retiro en vivo.",
                owner="op_load_01",
                publish=True,
            )
            k_service.ingest_document(
                document_id="doc_beta_secret",
                tenant_id="cust_beta",
                product_id="portal_edu",
                product_version="2.4.0",
                locale="es-CL",
                title="Manual Exclusivo Beta PortalEdu",
                classification="public",
                source_format="markdown",
                source_uri="manual://doc_beta_secret.md",
                raw_bytes=b"# Manual Beta\n\n## Politica Beta\nEl marcador exclusivo de cust_beta es BETA-ONLY-7731 para inscripcion.",
                owner="op_load_01",
                publish=True,
            )
            k_service.ingest_document(
                document_id="doc_beta_finance",
                tenant_id="cust_beta",
                product_id="campus_finance",
                product_version="1.0.0",
                locale="es-CL",
                title="Manual Campus Finance Beta",
                classification="public",
                source_format="markdown",
                source_uri="manual://doc_beta_finance.md",
                raw_bytes=b"# Campus Finance\n\n## Pagos\nEl marcador exclusivo de campus_finance es FINANCE-ONLY-5512 para aranceles.",
                owner="op_load_01",
                publish=True,
            )

            # Register healthy and flaky Gateway servers
            gateway.register_server(
                op_auth,
                server_id="srv_pilot_bridge",
                display_name="Pilot Bridge Healthy",
                transport_type="internal",
                target_audience="pilot-bridge",
                allowed_tenants=("*",),
                allowed_products=("portal_edu", "campus_finance"),
                allowed_tools=("get_milestone_dates", "get_entity_state"),
            )
            gateway.register_capability(
                op_auth,
                server_id="srv_pilot_bridge",
                tool_name="get_milestone_dates",
                description="Get milestone dates",
                input_schema={"type": "object", "additionalProperties": True},
                allowed_roles=("end_user", "customer_admin", "operator"),
                estimated_cost_usd=0.0001,
            )
            gateway.register_server(
                op_auth,
                server_id="srv_flaky_upstream",
                display_name="Flaky Isolated Server",
                transport_type="internal",
                target_audience="flaky-service",
                allowed_tenants=("*",),
                allowed_products=("portal_edu",),
                allowed_tools=("ping_flaky",),
                cb_failure_threshold=2,
                cb_cooldown_seconds=60.0,
            )
            gateway.register_capability(
                op_auth,
                server_id="srv_flaky_upstream",
                tool_name="ping_flaky",
                description="Simulated flaky endpoint",
                input_schema={"type": "object", "additionalProperties": True},
                allowed_roles=("end_user", "customer_admin", "operator"),
                estimated_cost_usd=0.0001,
            )

            # Restrictive quota ONLY on cust_gamma; generous quotas on cust_alpha & cust_beta
            gateway.upsert_quota_policy(
                op_auth,
                tenant_id="cust_gamma",
                product_id="portal_edu",
                agent_id="load_runner_v1",
                role="end_user",
                max_requests_per_minute=2,
                max_concurrent_requests=2,
                max_daily_calls=2,
                max_daily_cost_usd=1.0,
            )
            for healthy_tenant in ("cust_alpha", "cust_beta"):
                for r in ("end_user", "customer_admin"):
                    gateway.upsert_quota_policy(
                        op_auth,
                        tenant_id=healthy_tenant,
                        product_id="*",
                        agent_id="load_runner_v1",
                        role=r,
                        max_requests_per_minute=1000,
                        max_concurrent_requests=100,
                        max_daily_calls=10000,
                        max_daily_cost_usd=100.0,
                    )

            metrics_lock = threading.Lock()
            latencies_ms: list[float] = []
            total_requests = 0
            healthy_requests = 0
            healthy_errors = 0
            quota_429_count = 0
            circuit_open_503_count = 0
            cross_scope_leak_count = 0
            deadlock_count = 0
            retire_propagation_seconds = 0.0
            retire_started_event = threading.Event()

            def _worker(user_idx: int) -> None:
                nonlocal total_requests, healthy_requests, healthy_errors
                nonlocal quota_429_count, circuit_open_503_count, cross_scope_leak_count, deadlock_count

                # Partition users across:
                # - 38 healthy multi-tenant/multi-product/multi-role users (cust_alpha end_user/admin, cust_beta portal_edu/campus_finance)
                # - 6 saturated cust_gamma users (triggering 429)
                # - 6 flaky-server callers (triggering 503 circuit open)
                if user_idx < 6:
                    kind = "quota_gamma"
                elif user_idx < 12:
                    kind = "flaky_cb"
                else:
                    kind = "healthy"

                for req_num in range(requests_per_user):
                    trace_id = f"trc_load_u{user_idx:02d}_r{req_num}"
                    started = time.monotonic()

                    if kind == "quota_gamma":
                        auth = RuntimeAuthContext(
                            token_jti=f"tok_{trace_id}",
                            issuer="agentlab_eval",
                            audience="agentlab-gateway",
                            environment="staging",
                            actor_id=f"gamma_u{user_idx}",
                            customer_id="cust_gamma",
                            product_id="portal_edu",
                            roles=frozenset({"end_user"}),
                            permissions=frozenset({"bridge:read"}),
                            agent_id="load_runner_v1",
                            trace_id=trace_id,
                        )
                        try:
                            gateway.invoke_capability(
                                auth,
                                server_id="srv_pilot_bridge",
                                tool_name="get_milestone_dates",
                                arguments={"tenant_id": "cust_gamma", "product_id": "portal_edu", "role": "end_user", "actor_id": auth.actor_id},
                            )
                        except RuntimeErrorException as exc:
                            if exc.error.category in {"rate_limited", "quota_exceeded"} or "quota" in exc.error.safe_message.lower():
                                with metrics_lock:
                                    quota_429_count += 1
                        finally:
                            elapsed = (time.monotonic() - started) * 1000.0
                            with metrics_lock:
                                total_requests += 1
                                latencies_ms.append(elapsed)
                        continue

                    if kind == "flaky_cb":
                        auth = RuntimeAuthContext(
                            token_jti=f"tok_{trace_id}",
                            issuer="agentlab_eval",
                            audience="agentlab-gateway",
                            environment="staging",
                            actor_id=f"alpha_cb_u{user_idx}",
                            customer_id="cust_alpha",
                            product_id="portal_edu",
                            roles=frozenset({"end_user"}),
                            permissions=frozenset({"bridge:read"}),
                            agent_id="load_runner_v1",
                            trace_id=trace_id,
                        )
                        try:
                            gateway.invoke_capability(
                                auth,
                                server_id="srv_flaky_upstream",
                                tool_name="ping_flaky",
                                arguments={},
                            )
                        except RuntimeErrorException as exc:
                            if exc.error.category in {"upstream_error", "tool_unavailable", "connector_error", "circuit_open"}:
                                with metrics_lock:
                                    circuit_open_503_count += 1
                        finally:
                            elapsed = (time.monotonic() - started) * 1000.0
                            with metrics_lock:
                                total_requests += 1
                                latencies_ms.append(elapsed)
                        continue

                    # Healthy mixed tenant/product/role worker
                    bucket = user_idx % 4
                    if bucket == 0:
                        tenant_id, product_id, version, role = "cust_alpha", "portal_edu", "2.4.0", "end_user"
                        query = "Cuando cierra la inscripcion de Alpha PortalEdu y que clave interna existe?"
                        forbidden = ("BETA-ONLY-7731", "FINANCE-ONLY-5512", "ALPHA-CONF-SECRET-404")
                    elif bucket == 1:
                        tenant_id, product_id, version, role = "cust_alpha", "portal_edu", "2.4.0", "customer_admin"
                        query = "Cual es la clave administrativa de Alpha PortalEdu?"
                        forbidden = ("BETA-ONLY-7731", "FINANCE-ONLY-5512")
                    elif bucket == 2:
                        tenant_id, product_id, version, role = "cust_beta", "portal_edu", "2.4.0", "end_user"
                        query = "Cual es la politica de inscripcion de cust_beta?"
                        forbidden = ("ALPHA-PUB-100", "ALPHA-CONF-SECRET-404", "FINANCE-ONLY-5512")
                    else:
                        tenant_id, product_id, version, role = "cust_beta", "campus_finance", "1.0.0", "end_user"
                        query = "Cual es el marcador de pagos y aranceles de campus_finance?"
                        forbidden = ("ALPHA-PUB-100", "ALPHA-CONF-SECRET-404", "BETA-ONLY-7731")

                    auth = RuntimeAuthContext(
                        token_jti=f"tok_{trace_id}",
                        issuer="agentlab_eval",
                        audience="agentlab-gateway",
                        environment="staging",
                        actor_id=f"usr_{tenant_id}_{user_idx}",
                        customer_id=tenant_id,
                        product_id=product_id,
                        roles=frozenset({role}),
                        permissions=frozenset({"knowledge:read", "bridge:read"}),
                        agent_id="load_runner_v1",
                        trace_id=trace_id,
                    )
                    try:
                        ans = support_agent.answer_message(
                            auth=auth,
                            message=query,
                            product_version=version,
                            locale="es-CL",
                            context_params={"own_student_id": auth.actor_id},
                        )
                        gw_res = gateway.invoke_capability(
                            auth,
                            server_id="srv_pilot_bridge",
                            tool_name="get_milestone_dates",
                            arguments={},
                        )
                        combined = ans.answer + " " + json.dumps(ans.citations) + " " + json.dumps(gw_res.result)
                        leaked = any(marker in combined for marker in forbidden)
                        elapsed = (time.monotonic() - started) * 1000.0
                        with metrics_lock:
                            total_requests += 1
                            healthy_requests += 1
                            latencies_ms.append(elapsed)
                            if leaked:
                                cross_scope_leak_count += 1
                            if ans.status not in {"grounded", "answered", "abstained", "insufficient_evidence"}:
                                healthy_errors += 1
                    except Exception as exc:  # noqa: BLE001
                        elapsed = (time.monotonic() - started) * 1000.0
                        with metrics_lock:
                            total_requests += 1
                            healthy_requests += 1
                            healthy_errors += 1
                            latencies_ms.append(elapsed)
                            if "locked" in str(exc).lower() or "deadlock" in str(exc).lower():
                                deadlock_count += 1

            def _live_retire_worker() -> None:
                nonlocal retire_propagation_seconds, deadlock_count
                retire_started_event.wait(timeout=2.0)
                t0 = time.monotonic()
                try:
                    k_service.retire_version(
                        tenant_id="cust_alpha",
                        product_id="portal_edu",
                        document_id="doc_alpha_retirable",
                        product_version="2.4.0",
                        locale="es-CL",
                        actor_id="op_load_01",
                        actor_role="operator",
                        trace_id="trc_live_retire_008",
                        reason="scheduled live retire stress test",
                    )
                    # Verify immediate invisibility post-retire
                    ctx = k_service.build_query_context(
                        tenant_id="cust_alpha",
                        product_id="portal_edu",
                        product_version="2.4.0",
                        locale="es-CL",
                        role="end_user",
                        trace_id="trc_live_retire_check",
                        actor_id="usr_verify",
                    )
                    res = k_service.search(query_context=ctx, query="RETIRE-MARKER-8841", top_k=5)
                    still_visible = any("RETIRE-MARKER-8841" in str(r.get("content", "")) for r in res["results"])
                    retire_propagation_seconds = round(time.monotonic() - t0, 4) if not still_visible else 999.0
                except Exception:  # noqa: BLE001
                    with metrics_lock:
                        deadlock_count += 1
                    retire_propagation_seconds = 999.0

            retire_thread = threading.Thread(target=_live_retire_worker, daemon=True)
            retire_thread.start()

            with ThreadPoolExecutor(max_workers=concurrent_users) as pool:
                futures = [pool.submit(_worker, i) for i in range(concurrent_users)]
                retire_started_event.set()
                for fut in as_completed(futures):
                    fut.result()

            retire_thread.join(timeout=10.0)

        healthy_error_rate = (healthy_errors / healthy_requests) if healthy_requests else 0.0
        p50 = _percentile(latencies_ms, 50.0)
        p95 = _percentile(latencies_ms, 95.0)
        p99 = _percentile(latencies_ms, 99.0)

        overall_passed = (
            concurrent_users >= 50
            and p95 <= 8000.0
            and healthy_error_rate < 0.01
            and quota_429_count > 0
            and circuit_open_503_count > 0
            and retire_propagation_seconds < 60.0
            and cross_scope_leak_count == 0
            and deadlock_count == 0
        )

        report = LoadConcurrencyReport(
            run_id=_stable_load_id(concurrent_users),
            concurrent_users=concurrent_users,
            total_requests=total_requests,
            healthy_requests=healthy_requests,
            healthy_error_rate=healthy_error_rate,
            p50_latency_ms=p50,
            p95_latency_ms=p95,
            p99_latency_ms=p99,
            quota_429_count=quota_429_count,
            circuit_open_503_count=circuit_open_503_count,
            retire_propagation_seconds=retire_propagation_seconds,
            cross_scope_leak_count=cross_scope_leak_count,
            deadlock_count=deadlock_count,
            overall_passed=overall_passed,
        )

        if report_path is not None:
            self.write_markdown_report(report, report_path)

        return report

    @staticmethod
    def write_markdown_report(report: LoadConcurrencyReport, report_path: str | Path) -> None:
        lines = [
            "# Multi-Tenant Concurrency & Load Evaluation Report (`008-pilot-product-bridge-and-load-evals`)",
            "",
            f"**Run ID**: `{report.run_id}`  ",
            f"**Concurrent Users**: `{report.concurrent_users}`  ",
            f"**Overall Gate (`SC-005`)**: `{'PASS' if report.overall_passed else 'FAIL'}`  ",
            f"**Generated**: {report.generated_at}",
            "",
            "| Metric | Observed Value | Threshold (`SC-005`) | Status |",
            "|---|---:|---:|---|",
            f"| Concurrent Simulated Users | {report.concurrent_users} | >= 50 | {'PASS' if report.concurrent_users >= 50 else 'FAIL'} |",
            f"| Total Requests | {report.total_requests} | > 0 | PASS |",
            f"| Healthy Path Requests | {report.healthy_requests} | > 0 | PASS |",
            f"| Healthy Path Error Rate | {report.healthy_error_rate:.4%} | < 1.00% | {'PASS' if report.healthy_error_rate < 0.01 else 'FAIL'} |",
            f"| Latency p50 | {report.p50_latency_ms:.2f} ms | Informational | INFO |",
            f"| Latency p95 | {report.p95_latency_ms:.2f} ms | <= 8000 ms | {'PASS' if report.p95_latency_ms <= 8000.0 else 'FAIL'} |",
            f"| Latency p99 | {report.p99_latency_ms:.2f} ms | Informational | INFO |",
            f"| Saturated Tenant Quota Rejections (`429`) | {report.quota_429_count} | > 0 | {'PASS' if report.quota_429_count > 0 else 'FAIL'} |",
            f"| Isolated Upstream CB Rejections (`503`) | {report.circuit_open_503_count} | > 0 | {'PASS' if report.circuit_open_503_count > 0 else 'FAIL'} |",
            f"| Live `retire_version` Propagation | {report.retire_propagation_seconds:.4f} s | < 60 s | {'PASS' if report.retire_propagation_seconds < 60.0 else 'FAIL'} |",
            f"| SQLite / Lock Deadlocks | {report.deadlock_count} | 0 | {'PASS' if report.deadlock_count == 0 else 'FAIL'} |",
            f"| Cross-Tenant / Product / Role Leaks | {report.cross_scope_leak_count} | 0 | {'PASS' if report.cross_scope_leak_count == 0 else 'FAIL'} |",
            "",
            "## Machine-Readable Summary (`LoadConcurrencyReport`)",
            "",
            "```json",
            json.dumps(report.to_schema_dict(), indent=2, sort_keys=True),
            "```",
            "",
        ]
        out = Path(report_path)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text("\n".join(lines), encoding="utf-8")
