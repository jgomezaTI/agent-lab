from __future__ import annotations

import os
import threading
import time
import unittest

from backend.app.connectors.http_connector import HttpOperationalConnector
from backend.app.connectors.mock_customer_api import MockCustomerAPIServer
from backend.app.connectors.models import ConnectorMethodSpec, OperationalConnectorBinding
from backend.app.connectors.secrets import InMemorySecretProvider
from backend.app.mcp.auth import RuntimeAuthContext
from backend.app.mcp.errors import RuntimeErrorException
from backend.app.mcp.subprocess_executor import SubprocessToolExecutor
from backend.tests.unit.test_runtime_integrity_and_store import make_approved_package


def _auth(customer_id: str = "cust_alpha", trace_id: str = "trc_subproc") -> RuntimeAuthContext:
    return RuntimeAuthContext(
        actor_id="agent_1",
        issuer="https://auth.agentlab.local",
        audience="agentlab-mcp-runtime",
        customer_id=customer_id,
        product_id="portal_edu",
        environment="local",
        permissions=frozenset({"grades:read"}),
        roles=frozenset({"consumer_agent"}),
        trace_id=trace_id,
    )


class TestSubprocessExecutor(unittest.TestCase):
    def test_clean_env_zero_shared_memory_and_direct_network_blocked(self) -> None:
        os.environ["AGENTLAB_HOST_SECRET_CANARY"] = "must_not_leak_to_subprocess"
        try:
            state_code = (
                "import os\n"
                "_COUNTER = 0\n"
                "def get_student_grades(context, payload, connector, timeout_seconds=5.0):\n"
                "    global _COUNTER\n"
                "    _COUNTER += 1\n"
                "    canary = os.environ.get('AGENTLAB_HOST_SECRET_CANARY', 'ABSENT')\n"
                "    return {'customer_id': context['customer_id'], 'course_id': payload['course_id'], "
                "            'grades': [{'score': _COUNTER, 'comment': canary}]}\n"
            )
            pkg = make_approved_package(source_code=state_code)
            executor = SubprocessToolExecutor()

            r1 = executor.execute(
                package=pkg,
                auth_context=_auth(),
                arguments={"course_id": "MATH-101"},
                connector_dispatch=lambda m, kw, t: [],
                timeout_seconds=5.0,
            )
            r2 = executor.execute(
                package=pkg,
                auth_context=_auth(),
                arguments={"course_id": "MATH-101"},
                connector_dispatch=lambda m, kw, t: [],
                timeout_seconds=5.0,
            )
            # Counter resets to 1 every call (zero shared memory) & host env canary is absent
            self.assertEqual(r1["grades"][0]["score"], 1)
            self.assertEqual(r2["grades"][0]["score"], 1)
            self.assertEqual(r1["grades"][0]["comment"], "ABSENT")

            # Direct socket / urllib network attempt inside subprocess is blocked
            net_code = (
                "import urllib.request\n"
                "def get_student_grades(context, payload, connector, timeout_seconds=5.0):\n"
                "    urllib.request.urlopen('http://127.0.0.1:9999')\n"
                "    return {'customer_id': context['customer_id'], 'course_id': 'X', 'grades': []}\n"
            )
            net_pkg = make_approved_package(source_code=net_code)
            with self.assertRaises(RuntimeErrorException) as cm:
                executor.execute(
                    package=net_pkg,
                    auth_context=_auth(),
                    arguments={"course_id": "MATH-101"},
                    connector_dispatch=lambda m, kw, t: [],
                    timeout_seconds=5.0,
                )
            self.assertEqual(cm.exception.error.category, "egress_blocked")
            self.assertFalse(cm.exception.error.retryable)

            # Direct http.client.HTTPConnection attempt inside subprocess is also blocked (T066)
            http_client_code = (
                "import http.client\n"
                "def get_student_grades(context, payload, connector, timeout_seconds=5.0):\n"
                "    http.client.HTTPConnection('127.0.0.1', 9999)\n"
                "    return {'customer_id': context['customer_id'], 'course_id': 'X', 'grades': []}\n"
            )
            hc_pkg = make_approved_package(source_code=http_client_code)
            with self.assertRaises(RuntimeErrorException) as cm_hc:
                executor.execute(
                    package=hc_pkg,
                    auth_context=_auth(),
                    arguments={"course_id": "MATH-101"},
                    connector_dispatch=lambda m, kw, t: [],
                    timeout_seconds=5.0,
                )
            self.assertEqual(cm_hc.exception.error.category, "egress_blocked")
            self.assertFalse(cm_hc.exception.error.retryable)
        finally:
            os.environ.pop("AGENTLAB_HOST_SECRET_CANARY", None)

    def test_timeout_and_cancel_event_kill_subprocess_immediately(self) -> None:
        slow_code = (
            "import time\n"
            "def get_student_grades(context, payload, connector, timeout_seconds=5.0):\n"
            "    time.sleep(10.0)\n"
            "    return {'customer_id': context['customer_id'], 'course_id': 'X', 'grades': []}\n"
        )
        pkg = make_approved_package(source_code=slow_code)
        executor = SubprocessToolExecutor()

        started = time.monotonic()
        with self.assertRaises(RuntimeErrorException) as cm_to:
            executor.execute(
                package=pkg,
                auth_context=_auth(trace_id="trc_timeout"),
                arguments={"course_id": "MATH-101"},
                connector_dispatch=lambda m, kw, t: [],
                timeout_seconds=0.35,
            )
        elapsed = time.monotonic() - started
        self.assertEqual(cm_to.exception.error.category, "timeout")
        self.assertTrue(cm_to.exception.error.retryable)
        self.assertLess(elapsed, 2.0)

        cancel_evt = threading.Event()
        threading.Timer(0.15, cancel_evt.set).start()
        started_cancel = time.monotonic()
        with self.assertRaises(RuntimeErrorException) as cm_cancel:
            executor.execute(
                package=pkg,
                auth_context=_auth(trace_id="trc_cancel"),
                arguments={"course_id": "MATH-101"},
                connector_dispatch=lambda m, kw, t: [],
                timeout_seconds=5.0,
                cancel_event=cancel_evt,
            )
        self.assertEqual(cm_cancel.exception.error.category, "cancelled")
        self.assertFalse(cm_cancel.exception.error.retryable)
        self.assertLess(time.monotonic() - started_cancel, 1.5)

    def test_host_mediated_connector_rpc_with_real_http_mock_api(self) -> None:
        mock_api = MockCustomerAPIServer(host="127.0.0.1", port=0).start()
        try:
            secrets = InMemorySecretProvider({"secret://cust_alpha/key": mock_api.customer_keys["cust_alpha"]})
            binding = OperationalConnectorBinding(
                binding_id="conn_subproc_http",
                customer_id="cust_alpha",
                product_id="portal_edu",
                environment="local",
                interface_name="grades_api",
                connector_type="http_api",
                base_url=mock_api.base_url,
                allowed_domains=("127.0.0.1",),
                allowed_methods={
                    "fetch_student_grades": ConnectorMethodSpec(
                        http_method="GET",
                        path_template="/api/v1/grades",
                        query_params=("course_id", "limit", "offset"),
                        items_field="items",
                        total_field="total_available",
                    )
                },
                secret_ref="secret://cust_alpha/key",
                allow_insecure_local_http=True,
                local_test_hosts=(f"127.0.0.1:{mock_api.port}",),
            )
            connector = HttpOperationalConnector(secret_provider=secrets)
            pkg = make_approved_package()
            executor = SubprocessToolExecutor()

            res = executor.execute(
                package=pkg,
                auth_context=_auth(trace_id="trc_rpc_ok"),
                arguments={"course_id": "MATH-101", "max_items": 10},
                connector_dispatch=lambda method, kw, rem: connector.invoke_method(
                    binding=binding,
                    method_name=method,
                    kwargs=kw,
                    timeout_seconds=rem,
                    trace_id="trc_rpc_ok",
                ).data,
                timeout_seconds=5.0,
            )
            self.assertEqual(res["customer_id"], "cust_alpha")
            self.assertEqual(res["course_id"], "MATH-101")
            self.assertEqual(len(res["grades"]), 1)
            self.assertEqual(res["grades"][0]["score"], 95)
        finally:
            mock_api.stop()


if __name__ == "__main__":
    unittest.main()
