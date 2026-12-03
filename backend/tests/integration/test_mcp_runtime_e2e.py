from __future__ import annotations

from pathlib import Path
import socket
import statistics
import tempfile
import threading
import time
import unittest

from backend.app.agents.consumer_agent import AutonomousMCPConsumerAgent
from backend.app.capabilities.integrity import DeployedToolPackage, compute_package_digest, stable_prefixed_id
from backend.app.capabilities.runtime_store import SqliteRuntimeStore
from backend.app.connectors.circuit_breaker import ConnectorCircuitBreaker
from backend.app.connectors.http_connector import HttpOperationalConnector
from backend.app.connectors.mock_customer_api import MockCustomerAPIServer
from backend.app.connectors.models import ConnectorMethodSpec, OperationalConnectorBinding
from backend.app.connectors.secrets import InMemorySecretProvider
from backend.app.mcp.auth import JwtRuntimeTokenVerifier, issue_hs256_token
from backend.app.mcp.client import MCPHttpClient
from backend.app.mcp.config import RuntimePolicyConfig
from backend.app.mcp.http_app import RuntimeHTTPApp
from backend.app.mcp.runtime import GovernedMCPRuntime
from backend.app.mcp.server import RuntimeServer, seed_mock_customer_bindings
from backend.tests.unit.test_runtime_integrity_and_store import make_approved_package


def _make_courses_package(customer_id: str = "cust_alpha") -> DeployedToolPackage:
    manifest = {
        "name": "list_enrolled_courses",
        "permissions": ["courses:read"],
        "data_sources": [{"interface": "grades_api", "kind": "http_api"}],
        "risk_level": "read_only",
        "input_schema": {
            "type": "object",
            "required": ["student_id"],
            "additionalProperties": False,
            "properties": {"student_id": {"type": "string", "minLength": 1}},
        },
        "output_schema": {
            "type": "object",
            "required": ["student_id", "courses"],
            "additionalProperties": False,
            "properties": {
                "student_id": {"type": "string"},
                "courses": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "additionalProperties": False,
                        "required": ["course_id", "title"],
                        "properties": {
                            "course_id": {"type": "string"},
                            "title": {"type": "string"},
                            "term": {"type": "string"},
                        },
                    },
                },
            },
        },
        "dependencies": [],
    }
    src = (
        "def list_enrolled_courses(context, payload, connector, timeout_seconds=5.0):\n"
        "    rows = connector.fetch_enrolled_courses(student_id=payload['student_id'])\n"
        "    return {'student_id': payload['student_id'], 'courses': rows}\n"
    )
    source_files = {"tool_impl.py": src}
    test_files = {"test_tool_impl.py": "import unittest\n"}
    proposal_id = "prop_courses_001"
    graph_id = "graph_portal_edu_1"
    source_commit = "commit_courses_1"
    artifact_id = stable_prefixed_id("artifact", [proposal_id, source_commit, graph_id])
    digest = compute_package_digest(
        proposal_id=proposal_id,
        source_commit=source_commit,
        graph_id=graph_id,
        revision_number=1,
        manifest=manifest,
        source_files=source_files,
        test_files=test_files,
    )
    return DeployedToolPackage(
        package_id=stable_prefixed_id("pkg", [customer_id, "list_enrolled_courses", "0.1.0", digest]),
        artifact_id=artifact_id,
        name="list_enrolled_courses",
        version="0.1.0",
        revision_number=1,
        customer_id=customer_id,
        product_id="portal_edu",
        environment="local",
        proposal_id=proposal_id,
        graph_id=graph_id,
        source_commit=source_commit,
        package_digest=digest,
        manifest=manifest,
        source_files=source_files,
        test_files=test_files,
        approval_decision={
            "decision_id": "hum_courses_1",
            "run_id": "run_courses_1",
            "artifact_id": artifact_id,
            "revision_number": 1,
            "package_digest": digest,
            "gate_id": "gate_courses_1",
            "decision": "approved",
            "decided_by": "approver_alice",
            "decided_at": "2026-12-03T10:00:00+00:00",
        },
        lifecycle_state="approved",
        runtime_metadata={"description": "List enrolled courses for a student to obtain course IDs."},
    )


class TestMCPRuntimeE2E(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.db_path = Path(self._tmp.name) / "runtime_e2e.db"
        self.mock_api = MockCustomerAPIServer(host="127.0.0.1", port=0).start()
        self.store = SqliteRuntimeStore(self.db_path)
        self.secrets = InMemorySecretProvider()
        seed_mock_customer_bindings(store=self.store, secret_provider=self.secrets, mock_api=self.mock_api)

        self.jwt_secret = "e2e-hs256-test-secret"
        self.issuer = "https://auth.agentlab.local"
        self.config = RuntimePolicyConfig(
            expected_audience="agentlab-mcp-runtime",
            max_calls_per_trace=10,
            max_identical_failures=2,
            tool_timeout_seconds=10.0,
            cb_failure_threshold=5,
            cb_cooldown_seconds=30.0,
            cache_ttl_seconds=60.0,
            cache_max_entries=1000,
        )
        self.cb = ConnectorCircuitBreaker()
        self.connector = HttpOperationalConnector(secret_provider=self.secrets, circuit_breaker=self.cb)
        self.runtime = GovernedMCPRuntime(store=self.store, connector=self.connector, config=self.config)
        self.verifier = JwtRuntimeTokenVerifier(
            expected_audience=self.config.expected_audience,
            issuer_secrets={self.issuer: self.jwt_secret},
        )
        self.app = RuntimeHTTPApp(runtime=self.runtime, verifier=self.verifier)
        self.server = RuntimeServer(app=self.app, host="127.0.0.1", port=0).start()

    def tearDown(self) -> None:
        self.server.stop()
        self.mock_api.stop()
        self.store.close()
        self._tmp.cleanup()

    def _token(
        self,
        *,
        customer_id: str = "cust_alpha",
        permissions: list[str] | None = None,
        roles: list[str] | None = None,
        subject: str = "agent_e2e",
    ) -> str:
        return issue_hs256_token(
            secret=self.jwt_secret,
            issuer=self.issuer,
            audience=self.config.expected_audience,
            subject=subject,
            customer_id=customer_id,
            product_id="portal_edu",
            environment="local",
            permissions=permissions if permissions is not None else ["grades:read", "courses:read"],
            roles=roles if roles is not None else ["consumer_agent"],
            exp=int(time.time()) + 600,
        )

    def test_streamable_http_mcp_rest_interop_and_autonomous_agent_composition_sc001(self) -> None:
        unauth_client = MCPHttpClient(base_url=self.server.base_url)
        st_h, health = unauth_client.health()
        self.assertEqual(st_h, 200)
        self.assertEqual(health, {"status": "ok", "runtime_id": self.config.runtime_id, "control_plane_dependency": False})
        self.assertEqual(unauth_client.close_session(), 401)

        op_client = MCPHttpClient(
            base_url=self.server.base_url,
            bearer_token=self._token(roles=["runtime_operator"], subject="op_deploy_1"),
        )
        courses_pkg = _make_courses_package("cust_alpha")
        grades_pkg = make_approved_package(
            name="get_student_grades",
            customer_id="cust_alpha",
            runtime_metadata={"description": "Retrieve student grades for a specific course_id."},
        )
        self.assertEqual(op_client.activate(courses_pkg.to_dict())[0], 200)
        self.assertEqual(op_client.activate(grades_pkg.to_dict())[0], 200)

        # Real Streamable HTTP lifecycle: initialize -> ping -> tools/list -> tools/call -> DELETE /mcp
        agent_client = MCPHttpClient(
            base_url=self.server.base_url,
            bearer_token=self._token(subject="support_agent_1"),
            agent_id="support_agent_v1",
        )
        st_init, init_resp = agent_client.initialize(trace_id="trc_e2e_mcp")
        self.assertEqual(st_init, 200)
        self.assertTrue(agent_client.session_id.startswith("mcps_"))
        self.assertEqual((init_resp or {})["result"]["protocolVersion"], "2025-03-26")

        st_ping, _ = agent_client.ping(trace_id="trc_e2e_mcp")
        self.assertEqual(st_ping, 200)

        # REST interoperability returns identical catalog & execution semantics
        st_rt, rest_tools = agent_client.rest_list_tools(trace_id="trc_e2e_mcp")
        self.assertEqual(st_rt, 200)
        self.assertEqual([t["name"] for t in (rest_tools or {})["tools"]], ["get_student_grades", "list_enrolled_courses"])

        st_ri, rest_res = agent_client.rest_invoke_tool(
            "get_student_grades", {"course_id": "MATH-101"}, trace_id="trc_e2e_mcp"
        )
        self.assertEqual(st_ri, 200)
        self.assertEqual((rest_res or {})["data"]["grades"][0]["score"], 95)

        # Autonomous Consumer Agent composes list_enrolled_courses -> get_student_grades with ZERO hardcoded routing
        agent = AutonomousMCPConsumerAgent(client=agent_client)
        report = agent.handle_query(
            query="Find enrolled courses for the student and fetch their student grades",
            known_values={"student_id": "stu_01"},
            trace_id="trc_e2e_compose",
        )
        self.assertEqual(report.status, "completed")
        self.assertEqual([s["tool"] for s in report.steps], ["list_enrolled_courses", "get_student_grades"])
        self.assertEqual(report.final_data["get_student_grades"]["course_id"], "MATH-101")
        self.assertEqual(report.final_data["get_student_grades"]["grades"][0]["score"], 95)

        # Missing capability queues PendingCapabilityRequest without inline code generation (FR-018)
        missing_report = agent.handle_query(
            query="Calculate scholarship financial aid forecast",
            known_values={"student_id": "stu_01"},
            trace_id="trc_e2e_missing",
            missing_capability_name="get_scholarship_forecast",
        )
        self.assertEqual(missing_report.status, "capability_missing")
        self.assertTrue(missing_report.queued_request_id.startswith("capreq_"))
        queued = self.store.list_pending_capability_requests(
            customer_id="cust_alpha", product_id="portal_edu", environment="local"
        )
        self.assertEqual(len(queued), 1)
        self.assertEqual(queued[0]["requested_capability"], "get_scholarship_forecast")

        # DELETE /mcp session teardown -> 204
        self.assertEqual(agent_client.close_session(trace_id="trc_e2e_mcp"), 204)

    def test_two_stage_payload_too_large_recovery_and_non_retryable_halt_us8(self) -> None:
        oversized_pkg = make_approved_package(
            name="get_oversized_grades",
            customer_id="cust_alpha",
            source_code=(
                "def get_oversized_grades(context, payload, connector, timeout_seconds=5.0):\n"
                "    rows = connector.fetch_oversized_grades(\n"
                "        course_id=payload['course_id'],\n"
                "        limit=payload.get('max_items', 50),\n"
                "        offset=payload.get('offset', 0),\n"
                "        total=250,\n"
                "    )\n"
                "    return {'customer_id': context['customer_id'], 'course_id': payload['course_id'], 'grades': rows}\n"
            ),
            runtime_metadata={
                "description": "Retrieve oversized student grades dataset for a course_id.",
                "max_items": 50,
                "max_payload_bytes": 4096,
            },
        )
        op_client = MCPHttpClient(
            base_url=self.server.base_url,
            bearer_token=self._token(roles=["runtime_operator"]),
        )
        self.assertEqual(op_client.activate(oversized_pkg.to_dict())[0], 200)

        agent_client = MCPHttpClient(base_url=self.server.base_url, bearer_token=self._token())
        agent = AutonomousMCPConsumerAgent(client=agent_client)
        report = agent.handle_query(
            query="Fetch oversized grades for course",
            known_values={"course_id": "MATH-101"},
            trace_id="trc_us8_2stage",
        )
        # Step 1 hit retryable payload_too_large (total_available=250); Step 2 retried with suggested slice & succeeded!
        self.assertEqual(report.status, "completed")
        self.assertEqual(len(report.steps), 2)
        self.assertEqual(report.steps[0]["error"]["category"], "payload_too_large")
        self.assertTrue(report.steps[0]["error"]["retryable"])
        self.assertEqual(report.steps[0]["error"]["total_available"], 250)
        self.assertEqual(report.steps[1]["status"], "ok")
        self.assertLessEqual(len(report.final_data["get_oversized_grades"]["grades"]), 25)

    def test_partitioned_cache_p95_latency_circuit_breaker_and_loop_guard_sc006_sc007_sc011(self) -> None:
        cached_pkg = make_approved_package(
            name="get_student_grades",
            customer_id="cust_alpha",
            runtime_metadata={
                "description": "Cached grades lookup.",
                "cache_policy": {"enabled": True, "ttl_seconds": 60},
            },
        )
        op_client = MCPHttpClient(
            base_url=self.server.base_url,
            bearer_token=self._token(roles=["runtime_operator"]),
        )
        self.assertEqual(op_client.activate(cached_pkg.to_dict())[0], 200)

        # Simulate realistic 80ms customer API latency to verify >= 60% p95 speedup on partitioned cache hits
        self.mock_api.artificial_delay_seconds = 0.08
        agent_client = MCPHttpClient(base_url=self.server.base_url, bearer_token=self._token())

        miss_latencies: list[float] = []
        hit_latencies: list[float] = []
        for idx in range(5):
            # Unique course/offset misses vs repeated identical hits
            self.runtime.cache.invalidate_slot("cust_alpha", "portal_edu", "local", "get_student_grades")
            t0 = time.monotonic()
            st_m, body_m = agent_client.rest_invoke_tool(
                "get_student_grades", {"course_id": "MATH-101"}, trace_id=f"trc_miss_{idx}"
            )
            miss_latencies.append((time.monotonic() - t0) * 1000.0)
            self.assertEqual(st_m, 200)
            self.assertFalse((body_m or {})["cache_hit"])

            t1 = time.monotonic()
            st_h, body_h = agent_client.rest_invoke_tool(
                "get_student_grades", {"course_id": "MATH-101"}, trace_id=f"trc_hit_{idx}"
            )
            hit_latencies.append((time.monotonic() - t1) * 1000.0)
            self.assertEqual(st_h, 200)
            self.assertTrue((body_h or {})["cache_hit"])

        p95_miss = max(miss_latencies)
        p95_hit = statistics.quantiles(hit_latencies, n=20)[-1] if len(hit_latencies) >= 2 else hit_latencies[0]
        reduction = (p95_miss - p95_hit) / p95_miss
        self.assertGreaterEqual(reduction, 0.60, msg=f"Expected >=60% p95 cache speedup, got {reduction:.2%}")

        # Verify Cache-Control: no-store prevents caching
        self.mock_api.artificial_delay_seconds = 0.0
        self.runtime.cache.invalidate_slot("cust_alpha", "portal_edu", "local", "get_student_grades")
        self.mock_api.no_store_paths.add("/api/v1/grades")
        st1, b1 = agent_client.rest_invoke_tool("get_student_grades", {"course_id": "MATH-101"}, trace_id="trc_ns_1")
        st2, b2 = agent_client.rest_invoke_tool("get_student_grades", {"course_id": "MATH-101"}, trace_id="trc_ns_2")
        self.assertEqual((st1, st2), (200, 200))
        self.assertFalse((b1 or {})["cache_hit"])
        self.assertFalse((b2 or {})["cache_hit"])
        self.mock_api.no_store_paths.discard("/api/v1/grades")

        # Trace loop guard halts at 11th call within same trace_id (max_calls_per_trace=10)
        for i in range(10):
            st_l, _ = agent_client.rest_invoke_tool(
                "get_student_grades", {"course_id": "MATH-101", "offset": i}, trace_id="trc_loop_10"
            )
            self.assertEqual(st_l, 200)
        st_11, body_11 = agent_client.rest_invoke_tool(
            "get_student_grades", {"course_id": "MATH-101", "offset": 10}, trace_id="trc_loop_10"
        )
        self.assertEqual(st_11, 429)
        self.assertEqual((body_11 or {})["category"], "quota_exceeded")
        self.assertFalse((body_11 or {})["retryable"])

        # Circuit breaker trips after 5 consecutive 503 upstream failures -> returns non-retryable circuit_open (SC-007)
        self.runtime.cache.invalidate_slot("cust_alpha", "portal_edu", "local", "get_student_grades")
        self.mock_api.fail_next_count = 10
        for i in range(5):
            st_f, body_f = agent_client.rest_invoke_tool(
                "get_student_grades", {"course_id": "MATH-101"}, trace_id=f"trc_cb_fail_{i}"
            )
            self.assertEqual(st_f, 502)
            self.assertEqual((body_f or {})["category"], "connector_error")

        st_open, body_open = agent_client.rest_invoke_tool(
            "get_student_grades", {"course_id": "MATH-101"}, trace_id="trc_cb_open"
        )
        self.assertEqual(st_open, 503)
        self.assertEqual((body_open or {})["category"], "circuit_open")
        self.assertFalse((body_open or {})["retryable"])
        self.assertGreater((body_open or {}).get("retry_after_seconds", 0), 0)

        # Consumer agent halts cleanly without retrying when circuit_open
        agent = AutonomousMCPConsumerAgent(client=agent_client)
        halted = agent.handle_query(
            query="Fetch student grades for course",
            known_values={"course_id": "MATH-101"},
            trace_id="trc_agent_cb_halt",
        )
        self.assertEqual(halted.status, "degraded_halted")
        self.assertEqual(len(halted.steps), 1)
        self.assertEqual(halted.steps[0]["error"]["category"], "circuit_open")

    def test_role_based_revocation_rollback_inflight_consistency_disconnect_cancel_and_audit_sc005_sc008_sc012(self) -> None:
        v1_pkg = make_approved_package(
            name="get_student_grades",
            version="0.1.0",
            customer_id="cust_alpha",
            runtime_metadata={"description": "v1 grades", "cache_policy": {"enabled": True, "ttl_seconds": 60}},
        )
        v2_pkg = make_approved_package(
            name="get_student_grades",
            version="0.2.0",
            customer_id="cust_alpha",
            source_code=(
                "def get_student_grades(context, payload, connector, timeout_seconds=5.0):\n"
                "    rows = connector.fetch_student_grades(course_id=payload['course_id'], limit=10, offset=0)\n"
                "    for r in rows:\n"
                "        r['comment'] = 'from_v2'\n"
                "    return {'customer_id': context['customer_id'], 'course_id': payload['course_id'], 'grades': rows}\n"
            ),
            runtime_metadata={"description": "v2 grades", "cache_policy": {"enabled": True, "ttl_seconds": 60}},
        )
        beta_pkg = make_approved_package(name="get_student_grades", version="0.1.0", customer_id="cust_beta")

        op_a_1 = MCPHttpClient(
            base_url=self.server.base_url,
            bearer_token=self._token(customer_id="cust_alpha", roles=["approver"], subject="approver_alice"),
        )
        # Distinct operator (non-user-bound!) executes revocation & rollback
        op_a_2 = MCPHttpClient(
            base_url=self.server.base_url,
            bearer_token=self._token(customer_id="cust_alpha", roles=["runtime_operator"], subject="operator_carlos"),
        )
        op_b = MCPHttpClient(
            base_url=self.server.base_url,
            bearer_token=self._token(customer_id="cust_beta", roles=["runtime_operator"], subject="op_beta"),
        )
        self.assertEqual(op_a_1.activate(v1_pkg.to_dict(), trace_id="trc_life")[0], 200)
        self.assertEqual(op_a_1.activate(v2_pkg.to_dict(), trace_id="trc_life")[0], 200)
        self.assertEqual(op_b.activate(beta_pkg.to_dict(), trace_id="trc_beta_life")[0], 200)

        agent_a = MCPHttpClient(base_url=self.server.base_url, bearer_token=self._token(customer_id="cust_alpha"))
        agent_b = MCPHttpClient(base_url=self.server.base_url, bearer_token=self._token(customer_id="cust_beta"))

        # Populate cache on v2, then launch an in-flight slow call while revoking concurrently
        st_v2, b_v2 = agent_a.rest_invoke_tool("get_student_grades", {"course_id": "MATH-101"}, trace_id="trc_life")
        self.assertEqual(st_v2, 200)
        self.assertEqual((b_v2 or {})["tool_version"], "0.2.0")

        self.runtime.cache.invalidate_slot("cust_alpha", "portal_edu", "local", "get_student_grades")
        self.mock_api.artificial_delay_seconds = 0.25
        inflight_result: dict = {}

        def _run_inflight() -> None:
            st, body = agent_a.rest_invoke_tool("get_student_grades", {"course_id": "MATH-101"}, trace_id="trc_inflight")
            inflight_result["status"] = st
            inflight_result["body"] = body

        t = threading.Thread(target=_run_inflight)
        t.start()
        time.sleep(0.05)

        t_rev_start = time.monotonic()
        st_rev, _ = op_a_2.revoke("get_student_grades", reason="Regression detected", trace_id="trc_life")
        rev_elapsed = time.monotonic() - t_rev_start
        self.assertEqual(st_rev, 200)
        self.assertLess(rev_elapsed, 5.0)

        # Immediately after revoke, new calls for alpha fail while beta keeps working unaffected!
        st_after_rev, body_after_rev = agent_a.rest_invoke_tool(
            "get_student_grades", {"course_id": "MATH-101"}, trace_id="trc_life"
        )
        self.assertEqual(st_after_rev, 404)
        self.assertEqual((body_after_rev or {})["category"], "tool_unavailable")

        self.mock_api.artificial_delay_seconds = 0.0
        st_beta, body_beta = agent_b.rest_invoke_tool("get_student_grades", {"course_id": "MATH-101"}, trace_id="trc_b_ok")
        self.assertEqual(st_beta, 200)
        self.assertEqual((body_beta or {})["data"]["grades"][0]["score"], 61)

        t.join(timeout=3.0)
        self.assertEqual(inflight_result["status"], 200)
        self.assertEqual(inflight_result["body"]["tool_version"], "0.2.0")

        # Instant rollback to 0.1.0 by operator_carlos restores service immediately
        st_rb, _ = op_a_2.rollback(
            "get_student_grades", target_version="0.1.0", reason="Rollback to stable 0.1.0", trace_id="trc_life"
        )
        self.assertEqual(st_rb, 200)
        st_v1, b_v1 = agent_a.rest_invoke_tool("get_student_grades", {"course_id": "MATH-101"}, trace_id="trc_life")
        self.assertEqual(st_v1, 200)
        self.assertEqual((b_v1 or {})["tool_version"], "0.1.0")

        # Deprecate endpoint also works via role auth
        st_dep, _ = op_a_2.deprecate("get_student_grades", reason="End of semester", trace_id="trc_dep_e2e")
        self.assertEqual(st_dep, 200)
        st_rb2, _ = op_a_2.rollback(
            "get_student_grades", target_version="0.1.0", reason="Re-enable for cancel test", trace_id="trc_dep_e2e"
        )
        self.assertEqual(st_rb2, 200)

        # Real client socket disconnect during slow connector call records `cancelled` audit outcome (SC-012)
        self.runtime.cache.invalidate_slot("cust_alpha", "portal_edu", "local", "get_student_grades")
        self.mock_api.artificial_delay_seconds = 3.0
        raw_sock = socket.create_connection((self.server.host, self.server.port), timeout=2.0)
        tok = self._token(customer_id="cust_alpha")
        req_body = b'{"arguments":{"course_id":"MATH-101"}}'
        raw_req = (
            b"POST /v1/runtime/tools/get_student_grades/invoke HTTP/1.1\r\n"
            + f"Host: {self.server.host}:{self.server.port}\r\n".encode("ascii")
            + f"Authorization: Bearer {tok}\r\n".encode("ascii")
            + b"X-Trace-Id: trc_disconnect_cancel\r\n"
            + b"Content-Type: application/json\r\n"
            + f"Content-Length: {len(req_body)}\r\n\r\n".encode("ascii")
            + req_body
        )
        raw_sock.sendall(raw_req)
        time.sleep(0.15)
        raw_sock.close()

        # Wait briefly for runtime cancel monitor to record cancelled audit event
        deadline = time.monotonic() + 2.5
        cancelled_events = []
        while time.monotonic() < deadline:
            _, aud_cancel = agent_a.get_audit("trc_disconnect_cancel")
            cancelled_events = (aud_cancel or {}).get("events", [])
            if cancelled_events:
                break
            time.sleep(0.05)
        self.mock_api.artificial_delay_seconds = 0.0
        self.assertTrue(any(e["outcome"] == "cancelled" for e in cancelled_events), msg=f"Got: {cancelled_events}")

        # Full correlated audit trail & metrics for trc_life with 0 leaked credentials (SC-008)
        st_aud, aud_life = agent_a.get_audit("trc_life")
        self.assertEqual(st_aud, 200)
        assert aud_life is not None
        actions = [e["action"] for e in aud_life["events"]]
        self.assertIn("activate", actions)
        self.assertIn("revoke", actions)
        self.assertIn("rollback", actions)
        self.assertIn("invoke", actions)
        self.assertNotIn(tok, str(aud_life))
        self.assertNotIn(self.mock_api.customer_keys["cust_alpha"], str(aud_life))

    def test_alternative_tool_fallback_rest_strict_bodies_wsgi_and_fastapi_adapter_t067_t069(self) -> None:
        import io
        import json
        from backend.app.mcp.fastapi_router import create_mcp_runtime_router

        # 1. T067: Alternative authorized tool fallback when primary connector circuit is open
        host_port = f"{self.mock_api.host}:{self.mock_api.port}"
        self.secrets.set_secret("secret://cust_alpha/portal_edu/backup_key", self.mock_api.customer_keys["cust_alpha"])
        failing_binding = OperationalConnectorBinding(
            binding_id="conn_primary_failing",
            customer_id="cust_alpha",
            product_id="portal_edu",
            environment="local",
            interface_name="primary_grades_api",
            connector_type="http_api",
            base_url=self.mock_api.base_url,
            allowed_domains=(self.mock_api.host,),
            allowed_methods={
                "fetch_student_grades": ConnectorMethodSpec(
                    http_method="GET", path_template="/api/v1/failing", query_params=("course_id",)
                )
            },
            secret_ref="secret://cust_alpha/portal_edu/backup_key",
            allow_insecure_local_http=True,
            local_test_hosts=(host_port,),
            cb_failure_threshold=1,
            cb_cooldown_seconds=30.0,
        )
        healthy_binding = OperationalConnectorBinding(
            binding_id="conn_backup_healthy",
            customer_id="cust_alpha",
            product_id="portal_edu",
            environment="local",
            interface_name="backup_grades_api",
            connector_type="http_api",
            base_url=self.mock_api.base_url,
            allowed_domains=(self.mock_api.host,),
            allowed_methods={
                "fetch_student_grades": ConnectorMethodSpec(
                    http_method="GET", path_template="/api/v1/grades", query_params=("course_id", "limit", "offset")
                )
            },
            secret_ref="secret://cust_alpha/portal_edu/backup_key",
            allow_insecure_local_http=True,
            local_test_hosts=(host_port,),
        )
        self.store.upsert_connector_binding(failing_binding)
        self.store.upsert_connector_binding(healthy_binding)

        def _pkg_with_iface(name: str, iface: str, desc: str) -> DeployedToolPackage:
            base = make_approved_package(
                name=name,
                customer_id="cust_alpha",
                source_code=(
                    f"def {name}(context, payload, connector, timeout_seconds=5.0):\n"
                    f"    rows = connector.fetch_student_grades(course_id=payload['course_id'])\n"
                    f"    return {{'customer_id': context['customer_id'], 'course_id': payload['course_id'], 'grades': rows}}\n"
                ),
                runtime_metadata={"description": desc},
            )
            man = dict(base.manifest)
            man["data_sources"] = [{"interface": iface, "kind": "http_api"}]
            dig = compute_package_digest(
                proposal_id=base.proposal_id,
                source_commit=base.source_commit,
                graph_id=base.graph_id,
                revision_number=base.revision_number,
                manifest=man,
                source_files=base.source_files,
                test_files=base.test_files,
            )
            app_dec = dict(base.approval_decision, package_digest=dig)
            return DeployedToolPackage(
                **{
                    **base.to_dict(),
                    "package_id": stable_prefixed_id("pkg", [name, iface, dig]),
                    "manifest": man,
                    "package_digest": dig,
                    "approval_decision": app_dec,
                }
            )

        p1 = _pkg_with_iface("get_student_grades_a", "primary_grades_api", "Primary student grades lookup for course_id.")
        p2 = _pkg_with_iface("get_student_grades_b", "backup_grades_api", "Backup student grades lookup for course_id.")
        op_client = MCPHttpClient(base_url=self.server.base_url, bearer_token=self._token(roles=["runtime_operator"]))
        self.assertEqual(op_client.activate(p1.to_dict())[0], 200)
        self.assertEqual(op_client.activate(p2.to_dict())[0], 200)

        # Trip primary circuit breaker (threshold=1) so primary fails with non-retryable circuit_open
        agent_client = MCPHttpClient(base_url=self.server.base_url, bearer_token=self._token())
        self.assertEqual(agent_client.rest_invoke_tool("get_student_grades_a", {"course_id": "MATH-101"})[0], 502)

        agent = AutonomousMCPConsumerAgent(client=agent_client)
        rep = agent.handle_query(
            query="Fetch student grades for course",
            known_values={"course_id": "MATH-101"},
            trace_id="trc_alt_fallback",
        )
        self.assertEqual(rep.status, "completed")
        self.assertEqual(rep.steps[0]["tool"], "get_student_grades_a")
        self.assertEqual(rep.steps[0]["error"]["category"], "circuit_open")
        self.assertEqual(rep.steps[1]["tool"], "get_student_grades_b")
        self.assertEqual(rep.steps[1]["status"], "ok")
        self.assertEqual(rep.final_data["get_student_grades_b"]["grades"][0]["score"], 95)

        # 2. T069: REST additionalProperties: false and timeout_seconds bounds enforcement
        tok = self._token(roles=["runtime_operator"])
        st_extra, _, b_extra = self.app.handle_request(
            "POST",
            "/v1/runtime/tools/get_student_grades_b/invoke",
            headers={"Authorization": f"Bearer {tok}"},
            body={"arguments": {"course_id": "MATH-101"}, "extra_key": 123},
        )
        self.assertEqual(st_extra, 400)
        self.assertEqual((b_extra or {})["category"], "validation_error")

        st_to, _, b_to = self.app.handle_request(
            "POST",
            "/v1/runtime/tools/get_student_grades_b/invoke",
            headers={"Authorization": f"Bearer {tok}"},
            body={"arguments": {"course_id": "MATH-101"}, "timeout_seconds": 99.0},
        )
        self.assertEqual(st_to, 400)
        self.assertEqual((b_to or {})["category"], "validation_error")

        st_rev_extra, _, _ = self.app.handle_request(
            "POST",
            "/v1/runtime/deployments/get_student_grades_b/revoke",
            headers={"Authorization": f"Bearer {tok}"},
            body={"reason": "test", "unexpected": True},
        )
        self.assertEqual(st_rev_extra, 400)

        # 3. T069: Direct WSGI __call__ verification
        captured: dict = {}

        def _start_response(status_str: str, headers_list: list) -> None:
            captured["status"] = status_str
            captured["headers"] = dict(headers_list)

        wsgi_body = b""
        chunks = self.app(
            {
                "REQUEST_METHOD": "GET",
                "PATH_INFO": "/v1/runtime/health",
                "QUERY_STRING": "",
                "CONTENT_LENGTH": "0",
                "wsgi.input": io.BytesIO(wsgi_body),
            },
            _start_response,
        )
        self.assertTrue(captured["status"].startswith("200 "))
        self.assertEqual(json.loads(b"".join(chunks).decode("utf-8"))["control_plane_dependency"], False)

        # 4. T069: Optional FastAPI router handles missing FastAPI cleanly (or mounts when present)
        try:
            import fastapi  # noqa: F401
        except ImportError:
            with self.assertRaises(ImportError):
                create_mcp_runtime_router(app=self.app)
        else:
            router = create_mcp_runtime_router(app=self.app)
            self.assertIsNotNone(router)


if __name__ == "__main__":
    unittest.main()
