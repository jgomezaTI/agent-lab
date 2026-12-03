from __future__ import annotations

import unittest

from backend.app.connectors.circuit_breaker import ConnectorCircuitBreaker
from backend.app.connectors.http_connector import HttpOperationalConnector
from backend.app.connectors.mock_customer_api import MockCustomerAPIServer
from backend.app.connectors.models import ConnectorMethodSpec, OperationalConnectorBinding
from backend.app.connectors.secrets import InMemorySecretProvider
from backend.app.connectors.ssrf_guard import EgressBlockedError, EgressPolicyGuard, SafeRedirectHandler
from backend.app.mcp.errors import RuntimeErrorException


def _prod_binding(allowed_domains: tuple[str, ...] = ("api.customer.example",)) -> OperationalConnectorBinding:
    return OperationalConnectorBinding(
        binding_id="conn_prod_alpha",
        customer_id="cust_alpha",
        product_id="portal_edu",
        environment="production",
        interface_name="grades_api",
        connector_type="http_api",
        base_url="https://api.customer.example",
        allowed_domains=allowed_domains,
        allowed_methods={
            "fetch_student_grades": ConnectorMethodSpec(http_method="GET", path_template="/api/v1/grades")
        },
        secret_ref="secret://cust_alpha/portal_edu/prod_key",
    )


class TestSsrfAndCircuitBreaker(unittest.TestCase):
    def test_ssrf_guard_blocks_schemes_private_loopback_metadata_and_unapproved_domains_sc010(self) -> None:
        guard = EgressPolicyGuard(dns_resolver=lambda host, port: ["93.184.216.34"])
        prod = _prod_binding()

        # Valid HTTPS public IP on allowlisted domain succeeds
        scheme, host, port = guard.validate_url("https://api.customer.example/api/v1/grades", prod)
        self.assertEqual((scheme, host, port), ("https", "api.customer.example", 443))

        # Disallowed schemes
        for bad_url in (
            "http://api.customer.example/api/v1/grades",
            "file:///etc/passwd",
            "ftp://api.customer.example/file",
            "gopher://api.customer.example/",
            "https://user:pass@api.customer.example/api/v1/grades",
            "https://evil.example/api/v1/grades",
        ):
            with self.assertRaises(EgressBlockedError, msg=f"Should have blocked {bad_url}"):
                guard.validate_url(bad_url, prod)

        # Private, loopback, link-local metadata, IPv6 loopback, and IPv4-mapped IPv6 targets
        for forbidden_ip in (
            "127.0.0.1",
            "10.0.0.15",
            "172.16.0.1",
            "192.168.1.5",
            "169.254.169.254",
            "::1",
            "::ffff:127.0.0.1",
            "fe80::1",
        ):
            rebind_guard = EgressPolicyGuard(dns_resolver=lambda host, port, ip=forbidden_ip: [ip])
            with self.assertRaises(EgressBlockedError, msg=f"Should block resolved IP {forbidden_ip}"):
                rebind_guard.validate_url("https://api.customer.example/api/v1/grades", prod)

        # Staging/production rejects allow_insecure_local_http & local_test_hosts at model level
        with self.assertRaises(ValueError):
            OperationalConnectorBinding(
                binding_id="conn_bad_prod",
                customer_id="cust_alpha",
                product_id="portal_edu",
                environment="production",
                interface_name="grades_api",
                connector_type="http_api",
                base_url="http://127.0.0.1:8080",
                allowed_domains=("127.0.0.1",),
                allowed_methods={"fetch": ConnectorMethodSpec(http_method="GET", path_template="/x")},
                secret_ref="secret://a/b",
                allow_insecure_local_http=True,
                local_test_hosts=("127.0.0.1:8080",),
            )

    def test_cross_domain_redirect_blocked_before_following_sc010(self) -> None:
        mock_api = MockCustomerAPIServer(host="127.0.0.1", port=0).start()
        try:
            secrets = InMemorySecretProvider({"secret://cust_alpha/key": mock_api.customer_keys["cust_alpha"]})
            binding = OperationalConnectorBinding(
                binding_id="conn_redir_test",
                customer_id="cust_alpha",
                product_id="portal_edu",
                environment="local",
                interface_name="grades_api",
                connector_type="http_api",
                base_url=mock_api.base_url,
                allowed_domains=("127.0.0.1",),
                allowed_methods={
                    "fetch_redirect": ConnectorMethodSpec(http_method="GET", path_template="/api/v1/redirect")
                },
                secret_ref="secret://cust_alpha/key",
                allow_insecure_local_http=True,
                local_test_hosts=(f"127.0.0.1:{mock_api.port}",),
            )
            connector = HttpOperationalConnector(secret_provider=secrets)
            with self.assertRaises(RuntimeErrorException) as cm:
                connector.invoke_method(
                    binding=binding,
                    method_name="fetch_redirect",
                    kwargs={},
                    timeout_seconds=5.0,
                    trace_id="trc_redirect_block",
                )
            self.assertEqual(cm.exception.error.category, "egress_blocked")
            self.assertFalse(cm.exception.error.retryable)
        finally:
            mock_api.stop()

    def test_safe_redirect_handler_blocks_unapproved_host_and_strips_auth_across_subdomains_t070(self) -> None:
        import urllib.request

        guard = EgressPolicyGuard(dns_resolver=lambda host, port: ["93.184.216.34"])
        binding = _prod_binding(allowed_domains=("*.customer.example",))
        handler = SafeRedirectHandler(guard=guard, binding=binding, max_redirects=2)

        req = urllib.request.Request(
            "https://api.customer.example/v1/grades",
            headers={"X-Connector-Api-Key": "secret_val"},
        )
        # Disallowed cross-domain redirect raises EgressBlockedError
        with self.assertRaises(EgressBlockedError):
            handler.redirect_request(req, None, 302, "Found", {}, "https://evil.other.example/steal")

        # Allowed subdomain redirect succeeds and strips sensitive auth header across hosts
        handler2 = SafeRedirectHandler(guard=guard, binding=binding, max_redirects=2)
        next_req = handler2.redirect_request(req, None, 302, "Found", {}, "https://v2.customer.example/v2/grades")
        self.assertIsNotNone(next_req)
        assert next_req is not None
        self.assertEqual(next_req.full_url, "https://v2.customer.example/v2/grades")
        self.assertFalse(next_req.has_header("X-connector-api-key"))

    def test_circuit_breaker_three_state_lifecycle(self) -> None:
        now = [100.0]
        cb = ConnectorCircuitBreaker(clock=lambda: now[0])
        key = ("cust_alpha", "portal_edu", "local", "conn_1")

        # 4 failures keep circuit closed
        for _ in range(4):
            self.assertIsNone(cb.before_call(key, cooldown_seconds=30.0))
            state = cb.record_failure(key, failure_threshold=5)
            self.assertEqual(state, "closed")

        # 5th consecutive failure trips circuit open
        self.assertIsNone(cb.before_call(key, cooldown_seconds=30.0))
        state = cb.record_failure(key, failure_threshold=5)
        self.assertEqual(state, "open")

        # Immediate rejection during cooldown with retry_after_seconds
        now[0] = 110.0
        retry_after = cb.before_call(key, cooldown_seconds=30.0)
        self.assertIsNotNone(retry_after)
        assert retry_after is not None
        self.assertAlmostEqual(retry_after, 20.0, places=2)

        # After cooldown elapses -> single half_open probe allowed, concurrent caller rejected
        now[0] = 131.0
        self.assertIsNone(cb.before_call(key, cooldown_seconds=30.0))
        self.assertEqual(cb.get_state(key), "half_open")
        self.assertIsNotNone(cb.before_call(key, cooldown_seconds=30.0))

        # Probe failure immediately re-opens circuit
        self.assertEqual(cb.record_failure(key, failure_threshold=5), "open")
        now[0] = 162.0
        self.assertIsNone(cb.before_call(key, cooldown_seconds=30.0))
        self.assertEqual(cb.get_state(key), "half_open")

        # Probe success closes circuit and resets failure counter
        cb.record_success(key)
        self.assertEqual(cb.get_state(key), "closed")
        self.assertIsNone(cb.before_call(key, cooldown_seconds=30.0))


if __name__ == "__main__":
    unittest.main()
