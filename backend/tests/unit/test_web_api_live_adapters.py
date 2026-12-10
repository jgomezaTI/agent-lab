from __future__ import annotations

import io
import json
from pathlib import Path
import tempfile
import unittest
from urllib.error import HTTPError
from urllib.request import Request

from fastapi.testclient import TestClient

from backend.app.audit.structured import SqliteStructuredAuditStore
from backend.app.code_change.models import CodeChangeError
from backend.app.pr_governance.dev_server import HttpDevServerGitPullAdapter
from backend.app.pr_governance.front_reviewer import FrontendCaptureResult, PlaywrightFrontendCaptureAdapter
from backend.app.pr_governance.git_hosting import GitHubPullRequestAdapter
from backend.app.pr_governance.models import FrontendCaptureArtifact
from backend.app.repo_registry.models import ProductChangeRequest, ProductRepositoryRegistration
from backend.app.vault.models import VaultActorContext
from backend.app.vault.service import SecretVaultService
from backend.app.vault.sqlite_backend import EncryptedSqliteVaultBackend
from backend.app.web_api.app import create_web_app
from backend.app.web_api.config import WebApiConfig
from backend.app.web_api.live_adapters import (
    VaultBackedLiteLlmPatchGenerator,
    VaultBackedLiteLlmVisionReviewer,
)


def _sample_reg_and_req() -> tuple[ProductRepositoryRegistration, ProductChangeRequest]:
    reg = ProductRepositoryRegistration(
        repo_id="repo_mas",
        tenant_id="enaex_brasil",
        product_id="masclientadmin",
        repo_url="https://github.com/MAS-Consultores/masclientadmin.git",
        production_branch="master",
        testing_branch="testing",
        protected_branches=("master", "main", "testing"),
        allowed_paths=("src/**",),
        forbidden_paths=(".env*",),
        vault_token_ref="secret://enaex_brasil/github_token",
        languages=("php", "typescript"),
        verification_profile="php_moodle",
        dev_server_base_url="https://demo.masclientadmin.grupomasconsultores.cl",
        dev_git_pull_path="/gitPull",
        dev_git_pull_mode="auto_http",
        dev_auth_secret_ref=None,
        frontend_review_config=None,
        status="active",
        version_token="ver_1",
        created_at="2026-12-10T00:00:00+00:00",
        updated_at="2026-12-10T00:00:00+00:00",
    )
    req = ProductChangeRequest(
        request_id="pcr_1234567890abcdef",
        tenant_id="enaex_brasil",
        product_id="masclientadmin",
        repo_id="repo_mas",
        requested_by="usr_customer_admin",
        source_channel="web_console",
        summary="Add status badge to report",
        description="Add a new completion status badge column in src/report.tsx",
        routing_rationale="Web console request",
        affected_area_hint="frontend",
        target_branch_base="testing",
        suggested_feature_branch="feat/status-badge",
        status="queued",
        trace_id="trc_live_adapter_01",
        external_ticket_ref=None,
        version_token="ver_req_1",
        created_at="2026-12-10T00:00:00+00:00",
        updated_at="2026-12-10T00:00:00+00:00",
    )
    return reg, req


class WebApiLiveAdaptersTests(unittest.TestCase):
    def test_web_app_services_wires_real_live_adapters_when_enabled(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cfg = WebApiConfig(
                data_dir=Path(tmp),
                vault_master_key="live-mode-test-vault-key-at-least-32-chars",
                session_secret="live-mode-test-session-key-at-least-32-chars",
                production_mode=False,
                live_adapters=True,
                llm_base_url="https://litellm.example.local/v1",
                llm_model="claude-sonnet-4",
                llm_vision_model="claude-sonnet-4",
            )
            app = create_web_app(cfg)
            services = app.state.web_services

            self.assertEqual(services.adapter_mode, "live")
            self.assertIsInstance(services.code_change_engine.patch_generator, VaultBackedLiteLlmPatchGenerator)
            self.assertIsInstance(services.git_hosting, GitHubPullRequestAdapter)
            self.assertIsInstance(services.dev_deploy_service.git_pull_adapter, HttpDevServerGitPullAdapter)
            self.assertIsInstance(services.front_reviewer.capture_port, PlaywrightFrontendCaptureAdapter)
            self.assertIsInstance(services.front_reviewer.vision_reviewer, VaultBackedLiteLlmVisionReviewer)

            client = TestClient(app)
            ready = client.get("/readyz")
            self.assertEqual(ready.status_code, 200)
            self.assertEqual(ready.json()["adapter_mode"], "live")

    def test_vault_backed_litellm_patch_generator_and_bedrock_fallback_without_leaking_key(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            audit = SqliteStructuredAuditStore(Path(tmp) / "audit.db")
            backend = EncryptedSqliteVaultBackend(
                db_path=Path(tmp) / "vault.db",
                master_key="vault-live-adapter-master-key-32-chars!!",
            )
            vault = SecretVaultService(backend=backend, audit_store=audit)
            reg, req = _sample_reg_and_req()

            # Missing Vault key fails cleanly with actionable message (never silent fallback)
            gen_missing = VaultBackedLiteLlmPatchGenerator(
                vault_service=vault,
                base_url="https://litellm.example.local/v1",
                model_name="bedrock/claude-sonnet",
            )
            with self.assertRaises(CodeChangeError) as ctx:
                gen_missing.propose_patch(
                    change_request=req,
                    registration=reg,
                    workspace_path=Path(tmp),
                    graph_summary={"nodes": 12},
                    iteration=1,
                )
            self.assertIn("secret://enaex_brasil/litellm_api_key", str(ctx.exception))

            # Store secret in Vault
            raw_llm_key = "sk-litellm-SECRET-KEY-NEVER-EXPOSED-98765"
            actor = VaultActorContext(
                actor_id="usr_customer_admin",
                role="customer_admin",
                tenant_id="enaex_brasil",
                trace_id="trc_put_llm_key",
            )
            vault.put_secret(
                actor,
                secret_ref="secret://enaex_brasil/litellm_api_key",
                tenant_id="enaex_brasil",
                product_id="masclientadmin",
                provider="litellm",
                secret_value=raw_llm_key,
            )

            calls: list[dict[str, object]] = []

            def fake_opener(http_req: Request, timeout: float) -> tuple[int, bytes]:
                self.assertEqual(http_req.get_header("Authorization"), f"Bearer {raw_llm_key}")
                payload = json.loads((http_req.data or b"{}").decode("utf-8"))
                calls.append(payload)
                # First call simulates LiteLLM->Bedrock rejecting response_format with HTTP 400
                if "response_format" in payload:
                    raise HTTPError(
                        url=http_req.full_url,
                        code=400,
                        msg="Bad Request",
                        hdrs={},  # type: ignore[arg-type]
                        fp=io.BytesIO(b'{"error": "response_format is not supported for this model"}'),
                    )
                resp = {
                    "model": "bedrock/claude-sonnet",
                    "choices": [
                        {
                            "message": {
                                "content": json.dumps(
                                    {
                                        "summary": "Add status badge in report.tsx",
                                        "file_edits": [
                                            {
                                                "action": "create",
                                                "file_path": "src/status_badge.tsx",
                                                "content": "export const StatusBadge = () => <span>OK</span>;\n",
                                            }
                                        ],
                                    }
                                )
                            }
                        }
                    ],
                    "usage": {"prompt_tokens": 500, "completion_tokens": 120},
                }
                return 200, json.dumps(resp).encode("utf-8")

            gen = VaultBackedLiteLlmPatchGenerator(
                vault_service=vault,
                base_url="https://litellm.example.local/v1",
                model_name="bedrock/claude-sonnet",
                http_opener=fake_opener,
            )
            proposal = gen.propose_patch(
                change_request=req,
                registration=reg,
                workspace_path=Path(tmp),
                graph_summary={"nodes": 12},
                iteration=1,
            )
            self.assertEqual(len(calls), 2)
            self.assertNotIn("response_format", calls[1])
            self.assertEqual(len(proposal.file_edits), 1)
            self.assertEqual(proposal.file_edits[0].file_path, "src/status_badge.tsx")
            self.assertGreater(proposal.telemetry[0].cost_usd, 0.0)

            # Vision reviewer also uses Vault key and returns structured verdict
            def fake_vision_opener(http_req: Request, timeout: float) -> tuple[int, bytes]:
                self.assertEqual(http_req.get_header("Authorization"), f"Bearer {raw_llm_key}")
                resp = {
                    "choices": [
                        {
                            "message": {
                                "content": json.dumps(
                                    {
                                        "status": "approved",
                                        "findings": [],
                                        "summary": "Layout clean on desktop viewport",
                                    }
                                )
                            }
                        }
                    ],
                    "usage": {"prompt_tokens": 300, "completion_tokens": 40},
                }
                return 200, json.dumps(resp).encode("utf-8")

            vision = VaultBackedLiteLlmVisionReviewer(
                vault_service=vault,
                base_url="https://litellm.example.local/v1",
                model_name="bedrock/claude-sonnet",
                default_tenant_id="enaex_brasil",
                http_opener=fake_vision_opener,
            )
            status, findings, summary, cost = vision.evaluate_visuals(
                change_summary="Add status badge",
                captures=(FrontendCaptureResult(route="/", viewport="desktop", ok=True, screenshot_bytes=b"\x89PNG"),),
                artifacts=(FrontendCaptureArtifact(route="/", viewport="desktop", artifact_path="/tmp/a.png", sha256="0" * 64),),
            )
            self.assertEqual(status, "approved")
            self.assertEqual(findings, ())
            self.assertIn("Layout clean", summary)
            self.assertGreater(cost, 0.0)


if __name__ == "__main__":
    unittest.main()
