from __future__ import annotations

from dataclasses import dataclass, field
import hashlib
import hmac
import os
from pathlib import Path
import secrets


def hash_local_password(password: str, salt: str = "agentlab-local-dev-v1") -> str:
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 100_000)
    return f"pbkdf2_sha256${salt}${digest.hex()}"


def verify_local_password(password: str, stored_hash: str) -> bool:
    parts = stored_hash.split("$")
    if len(parts) != 3 or parts[0] != "pbkdf2_sha256":
        return False
    expected = hash_local_password(password, salt=parts[1])
    return hmac.compare_digest(expected, stored_hash)


@dataclass(frozen=True)
class LocalUserAccount:
    actor_id: str
    email: str
    password_hash: str
    roles: tuple[str, ...]
    tenant_ids: tuple[str, ...]
    product_ids: tuple[str, ...] = ("*",)


def default_local_dev_users() -> tuple[LocalUserAccount, ...]:
    """Deterministic local development accounts (used only when production_mode=False)."""
    return (
        LocalUserAccount(
            actor_id="usr_platform_admin",
            email="admin@agentlab.local",
            password_hash=hash_local_password("admin1234"),
            roles=("platform_admin", "operator", "approver", "auditor"),
            tenant_ids=("enaex_brasil", "mas_internal"),
            product_ids=("*",),
        ),
        LocalUserAccount(
            actor_id="usr_customer_admin",
            email="customer@enaex.local",
            password_hash=hash_local_password("customer1234"),
            roles=("customer_admin", "operator"),
            tenant_ids=("enaex_brasil",),
            product_ids=("masclientadmin", "*"),
        ),
        LocalUserAccount(
            actor_id="usr_approver",
            email="approver@agentlab.local",
            password_hash=hash_local_password("approver1234"),
            roles=("approver", "auditor"),
            tenant_ids=("enaex_brasil", "mas_internal"),
            product_ids=("*",),
        ),
        LocalUserAccount(
            actor_id="usr_auditor",
            email="auditor@agentlab.local",
            password_hash=hash_local_password("auditor1234"),
            roles=("auditor",),
            tenant_ids=("enaex_brasil",),
            product_ids=("*",),
        ),
        LocalUserAccount(
            actor_id="usr_end_user",
            email="user@enaex.local",
            password_hash=hash_local_password("user1234"),
            roles=("end_user",),
            tenant_ids=("enaex_brasil",),
            product_ids=("masclientadmin",),
        ),
        LocalUserAccount(
            actor_id="usr_tenant_beta",
            email="admin@beta.local",
            password_hash=hash_local_password("beta1234"),
            roles=("customer_admin", "operator", "approver"),
            tenant_ids=("tenant_beta",),
            product_ids=("beta_app", "*"),
        ),
    )


@dataclass(frozen=True)
class WebApiConfig:
    data_dir: Path
    vault_master_key: str
    session_secret: str
    production_mode: bool = False
    live_adapters: bool = False
    llm_base_url: str = "https://api.openai.com/v1"
    llm_model: str = "gpt-4o-mini"
    llm_vision_model: str = "gpt-4o-mini"
    github_api_base_url: str = "https://api.github.com"
    cookie_name: str = "agentlab_session"
    session_ttl_seconds: int = 3600
    oidc_audience: str = "agentlab-web-console"
    oidc_dev_hs256_secrets: dict[str, str] = field(default_factory=dict)
    frontend_dist_dir: Path | None = None
    local_users: tuple[LocalUserAccount, ...] = field(default_factory=default_local_dev_users)
    allow_local_login: bool = True

    @classmethod
    def from_env(cls, *, data_dir: str | Path | None = None) -> "WebApiConfig":
        repo_root = Path(__file__).resolve().parents[3]
        prod = os.environ.get("AGENTLAB_PRODUCTION_MODE", "false").lower() in {"1", "true", "yes"}
        resolved_data = Path(
            data_dir or os.environ.get("AGENTLAB_WEB_DATA_DIR") or (repo_root / ".agentlab" / "web_console")
        )
        vault_key = os.environ.get("AGENTLAB_VAULT_MASTER_KEY") or (
            "" if prod else "agentlab-local-dev-vault-master-key-32bytes!"
        )
        session_secret = os.environ.get("AGENTLAB_WEB_SESSION_SECRET") or (
            "" if prod else secrets.token_hex(32)
        )
        if prod and (len(vault_key) < 32 or len(session_secret) < 32):
            raise ValueError(
                "AGENTLAB_VAULT_MASTER_KEY and AGENTLAB_WEB_SESSION_SECRET (>= 32 chars) are required in production_mode"
            )
        dist_env = os.environ.get("AGENTLAB_FRONTEND_DIST_DIR")
        dist_dir = Path(dist_env) if dist_env else (repo_root / "frontend" / "dist")
        live_env = os.environ.get("AGENTLAB_LIVE_ADAPTERS", "").strip().lower()
        live_adapters = prod if not live_env else live_env in {"1", "true", "yes"}
        llm_base = os.environ.get("AGENTLAB_LLM_BASE_URL", "https://api.openai.com/v1").strip()
        llm_model = os.environ.get("AGENTLAB_LLM_MODEL", "gpt-4o-mini").strip()
        llm_vision = os.environ.get("AGENTLAB_LLM_VISION_MODEL", llm_model).strip()
        gh_base = os.environ.get("AGENTLAB_GITHUB_API_BASE_URL", "https://api.github.com").strip()
        return cls(
            data_dir=resolved_data,
            vault_master_key=vault_key,
            session_secret=session_secret,
            production_mode=prod,
            live_adapters=live_adapters,
            llm_base_url=llm_base,
            llm_model=llm_model,
            llm_vision_model=llm_vision,
            github_api_base_url=gh_base,
            frontend_dist_dir=dist_dir,
            allow_local_login=not prod,
        )
