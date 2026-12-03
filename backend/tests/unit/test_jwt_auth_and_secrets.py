from __future__ import annotations

import time
import unittest

from backend.app.connectors.http_connector import HttpOperationalConnector
from backend.app.connectors.mock_customer_api import MockCustomerAPIServer
from backend.app.connectors.models import ConnectorMethodSpec, OperationalConnectorBinding
from backend.app.connectors.secrets import (
    EnvSecretProvider,
    InMemorySecretProvider,
    SecretResolutionError,
    build_connector_auth_headers,
)
from backend.app.mcp.auth import JwtRuntimeTokenVerifier, issue_hs256_token
from backend.app.mcp.errors import RuntimeErrorException


class TestJwtAuthAndSecrets(unittest.TestCase):
    def setUp(self) -> None:
        self.secret = "unit-test-hs256-signing-secret"
        self.issuer = "https://auth.agentlab.local"
        self.audience = "agentlab-mcp-runtime"
        self.now = 1_800_000_000.0
        self.verifier = JwtRuntimeTokenVerifier(
            expected_audience=self.audience,
            issuer_secrets={self.issuer: self.secret},
            clock_skew_seconds=30,
            clock=lambda: self.now,
        )

    def _valid_token(self, **overrides) -> str:
        params = dict(
            secret=self.secret,
            issuer=self.issuer,
            audience=self.audience,
            subject="agent_consumer_1",
            customer_id="cust_alpha",
            product_id="portal_edu",
            environment="local",
            permissions=["grades:read"],
            roles=["consumer_agent"],
            exp=int(self.now) + 300,
            nbf=int(self.now) - 10,
        )
        params.update(overrides)
        return issue_hs256_token(**params)

    def test_valid_hs256_token_and_audience_list_succeed_without_storing_raw_token(self) -> None:
        tok = self._valid_token(audience=["other-service", self.audience])
        ctx = self.verifier.verify_headers(
            {"Authorization": f"Bearer {tok}", "X-Trace-Id": "trc_auth_ok", "X-Agent-Id": "support_bot"}
        )
        self.assertEqual(ctx.actor_id, "agent_consumer_1")
        self.assertEqual(ctx.audience, self.audience)
        self.assertEqual(ctx.customer_id, "cust_alpha")
        self.assertEqual(ctx.trace_id, "trc_auth_ok")
        self.assertEqual(ctx.agent_id, "support_bot")
        # Raw bearer token MUST never be retained on RuntimeAuthContext
        self.assertNotIn(tok, repr(ctx))
        self.assertFalse(hasattr(ctx, "raw_token"))

    def test_rejects_missing_wrong_audience_expired_nbf_alg_downgrade_and_bad_signature(self) -> None:
        # Missing header
        with self.assertRaises(RuntimeErrorException) as cm:
            self.verifier.verify_headers({})
        self.assertEqual(cm.exception.error.category, "authentication_failed")

        # Wrong audience
        bad_aud = self._valid_token(audience="other-mcp-runtime")
        with self.assertRaises(RuntimeErrorException) as cm:
            self.verifier.verify_headers({"Authorization": f"Bearer {bad_aud}"})
        self.assertEqual(cm.exception.error.category, "authentication_failed")

        # Expired within skew (25s past exp) -> ALLOWED
        within_skew = self._valid_token(exp=int(self.now) - 25)
        self.assertEqual(
            self.verifier.verify_headers({"Authorization": f"Bearer {within_skew}"}).actor_id,
            "agent_consumer_1",
        )

        # Expired beyond skew (35s past exp) -> REJECTED
        expired = self._valid_token(exp=int(self.now) - 35)
        with self.assertRaises(RuntimeErrorException) as cm:
            self.verifier.verify_headers({"Authorization": f"Bearer {expired}"})
        self.assertEqual(cm.exception.error.category, "authentication_failed")

        # Not before (nbf) beyond skew -> REJECTED
        future_nbf = self._valid_token(nbf=int(self.now) + 45)
        with self.assertRaises(RuntimeErrorException):
            self.verifier.verify_headers({"Authorization": f"Bearer {future_nbf}"})

        # Algorithm downgrade: alg=none
        none_alg = self._valid_token(alg="none")
        with self.assertRaises(RuntimeErrorException):
            self.verifier.verify_headers({"Authorization": f"Bearer {none_alg}"})

        # Algorithm confusion: alg=RS256
        rs_alg = self._valid_token(alg="RS256")
        with self.assertRaises(RuntimeErrorException):
            self.verifier.verify_headers({"Authorization": f"Bearer {rs_alg}"})

        # Invalid signature
        wrong_sig = self._valid_token(secret="wrong-secret")
        with self.assertRaises(RuntimeErrorException):
            self.verifier.verify_headers({"Authorization": f"Bearer {wrong_sig}"})

        # Untrusted issuer
        wrong_iss = self._valid_token(issuer="https://evil.idp.example")
        with self.assertRaises(RuntimeErrorException):
            self.verifier.verify_headers({"Authorization": f"Bearer {wrong_iss}"})

    def test_secret_providers_and_zero_caller_token_passthrough_sc003(self) -> None:
        env_provider = EnvSecretProvider(env={"AGENTLAB_SECRET_CUST_ALPHA_GRADES_KEY": "env_key_123"})
        self.assertEqual(env_provider.resolve("secret://cust_alpha/grades_key"), "env_key_123")
        with self.assertRaises(SecretResolutionError):
            env_provider.resolve("literal_not_a_secret_ref")

        mock_api = MockCustomerAPIServer(host="127.0.0.1", port=0).start()
        try:
            caller_jwt = self._valid_token(exp=int(time.time()) + 300)
            mem_secrets = InMemorySecretProvider(
                {"secret://cust_alpha/portal_edu/grades_api_key": mock_api.customer_keys["cust_alpha"]}
            )
            binding = OperationalConnectorBinding(
                binding_id="conn_alpha_test",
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
                        query_params=("course_id",),
                    )
                },
                secret_ref="secret://cust_alpha/portal_edu/grades_api_key",
                allow_insecure_local_http=True,
                local_test_hosts=(f"127.0.0.1:{mock_api.port}",),
            )
            hdrs = build_connector_auth_headers(binding, mem_secrets)
            self.assertEqual(hdrs, {"X-Connector-Api-Key": mock_api.customer_keys["cust_alpha"]})

            connector = HttpOperationalConnector(secret_provider=mem_secrets)
            resp = connector.invoke_method(
                binding=binding,
                method_name="fetch_student_grades",
                kwargs={"course_id": "MATH-101"},
                timeout_seconds=5.0,
                trace_id="trc_no_passthrough",
            )
            self.assertEqual(resp.status_code, 200)
            self.assertEqual(len(mock_api.received_requests), 1)
            sent_headers = mock_api.received_requests[0]["headers"]
            # Isolated customer credential delivered, ZERO caller Authorization/JWT forwarded!
            self.assertEqual(sent_headers.get("x-connector-api-key"), mock_api.customer_keys["cust_alpha"])
            self.assertNotIn("authorization", sent_headers)
            self.assertNotIn(caller_jwt, str(sent_headers))
        finally:
            mock_api.stop()


if __name__ == "__main__":
    unittest.main()
