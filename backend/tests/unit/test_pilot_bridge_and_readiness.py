from __future__ import annotations

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import threading
import unittest
from typing import Any

from backend.app.gateway.adapters import RestTransportAdapter
from backend.app.gateway.service import McpGatewayService
from backend.app.gateway.store import SqliteGatewayStore
from backend.app.mcp.auth import JwtRuntimeTokenVerifier, RuntimeAuthContext, issue_hs256_token
from backend.app.pilot_bridge.http_app import PilotBridgeHTTPApp
from backend.app.pilot_bridge.service import PilotBridgeAssistedAdapter, PilotProductBridgeService
from backend.app.pilot_bridge.staging_backend import HttpPilotStagingBackend, InMemoryPilotStagingBackend


class _BridgeTokenIssuer:
    def __init__(self, secret: str) -> None:
        self.secret = secret

    def issue_downstream_token(self, *, caller: RuntimeAuthContext, target_audience: str, target_server_id: str) -> str:
        del target_server_id
        return issue_hs256_token(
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


def _start_bridge_server(app: PilotBridgeHTTPApp) -> tuple[ThreadingHTTPServer, str]:
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A003
            return

        def _dispatch(self, method: str) -> None:
            length = int(self.headers.get("Content-Length") or 0)
            raw = self.rfile.read(length) if length else b""
            hdrs = {k: v for k, v in self.headers.items()}
            st, out_hdrs, body = app.handle_request(method, self.path, headers=hdrs, body=raw)
            encoded = b"" if body is None else (body.encode("utf-8") if isinstance(body, str) else json.dumps(body).encode("utf-8"))
            self.send_response(st)
            for k, v in out_hdrs.items():
                self.send_header(k, v)
            self.send_header("Content-Length", str(len(encoded)))
            self.end_headers()
            if encoded:
                self.wfile.write(encoded)

        def do_GET(self) -> None:  # noqa: N802
            self._dispatch("GET")

        def do_POST(self) -> None:  # noqa: N802
            self._dispatch("POST")

    srv = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    port = srv.server_address[1]
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    return srv, f"http://127.0.0.1:{port}"


class TestPilotBridgeAndReadiness(unittest.TestCase):
    def test_pilot_bridge_readonly_schema_drift_and_compensating_rollback_via_gateway_sc001(self) -> None:
        secret = "bridge-008-secret"
        with self.assertRaises(ValueError):
            HttpPilotStagingBackend(base_url="http://staging.internal", api_key="k", production_mode=True)

        backend = InMemoryPilotStagingBackend()
        backend.seed_entity(
            tenant_id="cust_alpha",
            product_id="portal_edu",
            entity_id="ent_101",
            entity_type="enrollment",
            status="active",
            owner_actor_id="stu_1",
            summary_attributes={"credits": 18},
        )
        backend.seed_entity(
            tenant_id="cust_alpha",
            product_id="portal_edu",
            entity_id="ent_102",
            entity_type="enrollment",
            status="pending",
            owner_actor_id="stu_2",
            summary_attributes={"credits": 12},
        )
        backend.seed_milestones(
            tenant_id="cust_alpha",
            product_id="portal_edu",
            scope_id="2026-S2",
            milestones=[{"milestone_id": "m1", "label": "Cierre de notas", "due_at": "2026-12-20T23:59:00Z", "status": "open"}],
        )
        backend.seed_pending_item(
            tenant_id="cust_alpha",
            product_id="portal_edu",
            item={
                "item_id": "pend_1",
                "category": "certificate",
                "title": "Subir certificado de alumno regular",
                "status": "open",
                "due_at": "2026-12-18T18:00:00Z",
                "documented_rule_ref": "doc_notas#certificados",
                "owner_actor_id": "stu_1",
            },
        )

        bridge = PilotProductBridgeService(backend=backend)
        verifier = JwtRuntimeTokenVerifier(
            expected_audience="agentlab_pilot_bridge",
            issuer_secrets={"agentlab_gateway_exchange": secret},
        )
        bridge_app = PilotBridgeHTTPApp(service=bridge, verifier=verifier)
        srv, base_url = _start_bridge_server(bridge_app)
        try:
            # Mount standalone PilotBridgeHTTPApp behind McpGatewayService (RestTransportAdapter)
            gw = McpGatewayService(
                store=SqliteGatewayStore(":memory:"),
                token_issuer=_BridgeTokenIssuer(secret),
                transports={"rest": RestTransportAdapter(production_mode=False, allow_loopback_dev=True)},
            )
            op_auth = RuntimeAuthContext(
                actor_id="op_1",
                issuer="agentlab_idp",
                audience="agentlab_mcp_gateway",
                customer_id="cust_alpha",
                product_id="portal_edu",
                environment="staging",
                permissions=frozenset({"bridge:read", "bridge:write"}),
                roles=frozenset({"operator"}),
                trace_id="trc_setup_bridge",
            )
            gw.register_server(
                op_auth,
                server_id="srv_pilot_bridge",
                display_name="Pilot Product Bridge",
                transport_type="rest",
                endpoint_url=f"{base_url}/v1/bridge",
                target_audience="agentlab_pilot_bridge",
                allowed_tenants=["cust_alpha"],
                allowed_products=["portal_edu"],
                allowed_tools=["get_entity_state", "get_milestone_dates", "list_pending_items", "apply_confirmed_batch_update"],
            )
            for tool, perms, roles in (
                ("get_entity_state", ("bridge:read",), ("end_user", "customer_admin", "operator")),
                ("get_milestone_dates", ("bridge:read",), ("end_user", "customer_admin", "operator")),
                ("list_pending_items", ("bridge:read",), ("end_user", "customer_admin", "operator")),
                ("apply_confirmed_batch_update", ("bridge:write",), ("customer_admin", "operator")),
            ):
                gw.register_capability(
                    op_auth,
                    server_id="srv_pilot_bridge",
                    tool_name=tool,
                    description=tool,
                    input_schema={"type": "object"},
                    required_permissions=perms,
                    allowed_roles=roles,
                )

            stu_auth = RuntimeAuthContext(
                actor_id="stu_1",
                issuer="agentlab_idp",
                audience="agentlab_mcp_gateway",
                customer_id="cust_alpha",
                product_id="portal_edu",
                environment="staging",
                permissions=frozenset({"bridge:read"}),
                roles=frozenset({"end_user"}),
                trace_id="trc_stu_read",
            )

            # 1. Read-only queries succeed through Gateway
            e_res = gw.invoke_capability(stu_auth, tool_name="get_entity_state", arguments={"entity_id": "ent_101"}).result
            self.assertEqual(e_res["status"], "active")
            self.assertEqual(e_res["summary_attributes"]["credits"], 18)

            m_res = gw.invoke_capability(stu_auth, tool_name="get_milestone_dates", arguments={"scope_id": "2026-S2"}).result
            self.assertEqual(len(m_res["milestones"]), 1)

            p_res = gw.invoke_capability(stu_auth, tool_name="list_pending_items", arguments={}).result
            self.assertEqual(p_res["total_count"], 1)

            # 2. Third-party entity access rejected for end_user
            with self.assertRaises(Exception):
                gw.invoke_capability(stu_auth, tool_name="get_entity_state", arguments={"entity_id": "ent_102"})

            # 3. Silent upstream schema drift rejected fail-closed (Edge Case 1)
            backend.inject_schema_drift(tenant_id="cust_alpha", product_id="portal_edu", entity_id="ent_101")
            with self.assertRaises(Exception):
                gw.invoke_capability(stu_auth, tool_name="get_entity_state", arguments={"entity_id": "ent_101"})
            backend._inject_drift_on.clear()

            # 4. Partial batch write failure under rollback_all compensates item #1 and restores original state (FR-003, SC-001)
            backend.inject_write_failure(tenant_id="cust_alpha", product_id="portal_edu", record_id="ent_102")
            admin_auth = RuntimeAuthContext(
                actor_id="admin_a",
                issuer="agentlab_idp",
                audience="agentlab_mcp_gateway",
                customer_id="cust_alpha",
                product_id="portal_edu",
                environment="staging",
                permissions=frozenset({"bridge:read", "bridge:write"}),
                roles=frozenset({"customer_admin"}),
                trace_id="trc_batch_rollback",
            )
            rb_receipt = gw.invoke_capability(
                admin_auth,
                tool_name="apply_confirmed_batch_update",
                arguments={
                    "preview_id": "prv_008_rb",
                    "preview_digest": "b" * 64,
                    "compensation_policy": "rollback_all",
                    "items": [
                        {"record_id": "ent_101", "updates": {"status": "graduated", "credits": 24}},
                        {"record_id": "ent_102", "updates": {"status": "active"}},
                    ],
                },
            ).result
            self.assertEqual(rb_receipt["overall_status"], "compensated")
            self.assertEqual([it["status"] for it in rb_receipt["items"]], ["compensated", "failed"])
            # Verify ent_101 was restored to original status="active", credits=18!
            restored = backend.fetch_entity_state(tenant_id="cust_alpha", product_id="portal_edu", entity_id="ent_101")
            self.assertEqual(restored["status"], "active")
            self.assertEqual(restored["summary_attributes"]["credits"], 18)

            # 5. itemized_reconcile keeps item #1 succeeded and records item #2 failed explicitly
            rec_receipt = gw.invoke_capability(
                admin_auth,
                tool_name="apply_confirmed_batch_update",
                arguments={
                    "preview_id": "prv_008_ir",
                    "preview_digest": "c" * 64,
                    "compensation_policy": "itemized_reconcile",
                    "items": [
                        {"record_id": "ent_101", "updates": {"status": "verified"}},
                        {"record_id": "ent_102", "updates": {"status": "active"}},
                    ],
                },
            ).result
            self.assertEqual(rec_receipt["overall_status"], "partial_reconciled")
            self.assertEqual([it["status"] for it in rec_receipt["items"]], ["succeeded", "failed"])

            # 6. PilotBridgeAssistedAdapter bridges AssistedOperationService cleanly
            assisted = PilotBridgeAssistedAdapter(bridge, compensation_policy="rollback_all")
            backend._fail_on_records.clear()
            ok_rec = assisted.apply_validated_batch(
                tenant_id="cust_alpha",
                product_id="portal_edu",
                workflow_name="bulk_update",
                rows=[{"record_id": "ent_102", "status": "approved"}],
                actor_id="admin_a",
                trace_id="trc_assisted_ok",
            )
            self.assertEqual(ok_rec["overall_status"], "succeeded")

            # 7. Missing or non-hex preview_digest & undeclared item properties MUST fail 400 BEFORE any backend mutation (T028)
            admin_bridge_tok = _BridgeTokenIssuer(secret).issue_downstream_token(
                caller=admin_auth,
                target_audience="agentlab_pilot_bridge",
                target_server_id="srv_pilot_bridge",
            )
            admin_hdrs = {"Authorization": f"Bearer {admin_bridge_tok}", "X-Trace-Id": "trc_invalid_digest"}
            before_state = backend.fetch_entity_state(tenant_id="cust_alpha", product_id="portal_edu", entity_id="ent_102")
            for bad_digest in ("", "Z" * 64, "short_digest"):
                st_bad, _, err_body = bridge_app.handle_request(
                    "POST",
                    "/v1/bridge/apply_confirmed_batch_update",
                    headers=admin_hdrs,
                    body={
                        "arguments": {
                            "preview_id": "prv_bad_digest",
                            "preview_digest": bad_digest,
                            "compensation_policy": "rollback_all",
                            "items": [{"record_id": "ent_102", "updates": {"status": "tampered"}}],
                        }
                    },
                )
                self.assertEqual(st_bad, 400)
                self.assertEqual(err_body["category"], "validation_error")

            st_extra, _, extra_body = bridge_app.handle_request(
                "POST",
                "/v1/bridge/apply_confirmed_batch_update",
                headers=admin_hdrs,
                body={
                    "arguments": {
                        "preview_id": "prv_extra_item",
                        "preview_digest": "d" * 64,
                        "compensation_policy": "rollback_all",
                        "items": [{"record_id": "ent_102", "updates": {"status": "tampered"}, "sql_override": "DROP TABLE"}],
                    }
                },
            )
            self.assertEqual(st_extra, 400)
            self.assertEqual(extra_body["category"], "validation_error")

            after_state = backend.fetch_entity_state(tenant_id="cust_alpha", product_id="portal_edu", entity_id="ent_102")
            self.assertEqual(after_state["status"], before_state["status"])
        finally:
            srv.shutdown()
            srv.server_close()


if __name__ == "__main__":
    unittest.main()
