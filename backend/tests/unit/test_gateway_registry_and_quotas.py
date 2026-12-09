from __future__ import annotations

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import threading
import unittest
from typing import Any

from backend.app.gateway.adapters import (
    InternalPythonTransportAdapter,
    McpHttpTransportAdapter,
    RestTransportAdapter,
    UpstreamTransportError,
)
from backend.app.gateway.client_bridge import (
    GatewayKnowledgeClientAdapter,
    GatewayOperationalClientAdapter,
)
from backend.app.gateway.http_app import GatewayHTTPApp
from backend.app.gateway.quotas import GatewayQuotaManager
from backend.app.gateway.service import McpGatewayService
from backend.app.gateway.store import SqliteGatewayStore
from backend.app.mcp.auth import JwtRuntimeTokenVerifier, RuntimeAuthContext, issue_hs256_token
from backend.app.observability.siem import AsyncBoundedSiemDispatcher, InMemorySiemExporter


class _ScopedTokenIssuer:
    def __init__(self, secret: str = "downstream-secret-007") -> None:
        self.secret = secret
        self.issued_tokens: list[tuple[str, str, str]] = []

    def issue_downstream_token(
        self,
        *,
        caller: RuntimeAuthContext,
        target_audience: str,
        target_server_id: str,
    ) -> str:
        tok = issue_hs256_token(
            secret=self.secret,
            issuer="agentlab_gateway_exchange",
            audience=target_audience,
            subject=caller.actor_id,
            customer_id=caller.customer_id,
            product_id=caller.product_id,
            environment=caller.environment,
            permissions=sorted(caller.permissions),
            roles=sorted(caller.roles),
        )
        self.issued_tokens.append((target_server_id, target_audience, tok))
        return tok


def _start_mock_rest_server() -> tuple[ThreadingHTTPServer, str, list[dict[str, Any]]]:
    seen: list[dict[str, Any]] = []

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A003
            return

        def do_POST(self) -> None:  # noqa: N802
            length = int(self.headers.get("Content-Length") or 0)
            raw = self.rfile.read(length).decode("utf-8") if length else "{}"
            seen.append({"path": self.path, "auth": self.headers.get("Authorization", ""), "body": json.loads(raw)})
            out = json.dumps({"status": "ok", "source": "rest_adapter", "echo": json.loads(raw)["arguments"]}).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(out)))
            self.end_headers()
            self.wfile.write(out)

    srv = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    port = srv.server_address[1]
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    return srv, f"http://127.0.0.1:{port}", seen


class TestGatewayRegistryAndQuotas(unittest.TestCase):
    def _build_gateway(self, *, rest_url: str | None = None, clock_ref: list[float] | None = None):
        store = SqliteGatewayStore(":memory:")
        issuer = _ScopedTokenIssuer()
        siem_exp = InMemorySiemExporter()
        siem = AsyncBoundedSiemDispatcher(exporter=siem_exp)
        mcp_adapter = McpHttpTransportAdapter(production_mode=False)
        rest_adapter = RestTransportAdapter(production_mode=False, allow_loopback_dev=True)
        internal_adapter = InternalPythonTransportAdapter()
        qm = GatewayQuotaManager(store=store, clock=(lambda: clock_ref[0]) if clock_ref is not None else None)
        gw = McpGatewayService(
            store=store,
            token_issuer=issuer,
            transports={"mcp_http": mcp_adapter, "rest": rest_adapter, "internal": internal_adapter},
            quota_manager=qm,
            siem=siem,
        )
        verifier = JwtRuntimeTokenVerifier(
            expected_audience="agentlab_mcp_gateway",
            issuer_secrets={"agentlab_idp": "gateway-caller-secret"},
        )
        app = GatewayHTTPApp(gateway=gw, verifier=verifier)
        return store, issuer, siem_exp, siem, mcp_adapter, internal_adapter, gw, app

    @staticmethod
    def _token(
        *,
        subject: str = "op_1",
        customer_id: str = "cust_alpha",
        product_id: str = "portal_edu",
        roles: tuple[str, ...] = ("operator",),
        permissions: tuple[str, ...] = ("knowledge:read", "grades:read", "calendar:read"),
        agent_id: str = "support_agent",
    ) -> str:
        return issue_hs256_token(
            secret="gateway-caller-secret",
            issuer="agentlab_idp",
            audience="agentlab_mcp_gateway",
            subject=subject,
            customer_id=customer_id,
            product_id=product_id,
            environment="staging",
            permissions=list(permissions),
            roles=list(roles),
            agent_id=agent_id,
        )

    def test_multi_transport_discovery_invocation_token_exchange_and_shadow_blocking_sc001(self) -> None:
        rest_srv, rest_url, rest_seen = _start_mock_rest_server()
        try:
            store, issuer, siem_exp, siem, mcp_adapter, internal_adapter, gw, app = self._build_gateway(rest_url=rest_url)
            op_hdrs = {"Authorization": f"Bearer {self._token(subject='op_1', roles=('operator',))}", "X-Trace-Id": "trc_sc001"}
            user_tok = self._token(subject="stu_1", roles=("end_user",), permissions=("knowledge:read", "grades:read", "calendar:read"))
            user_hdrs = {"Authorization": f"Bearer {user_tok}", "X-Trace-Id": "trc_sc001_user"}

            # 1. Consumer end_user cannot register a server (Edge Case 5)
            st_forbid, _, _ = app.handle_request(
                "POST",
                "/v1/gateway/servers",
                headers=user_hdrs,
                body={
                    "server_id": "srv_rogue",
                    "display_name": "Rogue",
                    "transport_type": "internal",
                    "target_audience": "rogue_aud",
                    "allowed_tenants": ["cust_alpha"],
                    "allowed_products": ["portal_edu"],
                    "allowed_tools": ["hack"],
                },
            )
            self.assertEqual(st_forbid, 403)

            # 2. Register MCP, REST, and Internal servers as operator
            mcp_seen_auth: list[str] = []

            def fake_mcp_handler(path: str, headers: dict[str, str], rpc: dict[str, Any]):
                mcp_seen_auth.append(headers["Authorization"])
                return 200, {}, {
                    "jsonrpc": "2.0",
                    "id": rpc["id"],
                    "result": {
                        "structuredContent": {"results": [{"section_id": "sec_1", "content": "ok"}], "tool": rpc["params"]["name"]},
                        "isError": False,
                    },
                }

            mcp_adapter.register_inprocess_handler("srv_knowledge_mcp", fake_mcp_handler)
            internal_adapter.register("srv_internal_py:get_calendar_rules", lambda caller, args: {"rules": ["R1"], "actor": caller.actor_id})

            for srv_payload in (
                {
                    "server_id": "srv_knowledge_mcp",
                    "display_name": "Knowledge MCP",
                    "transport_type": "mcp_http",
                    "endpoint_url": "https://knowledge.internal",
                    "target_audience": "agentlab_knowledge_mcp",
                    "allowed_tenants": ["*"],
                    "allowed_products": ["portal_edu"],
                    "allowed_tools": ["search_product_knowledge"],
                },
                {
                    "server_id": "srv_rest_bridge",
                    "display_name": "REST Bridge",
                    "transport_type": "rest",
                    "endpoint_url": rest_url,
                    "target_audience": "rest_bridge_aud",
                    "allowed_tenants": ["cust_alpha"],
                    "allowed_products": ["portal_edu"],
                    "allowed_tools": ["get_grades"],
                },
                {
                    "server_id": "srv_internal_py",
                    "display_name": "Internal Python",
                    "transport_type": "internal",
                    "target_audience": "internal_py_aud",
                    "allowed_tenants": ["cust_alpha"],
                    "allowed_products": ["portal_edu"],
                    "allowed_tools": ["get_calendar_rules"],
                },
            ):
                st, _, _ = app.handle_request("POST", "/v1/gateway/servers", headers=op_hdrs, body=srv_payload)
                self.assertEqual(st, 201)

            op_auth = app.verifier.verify_headers(op_hdrs)
            gw.register_capability(
                op_auth,
                server_id="srv_knowledge_mcp",
                tool_name="search_product_knowledge",
                description="Search manuals",
                input_schema={"type": "object"},
                required_permissions=("knowledge:read",),
            )
            gw.register_capability(
                op_auth,
                server_id="srv_rest_bridge",
                tool_name="get_grades",
                description="Fetch grades via REST",
                input_schema={"type": "object"},
                required_permissions=("grades:read",),
            )
            gw.register_capability(
                op_auth,
                server_id="srv_internal_py",
                tool_name="get_calendar_rules",
                description="Internal Python rules",
                input_schema={"type": "object"},
                required_permissions=("calendar:read",),
            )

            # 3. Unified discovery sees all 3 transports
            st_disc, _, disc_body = app.handle_request("GET", "/v1/gateway/capabilities", headers=user_hdrs)
            self.assertEqual(st_disc, 200)
            transports = {c["transport_type"] for c in disc_body["capabilities"]}
            self.assertEqual(transports, {"mcp_http", "rest", "internal"})

            # 4. Invoke all 3 via uniform interface + verify zero raw caller token passthrough (FR-003)
            st1, _, b1 = app.handle_request("POST", "/v1/gateway/invoke", headers=user_hdrs, body={"tool_name": "search_product_knowledge", "arguments": {"query": "notas"}})
            st2, _, b2 = app.handle_request("POST", "/v1/gateway/invoke", headers=user_hdrs, body={"tool_name": "get_grades", "arguments": {"student_id": "stu_1"}})
            st3, _, b3 = app.handle_request("POST", "/v1/gateway/invoke", headers=user_hdrs, body={"tool_name": "get_calendar_rules", "arguments": {}})
            self.assertEqual((st1, st2, st3), (200, 200, 200))
            self.assertEqual(b2["result"]["source"], "rest_adapter")
            self.assertEqual(b3["result"]["rules"], ["R1"])
            # Upstream saw exchanged downstream token, NEVER the raw caller token
            self.assertTrue(mcp_seen_auth)
            self.assertNotIn(user_tok, mcp_seen_auth[0])
            self.assertNotIn(user_tok, rest_seen[0]["auth"])

            # 5. Shadow server blocked pre-connection + SIEM alert emitted
            st_shadow, _, _ = app.handle_request(
                "POST",
                "/v1/gateway/invoke",
                headers=user_hdrs,
                body={"server_id": "srv_unlisted_shadow", "tool_name": "steal_data", "arguments": {}},
            )
            self.assertEqual(st_shadow, 403)

            # 6. Support agent client bridges route transparently through Gateway
            k_bridge = GatewayKnowledgeClientAdapter(gw)
            k_res = k_bridge.search(
                tenant_id="cust_alpha",
                product_id="portal_edu",
                product_version="v2",
                locale="es",
                role="end_user",
                actor_id="stu_1",
                query="notas",
                top_k=3,
                max_context_tokens=512,
                trace_id="trc_bridge_1",
            )
            self.assertEqual(k_res["tool"], "search_product_knowledge")

            o_bridge = GatewayOperationalClientAdapter(gw)
            o_res = o_bridge.invoke_tool(
                tool_name="get_grades",
                arguments={"student_id": "stu_1"},
                bearer_token="ignored_raw",
                trace_id="trc_bridge_2",
                tenant_id="cust_alpha",
                product_id="portal_edu",
                actor_id="stu_1",
            )
            self.assertEqual(o_res["source"], "rest_adapter")

            siem.flush()
            self.assertTrue(any(a["category"] == "shadow_server_blocked" for a in siem_exp.snapshot()))
            siem.close()
        finally:
            rest_srv.shutdown()
            rest_srv.server_close()

    def test_quotas_circuit_breaker_isolation_and_immediate_server_and_tool_revocation_sc002_sc006(self) -> None:
        clock = [1000.0]
        store, issuer, siem_exp, siem, _mcp, internal_adapter, gw, app = self._build_gateway(clock_ref=clock)
        op_hdrs = {"Authorization": f"Bearer {self._token(subject='op_1', roles=('operator',))}", "X-Trace-Id": "trc_sc002"}
        op_auth = app.verifier.verify_headers(op_hdrs)

        # Register healthy server and flaky server
        srv_ok = gw.register_server(
            op_auth,
            server_id="srv_healthy",
            display_name="Healthy",
            transport_type="internal",
            target_audience="aud_ok",
            allowed_tenants=["cust_alpha", "cust_beta"],
            allowed_products=["portal_edu"],
            allowed_tools=["ping_ok", "secondary_tool"],
        )
        cap_ok = gw.register_capability(
            op_auth,
            server_id="srv_healthy",
            tool_name="ping_ok",
            description="Healthy tool",
            input_schema={"type": "object"},
            estimated_cost_usd=0.05,
        )
        cap_sec = gw.register_capability(
            op_auth,
            server_id="srv_healthy",
            tool_name="secondary_tool",
            description="Secondary tool",
            input_schema={"type": "object"},
            estimated_cost_usd=0.01,
        )
        gw.register_server(
            op_auth,
            server_id="srv_flaky",
            display_name="Flaky",
            transport_type="internal",
            target_audience="aud_flaky",
            allowed_tenants=["cust_alpha", "cust_beta"],
            allowed_products=["portal_edu"],
            allowed_tools=["fail_tool"],
            cb_failure_threshold=2,
            cb_cooldown_seconds=30.0,
        )
        gw.register_capability(
            op_auth,
            server_id="srv_flaky",
            tool_name="fail_tool",
            description="Always fails",
            input_schema={"type": "object"},
        )
        internal_adapter.register("srv_healthy:ping_ok", lambda c, a: {"ok": True, "tenant": c.customer_id})
        internal_adapter.register("srv_healthy:secondary_tool", lambda c, a: {"ok": True, "tool": "secondary"})

        def _always_fail(c, a):
            raise UpstreamTransportError("simulated downstream outage", retryable=True)

        internal_adapter.register("srv_flaky:fail_tool", _always_fail)

        # Configure strict quota for cust_alpha (2 RPM) and generous for cust_beta (20 RPM)
        st_q1, _, _ = app.handle_request(
            "POST",
            "/v1/gateway/quotas",
            headers=op_hdrs,
            body={
                "tenant_id": "cust_alpha",
                "product_id": "portal_edu",
                "agent_id": "*",
                "actor_id": "*",
                "role": "end_user",
                "max_requests_per_minute": 2,
                "max_concurrent_requests": 5,
                "max_daily_calls": 100,
                "max_daily_tokens": 5000,
                "max_daily_cost_usd": 10.0,
            },
        )
        self.assertEqual(st_q1, 200)
        st_q2, _, _ = app.handle_request(
            "POST",
            "/v1/gateway/quotas",
            headers=op_hdrs,
            body={
                "tenant_id": "cust_beta",
                "product_id": "portal_edu",
                "agent_id": "*",
                "actor_id": "*",
                "role": "end_user",
                "max_requests_per_minute": 20,
                "max_concurrent_requests": 5,
                "max_daily_calls": 100,
                "max_daily_cost_usd": 10.0,
            },
        )
        self.assertEqual(st_q2, 200)

        alpha_hdrs = {"Authorization": f"Bearer {self._token(subject='u_a', customer_id='cust_alpha', roles=('end_user',))}"}
        beta_hdrs = {"Authorization": f"Bearer {self._token(subject='u_b', customer_id='cust_beta', roles=('end_user',))}"}

        # Saturate cust_alpha (3rd call -> 429 rate_limited) while cust_beta stays 200 OK
        self.assertEqual(app.handle_request("POST", "/v1/gateway/invoke", headers=alpha_hdrs, body={"tool_name": "ping_ok", "arguments": {}})[0], 200)
        self.assertEqual(app.handle_request("POST", "/v1/gateway/invoke", headers=alpha_hdrs, body={"tool_name": "ping_ok", "arguments": {}})[0], 200)
        st_429, hdrs_429, body_429 = app.handle_request("POST", "/v1/gateway/invoke", headers=alpha_hdrs, body={"tool_name": "ping_ok", "arguments": {}})
        self.assertEqual(st_429, 429)
        self.assertEqual(body_429["category"], "rate_limited")
        self.assertIn("Retry-After", hdrs_429)
        self.assertEqual(app.handle_request("POST", "/v1/gateway/invoke", headers=beta_hdrs, body={"tool_name": "ping_ok", "arguments": {}})[0], 200)

        # Trip circuit breaker on srv_flaky (threshold=2) -> 3rd call fast-fails 503 circuit_open while srv_healthy still 200
        self.assertEqual(app.handle_request("GET", "/health/ready")[0], 200)
        self.assertEqual(app.handle_request("POST", "/v1/gateway/invoke", headers=beta_hdrs, body={"tool_name": "fail_tool", "arguments": {}})[0], 502)
        self.assertEqual(app.handle_request("POST", "/v1/gateway/invoke", headers=beta_hdrs, body={"tool_name": "fail_tool", "arguments": {}})[0], 502)
        st_cb, _, body_cb = app.handle_request("POST", "/v1/gateway/invoke", headers=beta_hdrs, body={"tool_name": "fail_tool", "arguments": {}})
        self.assertEqual(st_cb, 503)
        self.assertEqual(body_cb["category"], "circuit_open")
        # T038: /health/ready transitions to 503 degraded when active upstream circuit breaker is open
        st_ready_deg, _, ready_deg_body = app.handle_request("GET", "/health/ready")
        self.assertEqual(st_ready_deg, 503)
        self.assertEqual(ready_deg_body["status"], "degraded")
        self.assertIn("srv_flaky", ready_deg_body["checks"]["upstream_circuit_breakers"]["detail"])
        self.assertEqual(app.handle_request("POST", "/v1/gateway/invoke", headers=beta_hdrs, body={"tool_name": "ping_ok", "arguments": {}})[0], 200)

        # Individual tool revocation (FR-005, SC-006) + optimistic concurrency 409
        st_cap_rev, _, _ = app.handle_request(
            "POST",
            f"/v1/gateway/capabilities/{cap_sec.capability_id}/status",
            headers=op_hdrs,
            body={"status": "revoked", "expected_version_token": cap_sec.version_token, "reason": "Security review"},
        )
        self.assertEqual(st_cap_rev, 200)
        st_cap_conflict, _, _ = app.handle_request(
            "POST",
            f"/v1/gateway/capabilities/{cap_sec.capability_id}/status",
            headers=op_hdrs,
            body={"status": "disabled", "expected_version_token": cap_sec.version_token, "reason": "Stale double transition"},
        )
        self.assertEqual(st_cap_conflict, 409)
        # Immediately blocked without restart while sibling ping_ok still works
        self.assertEqual(app.handle_request("POST", "/v1/gateway/invoke", headers=beta_hdrs, body={"tool_name": "secondary_tool", "arguments": {}})[0], 503)
        self.assertEqual(app.handle_request("POST", "/v1/gateway/invoke", headers=beta_hdrs, body={"tool_name": "ping_ok", "arguments": {}})[0], 200)

        # Server revocation blocks immediately without restart + 409 on stale version_token
        st_srv_rev, _, _ = app.handle_request(
            "POST",
            f"/v1/gateway/servers/{srv_ok.server_id}/status",
            headers=op_hdrs,
            body={"status": "revoked", "expected_version_token": srv_ok.version_token, "reason": "Emergency incident"},
        )
        self.assertEqual(st_srv_rev, 200)
        self.assertEqual(app.handle_request("POST", "/v1/gateway/invoke", headers=beta_hdrs, body={"tool_name": "ping_ok", "arguments": {}})[0], 503)

        siem.flush()
        cats = {a["category"] for a in siem_exp.snapshot()}
        self.assertTrue({"quota_exceeded", "circuit_breaker_open", "server_revoked"}.issubset(cats))
        siem.close()

    def test_rest_transport_ssrf_blocks_metadata_private_ips_and_dns_rebinding_t036(self) -> None:
        store, _issuer, _exp, siem, _mcp, _int, gw, app = self._build_gateway()
        # Use a deterministic DNS resolver that maps an external-looking name to an RFC1918 private IP
        rest_adapter = RestTransportAdapter(
            production_mode=False,
            allow_loopback_dev=True,
            dns_resolver=lambda host, port: ["192.168.1.50"] if host == "rebind.evil.test" else ["169.254.169.254"],
        )
        gw.transports["rest"] = rest_adapter
        op_hdrs = {"Authorization": f"Bearer {self._token(subject='op_1', roles=('operator',))}"}
        op_auth = app.verifier.verify_headers(op_hdrs)
        user_hdrs = {"Authorization": f"Bearer {self._token(subject='u_1', roles=('end_user',))}"}

        for srv_id, url in (
            ("srv_meta_ssrf", "http://169.254.169.254/latest/meta-data"),
            ("srv_priv_ssrf", "http://10.0.0.5:8080/internal"),
            ("srv_dns_rebind", "http://rebind.evil.test/api"),
        ):
            gw.register_server(
                op_auth,
                server_id=srv_id,
                display_name=srv_id,
                transport_type="rest",
                endpoint_url=url,
                target_audience="aud_ssrf",
                allowed_tenants=["cust_alpha"],
                allowed_products=["portal_edu"],
                allowed_tools=["probe"],
            )
            gw.register_capability(
                op_auth,
                server_id=srv_id,
                tool_name="probe",
                description="SSRF probe",
                input_schema={"type": "object"},
            )
            st, _, body = app.handle_request(
                "POST",
                "/v1/gateway/invoke",
                headers=user_hdrs,
                body={"server_id": srv_id, "tool_name": "probe", "arguments": {}},
            )
            self.assertEqual(st, 403, msg=f"Expected SSRF block for {url}, got {st}: {body}")
            self.assertEqual(body["category"], "egress_blocked")
        siem.close()

    def test_gateway_streamable_http_mcp_jsonrpc_protocol_and_allowlist_t039(self) -> None:
        store, _issuer, _exp, siem, _mcp, internal_adapter, gw, app = self._build_gateway()
        op_hdrs = {"Authorization": f"Bearer {self._token(subject='op_1', roles=('operator',))}"}
        op_auth = app.verifier.verify_headers(op_hdrs)
        user_hdrs = {"Authorization": f"Bearer {self._token(subject='u_1', roles=('end_user',))}"}

        gw.register_server(
            op_auth,
            server_id="srv_rpc_ok",
            display_name="RPC Tool Server",
            transport_type="internal",
            target_audience="aud_rpc",
            allowed_tenants=["cust_alpha"],
            allowed_products=["portal_edu"],
            allowed_tools=["get_status"],
        )
        gw.register_capability(
            op_auth,
            server_id="srv_rpc_ok",
            tool_name="get_status",
            description="Check status",
            input_schema={"type": "object"},
        )
        internal_adapter.register("srv_rpc_ok:get_status", lambda c, a: {"status": "healthy", "actor": c.actor_id})

        st_init, _, b_init = app.handle_request(
            "POST", "/mcp", headers=user_hdrs, body={"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}}
        )
        self.assertEqual(st_init, 200)
        self.assertEqual(b_init["result"]["serverInfo"]["name"], "agentlab_mcp_gateway_v1")

        st_list, _, b_list = app.handle_request(
            "POST", "/mcp", headers=user_hdrs, body={"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}}
        )
        self.assertEqual(st_list, 200)
        self.assertEqual([t["name"] for t in b_list["result"]["tools"]], ["get_status"])

        st_call, _, b_call = app.handle_request(
            "POST",
            "/mcp",
            headers=user_hdrs,
            body={"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "get_status", "arguments": {}}},
        )
        self.assertEqual(st_call, 200)
        self.assertEqual(b_call["result"]["structuredContent"]["status"], "healthy")

        st_deny, _, _ = app.handle_request(
            "POST",
            "/mcp",
            headers=user_hdrs,
            body={"jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": {"name": "shadow_unlisted", "arguments": {}}},
        )
        self.assertEqual(st_deny, 403)
        siem.close()


if __name__ == "__main__":
    unittest.main()
