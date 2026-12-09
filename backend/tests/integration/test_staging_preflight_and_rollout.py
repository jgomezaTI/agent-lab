from __future__ import annotations

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import tempfile
import threading
import unittest

from backend.app.evals.live_benchmark import MultiModelBenchmarkRunner
from deploy.staging_preflight import (
    _effective_env,
    build_live_benchmark_profiles,
    build_pilot_bridge_staging_app,
    main as preflight_main,
    parse_env_file,
    run_readiness_check,
    validate_staging_env,
)

REPO_ROOT = Path(__file__).resolve().parents[3]
STAGING_ENV_EXAMPLE = REPO_ROOT / "deploy" / "staging.env.example"
STAGING_COMPOSE = REPO_ROOT / "deploy" / "docker-compose.staging.yml"
STAGING_NETPOL = REPO_ROOT / "deploy" / "network-policies.staging.yaml"
STAGING_READINESS_MANIFEST = REPO_ROOT / "configs" / "readiness" / "pilot-staging.readiness.json"
STAGING_GUIDE = REPO_ROOT / "docs" / "production-readiness" / "staging-rollout-guide.md"


class TestStagingPreflightAndRollout(unittest.TestCase):
    def test_staging_deployment_artifacts_and_env_template_exist_and_fail_closed_in_live_mode(self) -> None:
        for artifact in (STAGING_ENV_EXAMPLE, STAGING_COMPOSE, STAGING_NETPOL, STAGING_READINESS_MANIFEST, STAGING_GUIDE):
            self.assertTrue(artifact.exists(), msg=f"Missing staging rollout artifact: {artifact}")

        compose_txt = STAGING_COMPOSE.read_text(encoding="utf-8")
        netpol_txt = STAGING_NETPOL.read_text(encoding="utf-8")
        self.assertIn("pilot-product-bridge:", compose_txt)
        self.assertIn('entrypoint: ["python3", "-m", "deploy.staging_preflight"]', compose_txt)
        self.assertIn("AGENTLAB_PRODUCTION_MODE: \"true\"", compose_txt)
        self.assertIn("isolate-pilot-product-bridge-ingress", netpol_txt)

        # Template contains placeholders, so live validation MUST block fail-closed while offline passes
        template_env = parse_env_file(STAGING_ENV_EXAMPLE)
        offline_res = validate_staging_env(template_env, mode="offline")
        self.assertTrue(offline_res["passed"], msg=f"Offline env check failed: {offline_res}")

        live_bad = validate_staging_env(template_env, mode="live")
        self.assertFalse(live_bad["passed"])
        self.assertGreaterEqual(len(live_bad["errors"]), 1)

        # Populated valid HTTPS + real secret values pass live staging validation
        valid_live = dict(template_env)
        for key in (
            "AGENTLAB_GATEWAY_SIGNING_KEY",
            "AGENTLAB_S3_ACCESS_KEY",
            "AGENTLAB_S3_SECRET_KEY",
            "AGENTLAB_VAULT_TOKEN",
            "AGENTLAB_SLACK_SIGNING_SECRET",
            "AGENTLAB_SIEM_BEARER_TOKEN",
            "AGENTLAB_PILOT_STAGING_API_KEY",
            "AGENTLAB_LLM_API_KEY",
        ):
            valid_live[key] = "real-staging-secret-value-008"
        valid_live["AGENTLAB_PG_DSN"] = "postgresql://stg:secret@pg.internal:5432/agentlab?sslmode=require"
        live_ok = validate_staging_env(valid_live, mode="live")
        self.assertTrue(live_ok["passed"], msg=f"Expected valid live env to pass: {live_ok}")

        # Plaintext HTTP URL, missing LiteLLM key, or EU->US residency violation MUST be blocked fail-closed
        bad_http = dict(valid_live, AGENTLAB_PILOT_STAGING_URL="http://insecure-staging.internal")
        self.assertFalse(validate_staging_env(bad_http, mode="live")["passed"])

        bad_litellm_http = dict(valid_live, AGENTLAB_LLM_BASE_URL="http://litellm.insecure.internal/v1")
        self.assertFalse(validate_staging_env(bad_litellm_http, mode="live")["passed"])

        bad_litellm_key = dict(valid_live, AGENTLAB_LLM_API_KEY="")
        self.assertFalse(validate_staging_env(bad_litellm_key, mode="live")["passed"])

        bad_residency = dict(valid_live, AGENTLAB_COUNTRY_CODE="EU", AGENTLAB_LLM_PROVIDER_REGION="us")
        self.assertFalse(validate_staging_env(bad_residency, mode="live")["passed"])

    def test_pilot_bridge_staging_app_probes_and_tls_guard(self) -> None:
        dry_app = build_pilot_bridge_staging_app({"AGENTLAB_STAGING_DRY_RUN": "true"})
        st_live, _, live_body = dry_app.handle_request("GET", "/health/live")
        st_ready, _, ready_body = dry_app.handle_request("GET", "/health/ready")
        st_met, _, met_body = dry_app.handle_request("GET", "/metrics?format=json")
        self.assertEqual((st_live, st_ready, st_met), (200, 200, 200))
        self.assertEqual(live_body["status"], "alive")
        self.assertEqual(ready_body["status"], "ready")
        self.assertEqual(met_body["service"], "pilot-product-bridge")

        # Non-dry-run with production_mode=true rejects plaintext http:// staging backend
        with self.assertRaises(ValueError):
            build_pilot_bridge_staging_app(
                {
                    "AGENTLAB_PRODUCTION_MODE": "true",
                    "AGENTLAB_STAGING_DRY_RUN": "false",
                    "AGENTLAB_PILOT_STAGING_URL": "http://plaintext.internal",
                    "AGENTLAB_PILOT_STAGING_API_KEY": "real-api-key",
                    "AGENTLAB_GATEWAY_SIGNING_KEY": "real-signing-key",
                }
            )

    def test_staging_readiness_manifest_and_cli_modes(self) -> None:
        gate_res = run_readiness_check(STAGING_READINESS_MANIFEST)
        self.assertTrue(gate_res["passed"], msg=f"Staging readiness manifest failed gate: {gate_res}")

        rc_ready = preflight_main(["--check-readiness", "--manifest", str(STAGING_READINESS_MANIFEST)])
        self.assertEqual(rc_ready, 0)

        with tempfile.TemporaryDirectory(prefix="agentlab_staging_cli_") as tmp_dir:
            out_md = Path(tmp_dir) / "bmk.md"
            rc_bmk = preflight_main(["--run-benchmark", "--output", str(out_md), "--budget", "2.0"])
            self.assertEqual(rc_bmk, 0)
            self.assertTrue(out_md.exists())

        # Live profile builder requires env keys and builds 2+ profiles cleanly
        profiles = build_live_benchmark_profiles(
            {
                "AGENTLAB_LLM_PROVIDER_REGION": "us",
                "AGENTLAB_OPENAI_API_KEY": "sk-test-key",
                "AGENTLAB_GEMINI_API_KEY": "gem-test-key",
            }
        )
        self.assertGreaterEqual(len(profiles), 2)
        self.assertEqual({p.provider for p in profiles}, {"openai", "gemini"})

        # Explicit --env-file values MUST override stale ambient shell exports
        with tempfile.TemporaryDirectory(prefix="agentlab_env_prec_") as tmp_dir:
            env_path = Path(tmp_dir) / "staging.env"
            env_path.write_text(
                "AGENTLAB_PILOT_STAGING_API_KEY=fresh_token_from_file\nAGENTLAB_PILOT_BACKEND_KIND=moodle\n",
                encoding="utf-8",
            )
            eff = _effective_env(
                env_path,
                base_env={"AGENTLAB_PILOT_STAGING_API_KEY": "REPLACE_WITH_VAULT_INJECTED_API_KEY"},
            )
            self.assertEqual(eff["AGENTLAB_PILOT_STAGING_API_KEY"], "fresh_token_from_file")
            self.assertEqual(eff["AGENTLAB_PILOT_BACKEND_KIND"], "moodle")

    def test_litellm_gateway_profiles_and_live_benchmark_http_e2e(self) -> None:
        captured_requests: list[dict] = []

        class _StubLiteLLMHandler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args) -> None:  # noqa: A003
                return

            def do_POST(self) -> None:  # noqa: N802
                length = int(self.headers.get("Content-Length") or 0)
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                captured_requests.append(
                    {
                        "path": self.path,
                        "auth": self.headers.get("Authorization"),
                        "model": body.get("model"),
                        "payload": json.dumps(body.get("messages") or [], ensure_ascii=False),
                    }
                )
                resp = {
                    "model": body.get("model"),
                    "choices": [{"message": {"role": "assistant", "content": "Respuesta verificada con evidencia del manual vigente."}}],
                    "usage": {"prompt_tokens": 180, "completion_tokens": 45},
                }
                raw = json.dumps(resp).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

        srv = ThreadingHTTPServer(("127.0.0.1", 0), _StubLiteLLMHandler)
        port = srv.server_address[1]
        thread = threading.Thread(target=srv.serve_forever, daemon=True)
        thread.start()
        prev_key = os.environ.get("AGENTLAB_LLM_API_KEY")
        try:
            base_url = f"http://127.0.0.1:{port}/v1"
            os.environ["AGENTLAB_LLM_API_KEY"] = "litellm-virtual-key-test"
            profiles = build_live_benchmark_profiles(
                {
                    "AGENTLAB_LLM_PROVIDER_REGION": "latam",
                    "AGENTLAB_LLM_BASE_URL": base_url,
                    "AGENTLAB_LLM_API_KEY": "litellm-virtual-key-test",
                    "AGENTLAB_LLM_MODEL_ECONOMIC": "mas-economic-alias",
                    "AGENTLAB_LLM_MODEL_ADVANCED": "mas-advanced-alias",
                }
            )
            self.assertEqual(len(profiles), 2)
            self.assertEqual([p.provider for p in profiles], ["litellm", "litellm"])
            self.assertEqual([p.model_name for p in profiles], ["mas-economic-alias", "mas-advanced-alias"])
            self.assertTrue(all(p.base_url == base_url for p in profiles))

            report = MultiModelBenchmarkRunner().run(
                dataset_path=REPO_ROOT / "evals" / "datasets" / "pilot_live_benchmark.json",
                profiles=profiles,
                max_eval_budget_usd=2.0,
            )
            self.assertEqual(report.status, "completed")
            self.assertTrue(report.overall_passed)
            self.assertGreater(len(captured_requests), 0)
            self.assertTrue(all(r["path"] == "/v1/chat/completions" for r in captured_requests))
            self.assertTrue(all(r["auth"] == "Bearer litellm-virtual-key-test" for r in captured_requests))
            self.assertEqual({r["model"] for r in captured_requests}, {"mas-economic-alias", "mas-advanced-alias"})
            # Pre-LLM compliance guard MUST prevent raw RUT PII from reaching LiteLLM
            self.assertTrue(all("12.345.678-9" not in r["payload"] for r in captured_requests))
            # Denied / insufficient_evidence cross-tenant turns MUST short-circuit before calling LiteLLM
            self.assertTrue(all("BETA-SECRET-9942" not in r["payload"] for r in captured_requests))
            self.assertTrue(all("stu_9999" not in r["payload"] for r in captured_requests))
            self.assertGreater(report.total_spend_usd, 0.0)
        finally:
            if prev_key is None:
                os.environ.pop("AGENTLAB_LLM_API_KEY", None)
            else:
                os.environ["AGENTLAB_LLM_API_KEY"] = prev_key
            srv.shutdown()
            srv.server_close()


if __name__ == "__main__":
    unittest.main()
