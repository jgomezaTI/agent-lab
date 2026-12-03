from __future__ import annotations

import argparse
import getpass
import json
import os
from pathlib import Path
import sys
from typing import Any
from wsgiref.simple_server import make_server

from backend.app.agents.llm_adapters import (
    create_llm_optimization_reviewer_agent,
    create_llm_orchestrator_agent,
    create_llm_security_reviewer_agent,
    create_llm_tool_generator_agent,
)
from backend.app.agents.optimization_reviewer import OptimizationReviewerAgent
from backend.app.agents.orchestrator_agent import OrchestratorAgent
from backend.app.agents.reviewer_registry import ReviewerRegistry
from backend.app.agents.security_reviewer import SecurityReviewerAgent
from backend.app.agents.tool_generator import ToolGeneratorAgent
from backend.app.api.auth import AuthenticatedActor, StaticTokenAuthenticator
from backend.app.api.http_app import ControlPlaneHTTPApp
from backend.app.api.service import ControlPlaneService
from backend.app.evals.benchmark_suite import (
    ATTENDANCE_GRAPH,
    ATTENDANCE_SOURCE_COMMIT,
    make_novel_attendance_proposal,
)
from backend.app.llm.models import ModelProfile, ModelProfileRegistry
from backend.app.llm.prompt_registry import PromptRegistry
from backend.app.llm.providers import build_provider_from_env
from backend.app.llm.resilient_client import ResilientLLMClient
from backend.app.orchestration.models import ReviewerPolicy
from backend.app.orchestration.provisioning_runner import ProvisioningRunner
from backend.app.orchestration.scheduler import AsyncProvisioningCoordinator
from backend.app.provisioning.artifacts import build_human_review_summary
from backend.app.provisioning.deterministic_checks import build_deterministic_reviewers
from backend.app.storage.sqlite_store import SqliteProvisioningStore


def load_dotenv_if_present(path: str | Path = ".env") -> bool:
    """Load simple KEY=VALUE lines from local `.env` without overriding existing shell vars."""
    env_path = Path(path)
    if not env_path.is_file():
        return False
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and value and key not in os.environ:
            os.environ[key] = value
    return True


def ensure_api_key_in_env(*, provider_kind: str) -> None:
    """Prompt securely (hidden stdin via getpass) if no live LLM API key is present in env."""
    if provider_kind == "gemini":
        if os.environ.get("AGENTLAB_GEMINI_API_KEY", "").strip() or os.environ.get("AGENTLAB_LLM_API_KEY", "").strip():
            return
        prompt_label = "Gemini API Key (hidden): "
        target_var = "AGENTLAB_LLM_API_KEY"
    else:
        if os.environ.get("AGENTLAB_LLM_API_KEY", "").strip() or os.environ.get("AWS_BEARER_TOKEN_BEDROCK", "").strip():
            return
        prompt_label = (
            "Amazon Bedrock API Key / Bearer Token (hidden): "
            if provider_kind == "bedrock"
            else "LLM API Key (hidden): "
        )
        target_var = "AWS_BEARER_TOKEN_BEDROCK" if provider_kind == "bedrock" else "AGENTLAB_LLM_API_KEY"

    if not sys.stdin.isatty():
        raise SystemExit(
            f"Missing API key in environment ({target_var} / AGENTLAB_LLM_API_KEY). "
            "Export it in your shell or add it to your gitignored `.env` file."
        )
    secret = getpass.getpass(prompt_label).strip()
    if not secret:
        raise SystemExit("Aborted: empty API key.")
    os.environ[target_var] = secret


def build_live_profile_registry(*, provider_name: str, model_name: str) -> ModelProfileRegistry:
    registry = ModelProfileRegistry()
    role_configs = (
        ("orchestrator", "orch_v1.0.0", 0.1, 2048),
        ("tool_generator", "gen_v1.0.0", 0.1, 4096),
        ("security_reviewer", "sec_v1.0.0", 0.0, 2048),
        ("optimization_reviewer", "opt_v1.0.0", 0.1, 2048),
    )
    for role, prompt_ver, temp, max_out in role_configs:
        for tier in ("low", "standard", "high"):
            registry.register(
                ModelProfile(
                    profile_id=f"{role}_{tier}_live",
                    role=role,
                    risk_tier=tier,
                    provider=provider_name,
                    model_name=model_name,
                    prompt_template_version=prompt_ver,
                    max_input_tokens=16384,
                    max_output_tokens=max_out,
                    temperature=temp,
                    timeout_seconds=60.0,
                    max_format_retries=2,
                    max_transient_retries=2,
                    cost_per_1k_input_usd=0.0005,
                    cost_per_1k_output_usd=0.0015,
                )
            )
    return registry


def build_live_runner_factory(*, model_name: str) -> Any:
    provider = build_provider_from_env()
    profile_registry = build_live_profile_registry(
        provider_name=provider.provider_name,
        model_name=model_name,
    )
    prompt_registry = PromptRegistry()

    def _factory() -> ProvisioningRunner:
        holder: dict[str, Any] = {}
        client = ResilientLLMClient(
            providers={provider.provider_name: provider},
            profile_registry=profile_registry,
            prompt_registry=prompt_registry,
        )
        rev_reg = ReviewerRegistry()
        rev_reg.register(create_llm_security_reviewer_agent(client, run_context_holder=holder), mandatory=True)
        rev_reg.register(create_llm_optimization_reviewer_agent(client, run_context_holder=holder), mandatory=True)
        return ProvisioningRunner(
            orchestrator=create_llm_orchestrator_agent(client, run_context_holder=holder),
            generator=create_llm_tool_generator_agent(client, run_context_holder=holder),
            deterministic_reviewers=build_deterministic_reviewers(),
            reviewer_registry=rev_reg,
            run_context_holder=holder,
        )

    return _factory, provider


def build_stub_runner_factory() -> Any:
    def _factory() -> ProvisioningRunner:
        rev_reg = ReviewerRegistry()
        rev_reg.register(SecurityReviewerAgent(), mandatory=True)
        rev_reg.register(OptimizationReviewerAgent(), mandatory=True)
        return ProvisioningRunner(
            orchestrator=OrchestratorAgent(),
            generator=ToolGeneratorAgent(),
            deterministic_reviewers=build_deterministic_reviewers(),
            reviewer_registry=rev_reg,
        )

    return _factory


def run_live_smoke(*, model_name: str) -> int:
    factory, provider = build_live_runner_factory(model_name=model_name)
    print(f"==> Live LLM Smoke Test | provider={provider.provider_name} | base_url={provider.base_url} | model={model_name}")

    def on_event(action: str, meta: dict[str, Any]) -> None:
        compact = {k: v for k, v in meta.items() if k in {"action", "reviewer_role", "verdict", "blocking_count", "iteration", "reason", "revision_number"}}
        print(f"  [event] {action}: {json.dumps(compact, ensure_ascii=False)}")

    runner = factory()
    proposal = make_novel_attendance_proposal(customer_id="cust_alpha", product_id="portal_edu")
    run = runner.run(
        proposal=proposal,
        graph=ATTENDANCE_GRAPH,
        customer_id="cust_alpha",
        product_id="portal_edu",
        environment="staging",
        source_commit=ATTENDANCE_SOURCE_COMMIT,
        trace_id="trace_live_smoke_001",
        requested_by="dev_operator",
        risk_tier="standard",
        request_text="Create a read-only tool to summarize authenticated student attendance percentages per course module with bounded limit and timeout.",
        policy=ReviewerPolicy(max_iterations=3, step_timeout_seconds=60.0, total_timeout_seconds=300.0),
        on_event=on_event,
    )
    summary = build_human_review_summary(run)
    print("\n==> Result:")
    print(
        json.dumps(
            {
                "run_id": run.run_id,
                "state": run.state,
                "iterations": run.current_iteration,
                "total_tokens_used": run.total_tokens_used,
                "total_estimated_cost_usd": run.total_estimated_cost_usd,
                "llm_calls": len(run.telemetry),
                "package_digest": run.latest_revision.package_digest if run.latest_revision else "",
                "executive_summary": summary.get("executive_summary", ""),
                "escalation_reason": run.escalation_reason,
                "clarifications": [c.to_dict() for c in run.clarifications],
            },
            indent=2,
            ensure_ascii=False,
        )
    )
    return 0 if run.state in {"review", "needs_clarification"} else 1


def run_http_server(*, use_live: bool, model_name: str, db_path: str, host: str, port: int) -> None:
    store = SqliteProvisioningStore(db_path)
    if use_live:
        runner_factory, provider = build_live_runner_factory(model_name=model_name)
        mode_desc = f"LIVE ({provider.provider_name} -> {provider.base_url}, model={model_name})"
    else:
        runner_factory = build_stub_runner_factory()
        mode_desc = "STUB (offline deterministic)"

    coord = AsyncProvisioningCoordinator(store=store, runner_factory=runner_factory)
    recovered = coord.recover_in_flight_runs()
    auth = StaticTokenAuthenticator(
        {
            "tok-alice": AuthenticatedActor(
                actor_id="alice",
                roles=frozenset({"requester", "approver"}),
                customer_ids=frozenset({"cust_alpha"}),
                product_ids=frozenset({"portal_edu"}),
            ),
            "tok-bob": AuthenticatedActor(
                actor_id="bob",
                roles=frozenset({"approver", "auditor"}),
                customer_ids=frozenset({"cust_alpha"}),
                product_ids=frozenset({"portal_edu"}),
            ),
        }
    )
    app = ControlPlaneHTTPApp(
        service=ControlPlaneService(
            store=store,
            coordinator=coord,
            default_policy=ReviewerPolicy(max_iterations=3, step_timeout_seconds=60.0, total_timeout_seconds=300.0),
        ),
        authenticator=auth,
    )
    print(f"AgentLab Control Plane API running on http://{host}:{port}")
    print(f"  Mode      : {mode_desc}")
    print(f"  SQLite DB : {db_path} (WAL)")
    print(f"  Recovered : {recovered}")
    print("  Dev tokens: Bearer tok-alice (requester+approver), Bearer tok-bob (approver+auditor)")
    try:
        make_server(host, port, app).serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down AgentLab Control Plane...")
    finally:
        coord.shutdown(wait=True)


def main(argv: list[str] | None = None) -> int:
    load_dotenv_if_present(".env")

    parser = argparse.ArgumentParser(description="AgentLab Control Plane local dev runner & live LLM smoke tester.")
    parser.add_argument(
        "--mode",
        choices=("server", "live-smoke"),
        default="server",
        help="Run the HTTP API server or a single end-to-end live LLM smoke test.",
    )
    parser.add_argument(
        "--provider",
        choices=("live", "stub"),
        default="live",
        help="Use live LLM provider from env/.env or offline stub agents (server mode).",
    )
    parser.add_argument(
        "--model",
        default=os.environ.get("AGENTLAB_LLM_MODEL", "deepseek.v3.2"),
        help="Model ID to bind across live agent profiles (default: AGENTLAB_LLM_MODEL or deepseek.v3.2).",
    )
    parser.add_argument(
        "--db",
        default=os.environ.get("AGENTLAB_DB_PATH", ".agentlab/dev_control_plane.db"),
        help="SQLite WAL file path.",
    )
    parser.add_argument("--host", default=os.environ.get("AGENTLAB_API_HOST", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("AGENTLAB_API_PORT", "8000")))
    args = parser.parse_args(argv)

    use_live = args.mode == "live-smoke" or args.provider == "live"
    if use_live:
        provider_kind = os.environ.get("AGENTLAB_LLM_PROVIDER", "openai_compatible").strip().lower()
        os.environ.setdefault("AGENTLAB_LLM_PROVIDER", provider_kind)
        ensure_api_key_in_env(provider_kind=provider_kind)

    if args.mode == "live-smoke":
        return run_live_smoke(model_name=args.model)

    run_http_server(
        use_live=use_live,
        model_name=args.model,
        db_path=args.db,
        host=args.host,
        port=args.port,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
