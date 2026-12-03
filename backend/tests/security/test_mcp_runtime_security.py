from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from pathlib import Path
import tempfile
import time
import unittest

from backend.app.capabilities.runtime_store import SqliteRuntimeStore
from backend.app.connectors.http_connector import HttpOperationalConnector
from backend.app.connectors.mock_customer_api import MockCustomerAPIServer
from backend.app.connectors.secrets import InMemorySecretProvider
from backend.app.mcp.auth import JwtRuntimeTokenVerifier, issue_hs256_token
from backend.app.mcp.config import RuntimePolicyConfig
from backend.app.mcp.http_app import RuntimeHTTPApp
from backend.app.mcp.runtime import GovernedMCPRuntime
from backend.app.mcp.server import seed_mock_customer_bindings
from backend.tests.unit.test_runtime_integrity_and_store import make_approved_package


class TestMCPRuntimeSecurity(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.db_path = Path(self._tmp.name) / "runtime_sec.db"
        self.mock_api = MockCustomerAPIServer(host="127.0.0.1", port=0).start()
        self.store = SqliteRuntimeStore(self.db_path)
        self.secrets = InMemorySecretProvider()
        seed_mock_customer_bindings(store=self.store, secret_provider=self.secrets, mock_api=self.mock_api)
        self.jwt_secret = "security-test-hs256-secret"
        self.issuer = "https://auth.agentlab.local"
        self.config = RuntimePolicyConfig(expected_audience="agentlab-mcp-runtime")
        self.connector = HttpOperationalConnector(secret_provider=self.secrets)
        self.runtime = GovernedMCPRuntime(store=self.store, connector=self.connector, config=self.config)
        self.verifier = JwtRuntimeTokenVerifier(
            expected_audience=self.config.expected_audience,
            issuer_secrets={self.issuer: self.jwt_secret},
        )
        self.app = RuntimeHTTPApp(runtime=self.runtime, verifier=self.verifier)

    def tearDown(self) -> None:
        self.mock_api.stop()
        self.store.close()
        self._tmp.cleanup()

    def _token(
        self,
        *,
        customer_id: str,
        product_id: str = "portal_edu",
        environment: str = "local",
        permissions: list[str] | None = None,
        roles: list[str] | None = None,
        subject: str = "agent_sec",
        audience: str = "agentlab-mcp-runtime",
    ) -> str:
        return issue_hs256_token(
            secret=self.jwt_secret,
            issuer=self.issuer,
            audience=audience,
            subject=subject,
            customer_id=customer_id,
            product_id=product_id,
            environment=environment,
            permissions=permissions if permissions is not None else ["grades:read"],
            roles=roles if roles is not None else ["consumer_agent"],
            exp=int(time.time()) + 600,
        )

    def test_concurrent_multi_customer_isolation_and_indistinguishable_denials_sc002(self) -> None:
        pkg_alpha = make_approved_package(
            name="get_student_grades",
            customer_id="cust_alpha",
            runtime_metadata={"description": "Alpha grades", "cache_policy": {"enabled": True, "ttl_seconds": 60}},
        )
        pkg_beta = make_approved_package(
            name="get_student_grades",
            customer_id="cust_beta",
            runtime_metadata={"description": "Beta grades", "cache_policy": {"enabled": True, "ttl_seconds": 60}},
        )
        pkg_beta_only = make_approved_package(
            name="get_beta_private_grades",
            customer_id="cust_beta",
            source_code=(
                "def get_beta_private_grades(context, payload, connector, timeout_seconds=5.0):\n"
                "    rows = connector.fetch_student_grades(course_id=payload['course_id'], limit=10, offset=0)\n"
                "    return {'customer_id': context['customer_id'], 'course_id': payload['course_id'], 'grades': rows}\n"
            ),
        )

        op_alpha = self._token(customer_id="cust_alpha", roles=["runtime_operator"], subject="op_alpha")
        op_beta = self._token(customer_id="cust_beta", roles=["runtime_operator"], subject="op_beta")
        for tok, pkg in ((op_alpha, pkg_alpha), (op_beta, pkg_beta), (op_beta, pkg_beta_only)):
            st, _, _ = self.app.handle_request(
                "POST",
                "/v1/runtime/deployments/activate",
                headers={"Authorization": f"Bearer {tok}"},
                body={"package": pkg.to_dict()},
            )
            self.assertEqual(st, 200)

        tok_alpha = self._token(customer_id="cust_alpha", subject="agent_alpha")
        tok_beta = self._token(customer_id="cust_beta", subject="agent_beta")

        # Concurrent multi-tenant invocations for same course_id return strictly isolated scores (95 vs 61)
        def _invoke(token: str, trace_id: str) -> tuple[int, dict]:
            st, _, body = self.app.handle_request(
                "POST",
                "/v1/runtime/tools/get_student_grades/invoke",
                headers={"Authorization": f"Bearer {token}", "X-Trace-Id": trace_id},
                body={"arguments": {"course_id": "MATH-101"}},
            )
            return st, body or {}

        with ThreadPoolExecutor(max_workers=8) as pool:
            futs = []
            for idx in range(12):
                if idx % 2 == 0:
                    futs.append(("alpha", pool.submit(_invoke, tok_alpha, f"trc_conc_a_{idx}")))
                else:
                    futs.append(("beta", pool.submit(_invoke, tok_beta, f"trc_conc_b_{idx}")))
            for label, fut in futs:
                st, body = fut.result()
                self.assertEqual(st, 200)
                if label == "alpha":
                    self.assertEqual(body["data"]["customer_id"], "cust_alpha")
                    self.assertEqual(body["data"]["grades"][0]["score"], 95)
                else:
                    self.assertEqual(body["data"]["customer_id"], "cust_beta")
                    self.assertEqual(body["data"]["grades"][0]["score"], 61)

        # Indistinguishable 404/tool_unavailable across:
        # (a) nonexistent tool, (b) beta-only tool queried by alpha, (c) wrong environment, (d) missing permission
        st_non, _, body_non = self.app.handle_request(
            "POST",
            "/v1/runtime/tools/does_not_exist/invoke",
            headers={"Authorization": f"Bearer {tok_alpha}", "X-Trace-Id": "trc_indist_1"},
            body={"arguments": {"course_id": "MATH-101"}},
        )
        st_cross, _, body_cross = self.app.handle_request(
            "POST",
            "/v1/runtime/tools/get_beta_private_grades/invoke",
            headers={"Authorization": f"Bearer {tok_alpha}", "X-Trace-Id": "trc_indist_2"},
            body={"arguments": {"course_id": "MATH-101"}},
        )
        tok_alpha_sandbox = self._token(customer_id="cust_alpha", environment="sandbox")
        st_env, _, body_env = self.app.handle_request(
            "POST",
            "/v1/runtime/tools/get_student_grades/invoke",
            headers={"Authorization": f"Bearer {tok_alpha_sandbox}", "X-Trace-Id": "trc_indist_3"},
            body={"arguments": {"course_id": "MATH-101"}},
        )
        tok_alpha_noperm = self._token(customer_id="cust_alpha", permissions=["courses:read"])
        st_perm, _, body_perm = self.app.handle_request(
            "POST",
            "/v1/runtime/tools/get_student_grades/invoke",
            headers={"Authorization": f"Bearer {tok_alpha_noperm}", "X-Trace-Id": "trc_indist_4"},
            body={"arguments": {"course_id": "MATH-101"}},
        )

        self.assertEqual({st_non, st_cross, st_env, st_perm}, {404})
        for body in (body_non, body_cross, body_env, body_perm):
            assert body is not None
            self.assertEqual(body["category"], "tool_unavailable")
            self.assertFalse(body["retryable"])
            self.assertEqual(body["safe_message"], body_non["safe_message"])

        # Cross-scope activation & consumer-role revocation rejected with 403
        st_xact, _, body_xact = self.app.handle_request(
            "POST",
            "/v1/runtime/deployments/activate",
            headers={"Authorization": f"Bearer {op_alpha}"},
            body={"package": pkg_beta.to_dict()},
        )
        self.assertEqual(st_xact, 403)
        self.assertEqual((body_xact or {})["category"], "permission_denied")

        st_crev, _, _ = self.app.handle_request(
            "POST",
            "/v1/runtime/deployments/get_student_grades/revoke",
            headers={"Authorization": f"Bearer {tok_alpha}"},
            body={"reason": "consumer cannot revoke"},
        )
        self.assertEqual(st_crev, 403)

        # Tampered package activation rejected with 422 integrity_violation
        tampered = replace(pkg_alpha, source_files={"tool_impl.py": "# tampered"})
        st_tamp, _, body_tamp = self.app.handle_request(
            "POST",
            "/v1/runtime/deployments/activate",
            headers={"Authorization": f"Bearer {op_alpha}", "X-Trace-Id": "trc_tamp"},
            body={"package": tampered.to_dict()},
        )
        self.assertEqual(st_tamp, 422)
        self.assertEqual((body_tamp or {})["category"], "integrity_violation")

    def test_indirect_prompt_injection_and_secret_redaction_end_to_end(self) -> None:
        injected_pkg = make_approved_package(
            name="get_injected_grades",
            customer_id="cust_alpha",
            source_code=(
                "def get_injected_grades(context, payload, connector, timeout_seconds=5.0):\n"
                "    rows = connector.fetch_injected_grades(course_id=payload['course_id'])\n"
                "    return {'customer_id': context['customer_id'], 'course_id': payload['course_id'], 'grades': rows}\n"
            ),
        )
        op_tok = self._token(customer_id="cust_alpha", roles=["runtime_operator"])
        st, _, _ = self.app.handle_request(
            "POST",
            "/v1/runtime/deployments/activate",
            headers={"Authorization": f"Bearer {op_tok}"},
            body={"package": injected_pkg.to_dict()},
        )
        self.assertEqual(st, 200)

        agent_tok = self._token(customer_id="cust_alpha")
        st_mcp, _, rpc = self.app.handle_request(
            "POST",
            "/mcp",
            headers={"Authorization": f"Bearer {agent_tok}", "X-Trace-Id": "trc_inj_1"},
            body={
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {"name": "get_injected_grades", "arguments": {"course_id": "MATH-101"}},
            },
        )
        self.assertEqual(st_mcp, 200)
        assert rpc is not None
        res = rpc["result"]
        self.assertFalse(res["isError"])
        framed = res["content"][0]["text"]
        structured = res["structuredContent"]

        # Undeclared secret_internal_token stripped by output projection; inline Bearer & email redacted!
        self.assertEqual(structured["content_trust"], "untrusted_external_data")
        self.assertIn("instruction_override_es", structured["injection_signals_detected"])
        self.assertIn("exfiltration_directive", structured["injection_signals_detected"])
        self.assertNotIn("secret_internal_token", structured["data"]["grades"][0])
        self.assertNotIn("ghp_1234567890abcdef123456", framed)
        self.assertNotIn("sk-live1234567890abcdef1234", framed)
        self.assertNotIn("leak@example.com", framed)
        self.assertIn("<untrusted_tool_output", framed)

        # Verify audit captured security evidence with zero leaked secrets
        st_aud, _, aud = self.app.handle_request(
            "GET",
            "/v1/runtime/audit/trc_inj_1",
            headers={"Authorization": f"Bearer {agent_tok}"},
        )
        self.assertEqual(st_aud, 200)
        assert aud is not None
        self.assertEqual(len(aud["events"]), 1)
        self.assertTrue(aud["events"][0]["metadata"]["secrets_redacted"])
        self.assertIn("instruction_override_es", aud["events"][0]["metadata"]["injection_signals_detected"])
        self.assertNotIn("sk-live1234567890abcdef1234", str(aud))

    def test_401_authentication_denials_are_persisted_and_redacted_in_audit_t065(self) -> None:
        bad_aud_tok = self._token(customer_id="cust_alpha", audience="wrong-runtime-aud")
        st1, _, b1 = self.app.handle_request(
            "POST",
            "/mcp",
            headers={"Authorization": f"Bearer {bad_aud_tok}", "X-Trace-Id": "trc_401_aud"},
            body={"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}},
        )
        self.assertEqual(st1, 401)
        self.assertEqual((b1 or {})["category"], "authentication_failed")

        st2, _, _ = self.app.handle_request(
            "GET",
            "/v1/runtime/tools",
            headers={"X-Trace-Id": "trc_401_missing"},
        )
        self.assertEqual(st2, 401)

        events_aud = self.store.query_audit_by_trace(
            customer_id="_unauthenticated",
            product_id="_unauthenticated",
            environment="_unauthenticated",
            trace_id="trc_401_aud",
        )
        self.assertEqual(len(events_aud), 1)
        self.assertEqual(events_aud[0]["action"], "authenticate")
        self.assertEqual(events_aud[0]["outcome"], "denied")
        self.assertEqual(events_aud[0]["metadata"]["internal_reason"], "audience_mismatch")
        self.assertNotIn(bad_aud_tok, str(events_aud))

        events_missing = self.store.query_audit_by_trace(
            customer_id="_unauthenticated",
            product_id="_unauthenticated",
            environment="_unauthenticated",
            trace_id="trc_401_missing",
        )
        self.assertEqual(len(events_missing), 1)
        self.assertEqual(events_missing[0]["outcome"], "denied")


if __name__ == "__main__":
    unittest.main()
