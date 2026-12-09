from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import sys
from typing import Any
from wsgiref.simple_server import make_server

from backend.app.capabilities.runtime_store import SqliteRuntimeStore
from backend.app.connectors.http_connector import HttpOperationalConnector
from backend.app.connectors.secrets import InMemorySecretProvider
from backend.app.gateway.http_app import GatewayHTTPApp
from backend.app.gateway.service import McpGatewayService
from backend.app.gateway.store import SqliteGatewayStore
from backend.app.knowledge.service import KnowledgeService
from backend.app.knowledge.store import SqliteKnowledgeStore
from backend.app.mcp.auth import JwtRuntimeTokenVerifier, RuntimeAuthContext, issue_hs256_token
from backend.app.mcp.http_app import RuntimeHTTPApp
from backend.app.mcp.knowledge_http import KnowledgeHTTPApp
from backend.app.mcp.runtime import GovernedMCPRuntime
from backend.app.ops_console.http_app import OpsConsoleHTTPApp
from backend.app.ops_console.service import OpsConsoleService
from backend.app.support.agent import AutonomousSupportAgent
from backend.app.support.assisted_ops import AssistedOperationService, InMemoryAssistedProductAdapter
from backend.app.support.http_app import SupportHTTPApp
from backend.app.support.store import SqliteSupportStore

PLANES = (
    "control-plane-ops-console",
    "mcp-gateway",
    "knowledge-mcp",
    "operational-mcp-runtime",
    "support-agent",
)

DEPLOY_DIR = Path(__file__).resolve().parent


class _EnvTokenIssuer:
    def __init__(self, secret: str) -> None:
        self.secret = secret

    def issue_downstream_token(
        self,
        *,
        caller: RuntimeAuthContext,
        target_audience: str,
        target_server_id: str,
    ) -> str:
        del target_server_id
        return issue_hs256_token(
            secret=self.secret,
            issuer="agentlab_gateway_exchange",
            audience=target_audience,
            subject=caller.actor_id,
            customer_id=caller.customer_id,
            product_id=caller.product_id,
            environment=caller.environment,
            permissions=sorted(caller.permissions),
            roles=sorted(caller.roles),
        )


def build_plane_app(plane: str, *, data_dir: str | Path = ":memory:") -> Any:
    """Build any of the 5 trust-separated WSGI apps exposing /health/live, /health/ready, and /metrics."""
    if plane not in PLANES:
        raise ValueError(f"Unknown plane {plane!r}; expected one of {PLANES}")
    dev_secret = os.environ.get("AGENTLAB_DEV_JWT_SECRET", "agentlab-local-dev-secret-007")
    db_root = None if str(data_dir) == ":memory:" else Path(data_dir)

    def _db(name: str) -> str:
        if db_root is None:
            return ":memory:"
        db_root.mkdir(parents=True, exist_ok=True)
        return str(db_root / name)

    if plane == "mcp-gateway":
        store = SqliteGatewayStore(_db("gateway.db"))
        gw = McpGatewayService(store=store, token_issuer=_EnvTokenIssuer(dev_secret))
        verifier = JwtRuntimeTokenVerifier(
            expected_audience="agentlab_mcp_gateway",
            issuer_secrets={"agentlab_idp": dev_secret},
        )
        return GatewayHTTPApp(gateway=gw, verifier=verifier)

    if plane == "knowledge-mcp":
        k_store = SqliteKnowledgeStore(_db("knowledge.db"))
        k_svc = KnowledgeService(store=k_store)
        verifier = JwtRuntimeTokenVerifier(
            expected_audience="agentlab_knowledge_mcp",
            issuer_secrets={"agentlab_idp": dev_secret, "agentlab_gateway_exchange": dev_secret},
        )
        return KnowledgeHTTPApp(service=k_svc, verifier=verifier)

    if plane == "operational-mcp-runtime":
        r_store = SqliteRuntimeStore(_db("runtime.db"))
        connector = HttpOperationalConnector(secret_provider=InMemorySecretProvider())
        rt = GovernedMCPRuntime(store=r_store, connector=connector)
        verifier = JwtRuntimeTokenVerifier(
            expected_audience="agentlab_operational_mcp",
            issuer_secrets={"agentlab_idp": dev_secret, "agentlab_gateway_exchange": dev_secret},
        )
        return RuntimeHTTPApp(runtime=rt, verifier=verifier)

    if plane == "support-agent":
        s_store = SqliteSupportStore(_db("support.db"))
        gw_store = SqliteGatewayStore(_db("gateway.db"))
        gw = McpGatewayService(store=gw_store, token_issuer=_EnvTokenIssuer(dev_secret))
        from backend.app.gateway.client_bridge import GatewayKnowledgeClientAdapter

        agent = AutonomousSupportAgent(
            store=s_store,
            knowledge_client=GatewayKnowledgeClientAdapter(gw),
        )
        ops = AssistedOperationService(store=s_store, adapter=InMemoryAssistedProductAdapter())
        verifier = JwtRuntimeTokenVerifier(
            expected_audience="agentlab_support_agent",
            issuer_secrets={"agentlab_idp": dev_secret},
        )
        return SupportHTTPApp(agent=agent, assisted_ops=ops, verifier=verifier)

    # control-plane-ops-console
    gw_store = SqliteGatewayStore(_db("gateway.db"))
    gw = McpGatewayService(store=gw_store, token_issuer=_EnvTokenIssuer(dev_secret))
    k_svc = KnowledgeService(store=SqliteKnowledgeStore(_db("knowledge.db")))
    s_store = SqliteSupportStore(_db("support.db"))
    ops_svc = OpsConsoleService(knowledge_service=k_svc, gateway_service=gw, support_store=s_store)
    verifier = JwtRuntimeTokenVerifier(
        expected_audience="agentlab_ops_console",
        issuer_secrets={"agentlab_idp": dev_secret},
    )
    return OpsConsoleHTTPApp(service=ops_svc, verifier=verifier)


def validate_deployment_packaging() -> dict[str, Any]:
    """Offline validator verifying deploy/ manifests and /health/live, /health/ready, /metrics across all 5 planes."""
    dockerfile = DEPLOY_DIR / "Dockerfile"
    compose = DEPLOY_DIR / "docker-compose.yml"
    netpol = DEPLOY_DIR / "network-policies.yaml"
    for p in (dockerfile, compose, netpol):
        if not p.exists():
            raise FileNotFoundError(f"Missing deployment artifact: {p}")

    docker_txt = dockerfile.read_text(encoding="utf-8")
    compose_txt = compose.read_text(encoding="utf-8")
    netpol_txt = netpol.read_text(encoding="utf-8")

    assert "USER agentlab" in docker_txt, "Dockerfile must run as non-root user"
    assert "/health/ready" in docker_txt, "Dockerfile must define HEALTHCHECK on /health/ready"
    assert "kind: NetworkPolicy" in netpol_txt and "default-deny-all" in netpol_txt
    for plane in PLANES:
        assert f"{plane}:" in compose_txt, f"docker-compose.yml missing plane '{plane}'"

    plane_checks: dict[str, dict[str, Any]] = {}
    for plane in PLANES:
        app = build_plane_app(plane, data_dir=":memory:")
        st_live, _, live_body = app.handle_request("GET", "/health/live")
        st_ready, _, ready_body = app.handle_request("GET", "/health/ready")
        st_met, _, met_body = app.handle_request("GET", "/metrics?format=json")
        if st_live != 200 or st_ready != 200 or st_met != 200:
            raise RuntimeError(f"Plane {plane} failed probe check: live={st_live}, ready={st_ready}, metrics={st_met}")
        plane_checks[plane] = {
            "live": live_body["status"],
            "ready": ready_body["status"],
            "metrics_service": met_body["service"],
        }

    return {"status": "ok", "planes": plane_checks}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="AgentLab multi-plane launcher and deployment validator.")
    parser.add_argument("--check", action="store_true", help="Validate deploy manifests and all 5 plane probes offline.")
    parser.add_argument("--plane", default=os.environ.get("AGENTLAB_PLANE", "mcp-gateway"), choices=PLANES)
    parser.add_argument("--host", default=os.environ.get("AGENTLAB_HOST", "0.0.0.0"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("AGENTLAB_PORT", "8080")))
    parser.add_argument("--data-dir", default=os.environ.get("AGENTLAB_DATA_DIR", ":memory:"))
    args = parser.parse_args(argv)

    if args.check:
        report = validate_deployment_packaging()
        print(json.dumps(report, indent=2, sort_keys=True))
        return 0

    app = build_plane_app(args.plane, data_dir=args.data_dir)
    with make_server(args.host, args.port, app) as httpd:
        print(f"Serving AgentLab plane '{args.plane}' on http://{args.host}:{args.port}", flush=True)
        httpd.serve_forever()
    return 0


if __name__ == "__main__":
    sys.exit(main())
