from __future__ import annotations

import argparse
import json
from pathlib import Path
import secrets
from typing import Any

from backend.app.repo_registry.models import RepoConflictError
from backend.app.vault.models import VaultActorContext

from .config import WebApiConfig
from .container import WebAppServices


def parse_env_file(env_path: str | Path) -> dict[str, str]:
    """Parse a .env file into a dict (last definition wins, matching bash `source`)."""
    result: dict[str, str] = {}
    for raw_line in Path(env_path).read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip()
        if len(val) >= 2 and val[0] == val[-1] and val[0] in {'"', "'"}:
            val = val[1:-1]
        result[key] = val
    return result


def _is_real_value(value: str | None) -> bool:
    if not value:
        return False
    clean = value.strip()
    if not clean:
        return False
    upper = clean.upper()
    if upper.startswith("REPLACE_ME") or "REPLACE_ME" in upper:
        return False
    if clean in {"https://idp.example.com/realms/agentlab-staging", "https://s3-staging.internal"}:
        return False
    return True


def migrate_env_file(
    *,
    env_path: str | Path,
    tenant_id: str = "enaex_brasil",
    product_id: str = "masclientadmin",
    product_display_name: str = "MAS Client Admin (Moodle 5)",
    data_dir: str | Path | None = None,
    vault_master_key: str | None = None,
) -> dict[str, Any]:
    """Idempotently migrate non-placeholder secrets & settings from a .env file into Web Console SQLite/Vault DBs.

    NEVER returns or logs raw secret values.
    """
    env = parse_env_file(env_path)
    cfg = WebApiConfig.from_env(data_dir=data_dir)
    if vault_master_key:
        from dataclasses import replace

        cfg = replace(cfg, vault_master_key=vault_master_key)
    services = WebAppServices(cfg)
    trace_id = f"trc_env_migrate_{secrets.token_hex(6)}"
    vault_actor = VaultActorContext(
        actor_id="cli_env_migrator",
        role="platform_admin",
        tenant_id=tenant_id,
        trace_id=trace_id,
    )

    migrated_secrets: list[dict[str, Any]] = []
    skipped_placeholders: list[str] = []
    migrated_settings: dict[str, str] = {}
    created_entities: list[str] = []

    # 1. Ensure product exists in web_console.db
    try:
        services.catalog.create_product(
            tenant_id=tenant_id,
            product_id=product_id,
            display_name=product_display_name,
            description="Migrado desde deploy/staging.env",
        )
        created_entities.append(f"product:{tenant_id}/{product_id}")
        services.audit_store.emit(
            trace_id=trace_id,
            actor_id="cli_env_migrator",
            role="platform_admin",
            tenant_id=tenant_id,
            product_id=product_id,
            action="web.env_migrate.product",
            resource_type="product",
            resource_id=product_id,
            outcome="success",
        )
    except RepoConflictError:
        pass

    # 2. Encrypt real secrets into vault.db (skipping REPLACE_ME* and empty values)
    secret_mappings: tuple[tuple[str, str, str, str], ...] = (
        ("AGENTLAB_LLM_API_KEY", f"secret://{tenant_id}/litellm_api_key", "litellm", "*"),
        ("AGENTLAB_PILOT_STAGING_API_KEY", f"secret://{tenant_id}/{product_id}/moodle_wstoken", "moodle", product_id),
        ("AGENTLAB_GITHUB_TOKEN", f"secret://{tenant_id}/github_token", "github", "*"),
        ("AGENTLAB_SLACK_SIGNING_SECRET", f"secret://{tenant_id}/slack_signing_secret", "slack", "*"),
        ("AGENTLAB_SIEM_BEARER_TOKEN", f"secret://{tenant_id}/siem_webhook_token", "siem", "*"),
    )
    for env_key, secret_ref, provider, target_product in secret_mappings:
        raw_val = env.get(env_key, "")
        if not _is_real_value(raw_val):
            if env_key in env:
                skipped_placeholders.append(env_key)
            continue
        meta = services.vault_service.put_secret(
            vault_actor,
            secret_ref=secret_ref,
            tenant_id=tenant_id,
            product_id=target_product,
            provider=provider,
            secret_value=raw_val,
        )
        migrated_secrets.append(
            {
                "env_key": env_key,
                "secret_ref": meta.secret_ref,
                "provider": meta.provider,
                "product_id": meta.product_id,
                "version": meta.version,
                "status": meta.status,
            }
        )

    # 3. Store non-secret runtime settings in web_console.db
    setting_mappings: tuple[tuple[str, str], ...] = (
        ("AGENTLAB_LLM_BASE_URL", "llm_base_url"),
        ("AGENTLAB_LLM_MODEL_ADVANCED", "llm_model"),
        ("AGENTLAB_LLM_MODEL_ECONOMIC", "llm_model_economic"),
        ("AGENTLAB_PILOT_STAGING_URL", "pilot_staging_url"),
        ("AGENTLAB_COUNTRY_CODE", "country_code"),
        ("AGENTLAB_DATA_RESIDENCY_REGION", "data_residency_region"),
        ("AGENTLAB_EVAL_MAX_BUDGET_USD", "eval_max_budget_usd"),
    )
    for env_key, setting_key in setting_mappings:
        val = env.get(env_key, "")
        if not _is_real_value(val):
            continue
        services.catalog.set_setting(key=setting_key, value=val)
        migrated_settings[setting_key] = val

    if "llm_model" in migrated_settings:
        services.catalog.set_setting(key="llm_vision_model", value=migrated_settings["llm_model"])

    # 4. Ensure Moodle staging MCP server entry exists when staging URL is configured
    staging_url = env.get("AGENTLAB_PILOT_STAGING_URL", "")
    if _is_real_value(staging_url):
        server_id = f"mcp_{product_id}_moodle"
        try:
            services.catalog.create_mcp_server(
                tenant_id=tenant_id,
                product_id=product_id,
                server_id=server_id,
                display_name=f"{product_display_name} Bridge",
                transport_url=staging_url,
                rate_limit_rpm=120,
                enabled=True,
            )
            created_entities.append(f"mcp_server:{tenant_id}/{server_id}")
        except RepoConflictError:
            pass

    services.audit_store.emit(
        trace_id=trace_id,
        actor_id="cli_env_migrator",
        role="platform_admin",
        tenant_id=tenant_id,
        product_id=product_id,
        action="web.env_migrate.completed",
        resource_type="web_console",
        resource_id=str(Path(env_path).name),
        outcome="success",
        metadata={
            "secrets_migrated_count": len(migrated_secrets),
            "settings_migrated_keys": sorted(migrated_settings.keys()),
            "created_entities": created_entities,
        },
    )

    return {
        "trace_id": trace_id,
        "data_dir": str(services.data_dir),
        "tenant_id": tenant_id,
        "product_id": product_id,
        "migrated_secrets": migrated_secrets,
        "skipped_placeholders": skipped_placeholders,
        "migrated_settings": migrated_settings,
        "created_entities": created_entities,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Migrate real secrets and non-secret settings from a .env file into AgentLab Web Console SQLite/Vault DBs."
    )
    parser.add_argument("--env-file", default="deploy/staging.env", help="Path to .env file")
    parser.add_argument("--tenant", default="enaex_brasil", help="Target tenant_id")
    parser.add_argument("--product", default="masclientadmin", help="Target product_id")
    parser.add_argument("--display-name", default="MAS Client Admin (Moodle 5)", help="Product display name")
    parser.add_argument("--data-dir", default=None, help="Override AGENTLAB_WEB_DATA_DIR")
    args = parser.parse_args(argv)

    summary = migrate_env_file(
        env_path=args.env_file,
        tenant_id=args.tenant,
        product_id=args.product,
        product_display_name=args.display_name,
        data_dir=args.data_dir,
    )
    print(json.dumps(summary, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
