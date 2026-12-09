from __future__ import annotations

import hashlib
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import threading
import unittest
import urllib.parse

from backend.app.mcp.auth import RuntimeAuthContext
from backend.app.pilot_bridge.mas_adapters import (
    MoodleClientAdminBackend,
    TicketeraPilotBackend,
    sign_ticketera_widget_request,
)
from backend.app.pilot_bridge.models import BatchWriteItem, state_digest
from backend.app.pilot_bridge.service import PilotProductBridgeService


def _admin_auth(product_id: str) -> RuntimeAuthContext:
    return RuntimeAuthContext(
        actor_id="adm_mas_01",
        issuer="agentlab_idp",
        audience="agentlab_pilot_bridge",
        customer_id="cust_mas",
        product_id=product_id,
        environment="staging",
        permissions=frozenset({"bridge:read", "bridge:write"}),
        roles=frozenset({"customer_admin"}),
        trace_id=f"trc_mas_{product_id}",
    )


class TestMasProductAdapters(unittest.TestCase):
    def test_moodle_client_admin_backend_ws_protocol_and_rollback(self) -> None:
        with self.assertRaises(ValueError):
            MoodleClientAdminBackend(base_url="http://moodle.insecure", wstoken="tok", production_mode=True)

        ws_calls: list[dict[str, str]] = []

        class _StubMoodleHandler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args) -> None:  # noqa: A003
                return

            def do_POST(self) -> None:  # noqa: N802
                length = int(self.headers.get("Content-Length") or 0)
                raw = self.rfile.read(length).decode("utf-8")
                params = {k: v[0] for k, v in urllib.parse.parse_qs(raw).items()}
                ws_calls.append(params)
                fn = params.get("wsfunction")
                if params.get("wstoken") != "moodle-ws-secret":
                    payload = {"exception": "moodle_exception", "errorcode": "invalidtoken", "message": "Invalid token"}
                elif fn == "local_masclientadmin_get_progress_state":
                    payload = {
                        "context": {"type": params["type"], "id": int(params["id"]), "name": "Induccion Seguridad"},
                        "summary": {"participants": 25, "averageprogress": 82.5, "counts": {"aprobado": 20, "pendiente": 5}},
                        "rows": [
                            {
                                "userid": 101,
                                "name": "Ana",
                                "email": "ana@mas.cl",
                                "groupid": 7,
                                "enrollmentdate": "2026-12-01",
                                "progressdisplay": "40%",
                                "status": "pendiente",
                            }
                        ],
                    }
                elif fn == "local_masclientadmin_get_enrollment_batches":
                    payload = {
                        "batches": [
                            {"id": 9, "reference": "Lote Q4", "due_at": "2026-12-30T23:59:00Z", "status": "open"}
                        ]
                    }
                elif fn == "local_masclientadmin_set_supervisor_designation":
                    if params.get("userid") == "999":
                        payload = {"exception": "dml_missing_record_exception", "errorcode": "invaliduser", "message": "User not found"}
                    else:
                        payload = {"ok": True}
                else:
                    payload = {"exception": "invalid_function"}

                out = json.dumps(payload).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(out)))
                self.end_headers()
                self.wfile.write(out)

        srv = ThreadingHTTPServer(("127.0.0.1", 0), _StubMoodleHandler)
        port = srv.server_address[1]
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            backend = MoodleClientAdminBackend(
                base_url=f"http://127.0.0.1:{port}",
                wstoken="moodle-ws-secret",
                production_mode=False,
            )
            bridge = PilotProductBridgeService(backend=backend)
            auth = _admin_auth("masclientadmin")

            state = bridge.get_entity_state(auth, entity_id="course:42")
            self.assertEqual(state.entity_id, "course:42")
            self.assertEqual(state.summary_attributes["participants"], 25)

            milestones = bridge.get_milestone_dates(auth, scope_id="course:42")
            self.assertEqual(len(milestones.milestones), 1)
            self.assertEqual(milestones.milestones[0]["label"], "Lote Q4")

            pending = bridge.list_pending_items(auth, target_actor_id="101")
            self.assertEqual(len(pending.items), 1)

            # Batch update where item #2 fails in Moodle -> item #1 MUST compensate cleanly (issupervisor=0)
            items = [
                BatchWriteItem(record_id="101", updates={"issupervisor": 1, "previous_issupervisor": 0}),
                BatchWriteItem(record_id="999", updates={"issupervisor": 1, "previous_issupervisor": 0}),
            ]
            digest = state_digest({"moodle_batch": 1})
            receipt = bridge.apply_confirmed_batch_update(
                auth,
                preview_id="prv_moodle_01",
                preview_digest=digest,
                compensation_policy="rollback_all",
                items=items,
            )
            self.assertEqual(receipt.overall_status, "compensated")
            self.assertEqual([i.status for i in receipt.items], ["compensated", "failed"])
            # Last call must be the rollback setting userid=101 back to issupervisor=0
            self.assertEqual(ws_calls[-1]["wsfunction"], "local_masclientadmin_set_supervisor_designation")
            self.assertEqual(ws_calls[-1]["userid"], "101")
            self.assertEqual(ws_calls[-1]["issupervisor"], "0")
        finally:
            srv.shutdown()
            srv.server_close()

    def test_ticketera_pilot_backend_hmac_intake_and_reverse_compensation(self) -> None:
        with self.assertRaises(ValueError):
            TicketeraPilotBackend(base_url="http://ticketera.insecure", production_mode=True)

        widget_secret = "ticketera-hmac-secret-008"
        reversed_ids: list[str] = []

        class _StubTicketeraHandler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args) -> None:  # noqa: A003
                return

            def do_GET(self) -> None:  # noqa: N802
                if self.path.startswith("/api/jira/issues/MAS-101"):
                    payload = {"key": "MAS-101", "status": "In Progress", "summary": "Error acceso Moodle", "priority": "High", "requester_id": "usr_7"}
                    status = 200
                elif self.path.startswith("/api/jira/issues"):
                    payload = {"issues": [{"key": "MAS-101", "status": "In Progress", "summary": "Error acceso Moodle", "sla_due_at": "2026-12-15T18:00:00Z", "requester_id": "usr_7"}]}
                    status = 200
                else:
                    payload = {"error": "not_found"}
                    status = 404
                out = json.dumps(payload).encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(out)))
                self.end_headers()
                self.wfile.write(out)

            def do_POST(self) -> None:  # noqa: N802
                length = int(self.headers.get("Content-Length") or 0)
                body_text = self.rfile.read(length).decode("utf-8")

                if self.path == "/api/intake/requests":
                    ts = self.headers.get("X-Widget-Timestamp", "")
                    nonce = self.headers.get("X-Widget-Nonce", "")
                    provided = self.headers.get("X-Widget-Signature", "")
                    canonical = ".".join((ts, nonce, "POST", self.path, body_text))
                    expected = "sha256=" + hmac.new(widget_secret.encode("utf-8"), canonical.encode("utf-8"), hashlib.sha256).hexdigest()
                    if not hmac.compare_digest(expected, provided):
                        self.send_response(403)
                        self.end_headers()
                        return
                    payload = {"request_id": "req_pub_001", "status": "received", "deduplicated": False}
                    status = 202
                elif self.path == "/api/hour-packages/pkg_1/work-records":
                    payload = {"id": "wr_501"}
                    status = 201
                elif self.path == "/api/hour-packages/pkg_fail/work-records":
                    self.send_response(500)
                    self.end_headers()
                    return
                elif self.path == "/api/hour-work-records/wr_501/reverse":
                    reversed_ids.append("wr_501")
                    payload = {"reversed": True}
                    status = 200
                else:
                    payload = {"error": "not_found"}
                    status = 404

                out = json.dumps(payload).encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(out)))
                self.end_headers()
                self.wfile.write(out)

        srv = ThreadingHTTPServer(("127.0.0.1", 0), _StubTicketeraHandler)
        port = srv.server_address[1]
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            # Verify standalone canonical signer format
            hdrs = sign_ticketera_widget_request(
                method="POST",
                request_uri="/api/intake/requests",
                body_text='{"summary":"test"}',
                widget_key="sgd_widget",
                signing_secret=widget_secret,
                idempotency_key="idem_1",
                timestamp=1700000000,
                nonce="n1",
            )
            self.assertTrue(hdrs["X-Widget-Signature"].startswith("sha256="))

            backend = TicketeraPilotBackend(
                base_url=f"http://127.0.0.1:{port}",
                bearer_token="ticketera-m2m-token",
                widget_key="sgd_widget",
                widget_signing_secret=widget_secret,
                production_mode=False,
            )
            bridge = PilotProductBridgeService(backend=backend)
            auth = _admin_auth("mas_ticketera")

            issue = bridge.get_entity_state(auth, entity_id="MAS-101")
            self.assertEqual(issue.entity_id, "MAS-101")
            self.assertEqual(issue.status, "In Progress")

            intake_res = backend.submit_signed_intake(
                module_key="sgd",
                request_type_key="soporte",
                summary="Consulta evaluacion",
                description="Detalle",
                requester={"name": "Ana", "email": "ana@mas.cl", "external_id": "usr_7"},
                idempotency_key="idem_tick_001",
            )
            self.assertEqual(intake_res["request_id"], "req_pub_001")

            # Confirmed batch update with partial failure triggers POST /api/hour-work-records/wr_501/reverse
            items = [
                BatchWriteItem(record_id="pkg_1", updates={"hours": 2.0, "summary": "Soporte piloto"}),
                BatchWriteItem(record_id="pkg_fail", updates={"hours": 1.0, "summary": "Falla simulada"}),
            ]
            receipt = bridge.apply_confirmed_batch_update(
                auth,
                preview_id="prv_tick_01",
                preview_digest=state_digest({"tick": 1}),
                compensation_policy="rollback_all",
                items=items,
            )
            self.assertEqual(receipt.overall_status, "compensated")
            self.assertEqual(reversed_ids, ["wr_501"])
        finally:
            srv.shutdown()
            srv.server_close()


if __name__ == "__main__":
    unittest.main()
