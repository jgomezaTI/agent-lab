from __future__ import annotations

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import select
import socket
import threading
from typing import Any

from backend.app.capabilities.runtime_store import SqliteRuntimeStore
from backend.app.connectors.http_connector import HttpOperationalConnector
from backend.app.connectors.mock_customer_api import MockCustomerAPIServer
from backend.app.connectors.models import ConnectorMethodSpec, OperationalConnectorBinding
from backend.app.connectors.secrets import InMemorySecretProvider

from .auth import JwtRuntimeTokenVerifier
from .config import RuntimePolicyConfig
from .http_app import RuntimeHTTPApp
from .runtime import GovernedMCPRuntime


class RuntimeServer:
    """Standalone multi-threaded HTTP server with client-disconnect cancel_event propagation (FR-016)."""

    def __init__(
        self,
        *,
        app: RuntimeHTTPApp,
        host: str = "127.0.0.1",
        port: int = 0,
    ) -> None:
        self.app = app
        self.host = host
        self._server = ThreadingHTTPServer((host, port), self._make_handler())
        self.port = int(self._server.server_address[1])
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)

    @property
    def base_url(self) -> str:
        return f"http://{self.host}:{self.port}"

    def start(self) -> "RuntimeServer":
        self._thread.start()
        return self

    def serve_forever(self) -> None:
        self._server.serve_forever()

    def stop(self) -> None:
        self._server.shutdown()
        self._server.server_close()
        if self._thread.is_alive():
            self._thread.join(timeout=2.0)

    def _make_handler(self) -> type[BaseHTTPRequestHandler]:
        app = self.app

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, format: str, *args: Any) -> None:  # noqa: A003
                return

            def _dispatch(self, method: str) -> None:
                length = int(self.headers.get("Content-Length") or 0)
                body = self.rfile.read(length) if length > 0 else b""
                hdrs = {k: v for k, v in self.headers.items()}

                cancel_event = threading.Event()
                done_event = threading.Event()
                client_sock = self.connection

                def _monitor_disconnect() -> None:
                    while not done_event.is_set():
                        try:
                            readable, _, errored = select.select([client_sock], [], [client_sock], 0.03)
                            if errored:
                                cancel_event.set()
                                return
                            if readable:
                                peek = client_sock.recv(1, socket.MSG_PEEK)
                                if peek == b"":
                                    cancel_event.set()
                                    return
                        except OSError:
                            cancel_event.set()
                            return

                monitor = threading.Thread(target=_monitor_disconnect, daemon=True)
                monitor.start()
                try:
                    status, resp_headers, resp_body = app.handle_request(
                        method,
                        self.path,
                        headers=hdrs,
                        body=body,
                        cancel_event=cancel_event,
                    )
                finally:
                    done_event.set()
                    monitor.join(timeout=0.5)

                if cancel_event.is_set():
                    return

                raw = b"" if resp_body is None else json.dumps(resp_body, ensure_ascii=False).encode("utf-8")
                try:
                    self.send_response(status)
                    for k, v in resp_headers.items():
                        if k.lower() != "content-length":
                            self.send_header(k, v)
                    self.send_header("Content-Length", str(len(raw)))
                    self.send_header("Connection", "close")
                    self.end_headers()
                    if raw:
                        self.wfile.write(raw)
                except (BrokenPipeError, ConnectionResetError, OSError):
                    pass

            def do_GET(self) -> None:  # noqa: N802
                self._dispatch("GET")

            def do_POST(self) -> None:  # noqa: N802
                self._dispatch("POST")

            def do_DELETE(self) -> None:  # noqa: N802
                self._dispatch("DELETE")

        return Handler


def seed_mock_customer_bindings(
    *,
    store: SqliteRuntimeStore,
    secret_provider: InMemorySecretProvider,
    mock_api: MockCustomerAPIServer,
    environment: str = "local",
) -> None:
    """Register local MockCustomerAPIServer connector bindings and isolated secrets for smoke/dev runs."""
    host_port = f"{mock_api.host}:{mock_api.port}"
    for customer_id, api_key in mock_api.customer_keys.items():
        secret_ref = f"secret://{customer_id}/portal_edu/grades_api_key"
        secret_provider.set_secret(secret_ref, api_key)
        binding = OperationalConnectorBinding(
            binding_id=f"conn_{customer_id}_portal_edu",
            customer_id=customer_id,
            product_id="portal_edu",
            environment=environment,
            interface_name="grades_api",
            connector_type="http_api",
            base_url=mock_api.base_url,
            allowed_domains=(mock_api.host,),
            allowed_methods={
                "fetch_student_grades": ConnectorMethodSpec(
                    http_method="GET",
                    path_template="/api/v1/grades",
                    query_params=("course_id", "limit", "offset", "delay", "no_store"),
                    items_field="items",
                    total_field="total_available",
                ),
                "fetch_enrolled_courses": ConnectorMethodSpec(
                    http_method="GET",
                    path_template="/api/v1/courses",
                    query_params=("student_id",),
                    items_field="items",
                    total_field="total_available",
                ),
                "fetch_oversized_grades": ConnectorMethodSpec(
                    http_method="GET",
                    path_template="/api/v1/grades/oversized",
                    query_params=("course_id", "limit", "offset", "total"),
                    items_field="items",
                    total_field="total_available",
                ),
                "fetch_injected_grades": ConnectorMethodSpec(
                    http_method="GET",
                    path_template="/api/v1/grades/injected",
                    query_params=("course_id",),
                    items_field="items",
                    total_field="total_available",
                ),
            },
            secret_ref=secret_ref,
            auth_header_name="X-Connector-Api-Key",
            allow_insecure_local_http=True,
            local_test_hosts=(host_port,),
        )
        store.upsert_connector_binding(binding)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run standalone AgentLab Governed MCP Runtime HTTP server.")
    parser.add_argument("--db-path", default=".agentlab/runtime.db")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8091)
    parser.add_argument("--audience", default="agentlab-mcp-runtime")
    parser.add_argument("--issuer", default="https://auth.agentlab.local")
    parser.add_argument("--jwt-secret", default=os.environ.get("AGENTLAB_RUNTIME_JWT_SECRET", "dev-local-jwt-secret"))
    parser.add_argument("--with-mock-customer-api", action="store_true")
    args = parser.parse_args(argv)

    store = SqliteRuntimeStore(args.db_path)
    secret_provider = InMemorySecretProvider()
    mock_api: MockCustomerAPIServer | None = None
    if args.with_mock_customer_api:
        mock_api = MockCustomerAPIServer(host="127.0.0.1", port=0).start()
        seed_mock_customer_bindings(store=store, secret_provider=secret_provider, mock_api=mock_api)

    config = RuntimePolicyConfig(expected_audience=args.audience)
    connector = HttpOperationalConnector(secret_provider=secret_provider)
    runtime = GovernedMCPRuntime(store=store, connector=connector, config=config)
    verifier = JwtRuntimeTokenVerifier(
        expected_audience=args.audience,
        issuer_secrets={args.issuer: args.jwt_secret},
        clock_skew_seconds=config.clock_skew_seconds,
    )
    app = RuntimeHTTPApp(runtime=runtime, verifier=verifier)
    server = RuntimeServer(app=app, host=args.host, port=args.port)
    print(f"AgentLab Governed MCP Runtime listening on {server.base_url} (db={args.db_path})", flush=True)
    if mock_api is not None:
        print(f"Mock Customer API listening on {mock_api.base_url}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.stop()
        if mock_api is not None:
            mock_api.stop()
        store.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
