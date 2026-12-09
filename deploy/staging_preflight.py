from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import sys
from typing import Any, Mapping
import urllib.parse
from wsgiref.simple_server import make_server

from backend.app.evals.live_benchmark import (
    DEFAULT_OFFLINE_PROFILES,
    ModelProfileEvalConfig,
    MultiModelBenchmarkRunner,
)
from backend.app.mcp.auth import JwtRuntimeTokenVerifier
from backend.app.pilot_bridge.http_app import PilotBridgeHTTPApp
from backend.app.pilot_bridge.mas_adapters import (
    MoodleClientAdminBackend,
    TicketeraPilotBackend,
)
from backend.app.pilot_bridge.service import PilotProductBridgeService
from backend.app.pilot_bridge.staging_backend import (
    HttpPilotStagingBackend,
    InMemoryPilotStagingBackend,
)
from backend.app.readiness.gate import ProductionReadinessGate, ProductionReadinessPackage
from backend.app.readiness.redaction_router import PreLlmComplianceGuard

REPO_ROOT = Path(__file__).resolve().parents[1]
DEPLOY_DIR = Path(__file__).resolve().parent

HTTPS_REQUIRED_VARS = (
    "AGENTLAB_OIDC_ISSUER",
    "AGENTLAB_OIDC_JWKS_URL",
    "AGENTLAB_S3_ENDPOINT",
    "AGENTLAB_VAULT_ADDR",
    "AGENTLAB_SIEM_WEBHOOK_URL",
    "AGENTLAB_PILOT_STAGING_URL",
)

SECRET_REQUIRED_VARS = (
    "AGENTLAB_GATEWAY_SIGNING_KEY",
    "AGENTLAB_PG_DSN",
    "AGENTLAB_S3_ACCESS_KEY",
    "AGENTLAB_S3_SECRET_KEY",
    "AGENTLAB_VAULT_TOKEN",
    "AGENTLAB_SLACK_SIGNING_SECRET",
    "AGENTLAB_SIEM_BEARER_TOKEN",
    "AGENTLAB_PILOT_STAGING_API_KEY",
)


def parse_env_file(path: str | Path) -> dict[str, str]:
    """Parse a dotenv file without executing shell syntax or leaking values into logs."""
    out: dict[str, str] = {}
    for raw_line in Path(path).read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        out[key.strip()] = val.strip().strip('"').strip("'")
    return out


def _effective_env(env_file: str | Path | None = None, base_env: Mapping[str, str] | None = None) -> dict[str, str]:
    merged: dict[str, str] = dict(base_env if base_env is not None else os.environ)
    if env_file is not None:
        for key, value in parse_env_file(env_file).items():
            # Explicit --env-file values take precedence over stale ambient shell exports
            if value != "" or key not in merged:
                merged[key] = value
    return merged


def validate_staging_env(env: Mapping[str, str], *, mode: str = "live") -> dict[str, Any]:
    """Validate staging environment hygiene fail-closed without logging secret values."""
    if mode not in {"offline", "live"}:
        raise ValueError(f"unsupported mode: {mode!r} (expected 'offline' or 'live')")

    errors: list[str] = []
    warnings: list[str] = []

    country = str(env.get("AGENTLAB_COUNTRY_CODE", "CL")).strip().upper()
    region = str(env.get("AGENTLAB_LLM_PROVIDER_REGION") or env.get("AGENTLAB_DATA_RESIDENCY_REGION") or "latam").strip().lower()

    # Check pre-LLM data residency compatibility early
    guard = PreLlmComplianceGuard()
    rule = guard.resolve_rule(country_code=country, data_class="confidential")
    if rule is None:
        errors.append(f"No compliance routing rule defined for AGENTLAB_COUNTRY_CODE={country!r}")
    elif region not in {r.lower() for r in rule.allowed_regions}:
        errors.append(
            f"Region {region!r} violates residency policy for country={country!r} (allowed={list(rule.allowed_regions)})"
        )

    if mode == "live":
        if str(env.get("AGENTLAB_PRODUCTION_MODE", "")).strip().lower() not in {"1", "true", "yes"}:
            errors.append("AGENTLAB_PRODUCTION_MODE must be 'true' in live staging mode")
        if env.get("AGENTLAB_DEV_JWT_SECRET"):
            errors.append("AGENTLAB_DEV_JWT_SECRET must not be set in live staging mode")

        for key in HTTPS_REQUIRED_VARS:
            val = str(env.get(key, "")).strip()
            if not val:
                errors.append(f"Missing required staging endpoint variable: {key}")
                continue
            parsed = urllib.parse.urlsplit(val)
            if parsed.scheme.lower() != "https" or not parsed.netloc:
                errors.append(f"{key} must be a valid HTTPS URL in live staging mode")

        for key in SECRET_REQUIRED_VARS:
            val = str(env.get(key, "")).strip()
            if not val or "REPLACE_" in val.upper():
                errors.append(f"{key} is missing or still contains a template placeholder")

        dsn = str(env.get("AGENTLAB_PG_DSN", "")).strip()
        if dsn and "sslmode=require" not in dsn and "sslmode=verify-full" not in dsn:
            errors.append("AGENTLAB_PG_DSN must enforce TLS (sslmode=require or sslmode=verify-full)")

        llm_base_url = str(env.get("AGENTLAB_LLM_BASE_URL", "")).strip()
        if llm_base_url:
            parsed_llm = urllib.parse.urlsplit(llm_base_url)
            if parsed_llm.scheme.lower() != "https" or not parsed_llm.netloc:
                errors.append("AGENTLAB_LLM_BASE_URL must be a valid HTTPS URL in live staging mode")
            llm_key = str(env.get("AGENTLAB_LLM_API_KEY", "")).strip()
            if not llm_key or "REPLACE_" in llm_key.upper():
                errors.append("AGENTLAB_LLM_API_KEY must be set (without placeholder) when AGENTLAB_LLM_BASE_URL is configured")
    else:
        for key in HTTPS_REQUIRED_VARS:
            val = str(env.get(key, "")).strip()
            if not val:
                warnings.append(f"{key} not set (allowed in offline dry-run mode)")

    return {
        "mode": mode,
        "passed": len(errors) == 0,
        "country_code": country,
        "provider_region": region,
        "errors": errors,
        "warnings": warnings,
    }


def build_pilot_bridge_staging_app(env: Mapping[str, str] | None = None) -> PilotBridgeHTTPApp:
    """Build the standalone PilotBridgeHTTPApp wired to HttpPilotStagingBackend (live) or InMemoryPilotStagingBackend (dry-run)."""
    cfg = dict(env if env is not None else os.environ)
    production_mode = str(cfg.get("AGENTLAB_PRODUCTION_MODE", "true")).strip().lower() in {"1", "true", "yes"}
    dry_run = str(cfg.get("AGENTLAB_STAGING_DRY_RUN", "false")).strip().lower() in {"1", "true", "yes"}
    staging_url = str(cfg.get("AGENTLAB_PILOT_STAGING_URL", "")).strip()

    backend_kind = str(cfg.get("AGENTLAB_PILOT_BACKEND_KIND", "generic")).strip().lower()

    if dry_run or not staging_url:
        backend: Any = InMemoryPilotStagingBackend()
    else:
        api_key = str(cfg.get("AGENTLAB_PILOT_STAGING_API_KEY", "")).strip()
        if not api_key or "REPLACE_" in api_key.upper():
            raise ValueError("AGENTLAB_PILOT_STAGING_API_KEY must be set when connecting to a live staging backend")
        if backend_kind == "moodle":
            backend = MoodleClientAdminBackend(
                base_url=staging_url,
                wstoken=api_key,
                production_mode=production_mode,
            )
        elif backend_kind == "ticketera":
            backend = TicketeraPilotBackend(
                base_url=staging_url,
                bearer_token=api_key,
                widget_key=str(cfg.get("AGENTLAB_TICKETERA_WIDGET_KEY", "")).strip(),
                widget_signing_secret=str(cfg.get("AGENTLAB_TICKETERA_WIDGET_SECRET", "")).strip(),
                production_mode=production_mode,
            )
        elif backend_kind == "generic":
            backend = HttpPilotStagingBackend(
                base_url=staging_url,
                api_key=api_key,
                production_mode=production_mode,
            )
        else:
            raise ValueError(f"Unsupported AGENTLAB_PILOT_BACKEND_KIND: {backend_kind!r} (expected generic|moodle|ticketera)")

    signing_secret = (
        str(cfg.get("AGENTLAB_GATEWAY_SIGNING_KEY", "")).strip()
        or str(cfg.get("AGENTLAB_DEV_JWT_SECRET", "")).strip()
        or ("agentlab-local-dev-secret-008" if dry_run else "")
    )
    if not signing_secret or "REPLACE_" in signing_secret.upper():
        raise ValueError("AGENTLAB_GATEWAY_SIGNING_KEY must be set for PilotBridgeHTTPApp verification")

    service = PilotProductBridgeService(backend=backend)
    verifier = JwtRuntimeTokenVerifier(
        expected_audience="agentlab_pilot_bridge",
        issuer_secrets={"agentlab_gateway_exchange": signing_secret},
    )
    return PilotBridgeHTTPApp(service=service, verifier=verifier)


def build_live_benchmark_profiles(env: Mapping[str, str]) -> list[ModelProfileEvalConfig]:
    """Construct >= 2 live provider profiles strictly from environment variables (LiteLLM-first, zero hardcoded keys)."""
    region = str(env.get("AGENTLAB_LLM_PROVIDER_REGION") or env.get("AGENTLAB_DATA_RESIDENCY_REGION") or "us").strip().lower()
    profiles: list[ModelProfileEvalConfig] = []

    llm_base_url = str(env.get("AGENTLAB_LLM_BASE_URL", "")).strip()
    llm_api_key = str(env.get("AGENTLAB_LLM_API_KEY", "")).strip()
    if llm_base_url and llm_api_key and "REPLACE_" not in llm_api_key.upper():
        econ_model = str(env.get("AGENTLAB_LLM_MODEL_ECONOMIC") or "gpt-4o-mini").strip()
        adv_model = str(env.get("AGENTLAB_LLM_MODEL_ADVANCED") or "gpt-4o").strip()
        profiles.append(
            ModelProfileEvalConfig(
                profile_id="litellm_economic_live",
                provider="litellm",
                model_name=econ_model,
                provider_region=region,
                api_key_env="AGENTLAB_LLM_API_KEY",
                base_url=llm_base_url,
                input_cost_per_1k_usd=0.00015,
                output_cost_per_1k_usd=0.0006,
                fixed_turn_overhead_usd=0.0,
                simulated_latency_ms=0.0,
            )
        )
        profiles.append(
            ModelProfileEvalConfig(
                profile_id="litellm_advanced_live",
                provider="litellm",
                model_name=adv_model,
                provider_region=region,
                api_key_env="AGENTLAB_LLM_API_KEY",
                base_url=llm_base_url,
                input_cost_per_1k_usd=0.0025,
                output_cost_per_1k_usd=0.01,
                fixed_turn_overhead_usd=0.0,
                simulated_latency_ms=0.0,
            )
        )

    if str(env.get("AGENTLAB_OPENAI_API_KEY", "")).strip():
        profiles.append(
            ModelProfileEvalConfig(
                profile_id="openai_economic_live",
                provider="openai",
                model_name=str(env.get("AGENTLAB_OPENAI_MODEL_ECONOMIC") or "gpt-4o-mini"),
                provider_region=region,
                api_key_env="AGENTLAB_OPENAI_API_KEY",
                base_url=llm_base_url or None,
                input_cost_per_1k_usd=0.00015,
                output_cost_per_1k_usd=0.0006,
                fixed_turn_overhead_usd=0.0,
                simulated_latency_ms=0.0,
            )
        )
        profiles.append(
            ModelProfileEvalConfig(
                profile_id="openai_advanced_live",
                provider="openai",
                model_name=str(env.get("AGENTLAB_OPENAI_MODEL_ADVANCED") or "gpt-4o"),
                provider_region=region,
                api_key_env="AGENTLAB_OPENAI_API_KEY",
                base_url=llm_base_url or None,
                input_cost_per_1k_usd=0.0025,
                output_cost_per_1k_usd=0.01,
                fixed_turn_overhead_usd=0.0,
                simulated_latency_ms=0.0,
            )
        )

    if str(env.get("AGENTLAB_GEMINI_API_KEY", "")).strip():
        profiles.append(
            ModelProfileEvalConfig(
                profile_id="gemini_live",
                provider="gemini",
                model_name=str(env.get("AGENTLAB_GEMINI_MODEL") or "gemini-2.5-flash"),
                provider_region=region,
                api_key_env="AGENTLAB_GEMINI_API_KEY",
                input_cost_per_1k_usd=0.00015,
                output_cost_per_1k_usd=0.0006,
                fixed_turn_overhead_usd=0.0,
                simulated_latency_ms=0.0,
            )
        )

    if str(env.get("AGENTLAB_ANTHROPIC_API_KEY", "")).strip():
        profiles.append(
            ModelProfileEvalConfig(
                profile_id="anthropic_live",
                provider="anthropic",
                model_name=str(env.get("AGENTLAB_ANTHROPIC_MODEL") or "claude-3-5-sonnet-latest"),
                provider_region=region,
                api_key_env="AGENTLAB_ANTHROPIC_API_KEY",
                input_cost_per_1k_usd=0.003,
                output_cost_per_1k_usd=0.015,
                fixed_turn_overhead_usd=0.0,
                simulated_latency_ms=0.0,
            )
        )

    return profiles


def run_readiness_check(manifest_path: str | Path, *, repo_root: Path = REPO_ROOT) -> dict[str, Any]:
    raw = json.loads(Path(manifest_path).read_text(encoding="utf-8"))
    pkg = ProductionReadinessPackage.from_dict(raw)
    res = ProductionReadinessGate(repo_root=repo_root).evaluate(pkg)
    return res.to_dict()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="AgentLab staging preflight, bridge server, live benchmark, and readiness gate CLI.")
    parser.add_argument("--env-file", default=None, help="Optional dotenv file (e.g. deploy/staging.env).")
    parser.add_argument("--check-env", action="store_true", help="Validate staging environment variables and TLS/residency policies.")
    parser.add_argument("--mode", default="offline", choices=("offline", "live"))
    parser.add_argument("--serve-bridge", action="store_true", help="Start standalone PilotBridgeHTTPApp WSGI server.")
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=8086)
    parser.add_argument("--run-benchmark", action="store_true", help="Run MultiModelBenchmarkRunner over pilot dataset.")
    parser.add_argument("--live-llm", action="store_true", help="Use live LLM API credentials from environment instead of offline profiles.")
    parser.add_argument("--dataset", default=str(REPO_ROOT / "evals" / "datasets" / "pilot_live_benchmark.json"))
    parser.add_argument("--output", default=str(REPO_ROOT / "evals" / "reports" / "008-multi-model-benchmark.md"))
    parser.add_argument("--budget", type=float, default=2.0)
    parser.add_argument("--check-readiness", action="store_true", help="Run ProductionReadinessGate against readiness manifest.")
    parser.add_argument("--manifest", default=str(REPO_ROOT / "configs" / "readiness" / "pilot-staging.readiness.json"))
    args = parser.parse_args(argv)

    env = _effective_env(args.env_file)

    if args.check_env:
        result = validate_staging_env(env, mode=args.mode)
        print(json.dumps(result, indent=2, sort_keys=True))
        return 0 if result["passed"] else 1

    if args.check_readiness:
        result = run_readiness_check(args.manifest)
        print(json.dumps(result, indent=2, sort_keys=True))
        return 0 if result["passed"] else 1

    if args.run_benchmark:
        if args.live_llm:
            profiles = build_live_benchmark_profiles(env)
            if len(profiles) < 2:
                print(
                    json.dumps(
                        {
                            "error": "live-llm mode requires at least 2 configured live model profiles in environment variables",
                            "configured_profiles": [p.profile_id for p in profiles],
                        },
                        indent=2,
                    )
                )
                return 1
            for k, v in env.items():
                if (k.endswith("_API_KEY") or k == "AGENTLAB_LLM_BASE_URL") and v:
                    os.environ.setdefault(k, v)
        else:
            profiles = list(DEFAULT_OFFLINE_PROFILES)

        report = MultiModelBenchmarkRunner().run(
            dataset_path=args.dataset,
            profiles=profiles,
            max_eval_budget_usd=args.budget,
            report_path=args.output,
        )
        print(json.dumps(report.to_dict(), indent=2, sort_keys=True))
        return 0 if report.overall_passed else 1

    if args.serve_bridge:
        app = build_pilot_bridge_staging_app(env)
        with make_server(args.host, args.port, app) as httpd:
            print(f"Serving AgentLab pilot-product-bridge on http://{args.host}:{args.port}", flush=True)
            httpd.serve_forever()
        return 0

    parser.print_help()
    return 0


if __name__ == "__main__":
    sys.exit(main())
