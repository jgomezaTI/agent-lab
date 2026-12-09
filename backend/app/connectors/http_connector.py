from __future__ import annotations

import http.client
import json
import socket
import ssl
import threading
import time
from typing import Any
from urllib.parse import quote, urlencode, urljoin, urlsplit

from backend.app.mcp.errors import RuntimeErrorException, SemanticRuntimeError

from .circuit_breaker import ConnectorCircuitBreaker
from .models import ConnectorResponse, OperationalConnectorBinding
from .ports import SecretProviderPort
from .secrets import SecretResolutionError, build_connector_auth_headers
from .ssrf_guard import EgressBlockedError, EgressPolicyGuard


class HttpOperationalConnector:
    """Approved customer HTTP connector enforcing SSRF/egress, isolated secrets, CB, and cancel propagation."""

    def __init__(
        self,
        *,
        secret_provider: SecretProviderPort,
        egress_guard: EgressPolicyGuard | None = None,
        circuit_breaker: ConnectorCircuitBreaker | None = None,
        max_redirects: int = 3,
        production_mode: bool = False,
    ) -> None:
        self.secret_provider = secret_provider
        self.egress_guard = egress_guard or EgressPolicyGuard()
        self.circuit_breaker = circuit_breaker or ConnectorCircuitBreaker()
        self.max_redirects = max_redirects
        self.production_mode = production_mode

    @staticmethod
    def _cb_key(binding: OperationalConnectorBinding) -> tuple[str, str, str, str]:
        return (binding.customer_id, binding.product_id, binding.environment, binding.binding_id)

    def invoke_method(
        self,
        *,
        binding: OperationalConnectorBinding,
        method_name: str,
        kwargs: dict[str, Any],
        timeout_seconds: float,
        trace_id: str,
        cancel_event: threading.Event | None = None,
    ) -> ConnectorResponse:
        if method_name not in binding.allowed_methods:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="permission_denied",
                    retryable=False,
                    safe_message=f"Connector method '{method_name}' is not allowed by binding policy.",
                    trace_id=trace_id,
                ),
                internal_reason=f"disallowed_connector_method:{method_name}",
            )

        if cancel_event is not None and cancel_event.is_set():
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="cancelled",
                    retryable=False,
                    safe_message="Invocation was cancelled before contacting downstream connector.",
                    trace_id=trace_id,
                ),
                internal_reason="cancelled_before_connector_call",
            )

        cb_key = self._cb_key(binding)
        retry_after = self.circuit_breaker.before_call(cb_key, cooldown_seconds=binding.cb_cooldown_seconds)
        if retry_after is not None:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="circuit_open",
                    retryable=False,
                    safe_message=(
                        "Downstream customer connector circuit breaker is temporarily open due to repeated failures."
                    ),
                    trace_id=trace_id,
                    retry_after_seconds=retry_after,
                    hint={"action": "halt_retries_and_inform_user"},
                ),
                internal_reason=f"circuit_open:{binding.binding_id}",
            )

        method_spec = binding.allowed_methods[method_name]
        effective_timeout = max(0.05, min(float(timeout_seconds), binding.timeout_seconds))

        # Parameterized path + query construction (strict URL escaping)
        safe_params = {k: quote(str(v), safe="") for k, v in kwargs.items() if v is not None}
        try:
            rendered_path = method_spec.path_template.format(**safe_params)
        except KeyError as exc:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="validation_error",
                    retryable=True,
                    safe_message=f"Missing required connector path parameter: {exc.args[0]}.",
                    trace_id=trace_id,
                ),
                internal_reason=f"missing_connector_path_param:{exc.args[0]}",
            ) from exc

        query_dict: dict[str, str] = {}
        allowed_q = set(method_spec.query_params)
        for key, value in kwargs.items():
            if value is None or key in {"timeout_seconds"}:
                continue
            if not allowed_q or key in allowed_q:
                query_dict[key] = str(value)

        base = binding.base_url.rstrip("/")
        if self.production_mode and urlsplit(base).scheme.lower() != "https":
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="permission_denied",
                    retryable=False,
                    safe_message="Plaintext HTTP customer API endpoints are forbidden in production mode (TLS required).",
                    trace_id=trace_id,
                ),
                internal_reason="production_mode_tls_required",
            )
        url = f"{base}{rendered_path}"
        if query_dict:
            sep = "&" if "?" in url else "?"
            url = f"{url}{sep}{urlencode(query_dict)}"

        try:
            auth_headers = build_connector_auth_headers(binding, self.secret_provider)
        except SecretResolutionError as exc:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="connector_error",
                    retryable=False,
                    safe_message="Customer connector credentials are unavailable in external secret storage.",
                    trace_id=trace_id,
                ),
                internal_reason=f"secret_resolution_failed:{exc}",
            ) from exc

        headers = {
            "Accept": "application/json",
            "User-Agent": "AgentLab-MCP-Runtime/0.1",
            "X-Trace-Id": trace_id,
            **auth_headers,
        }

        deadline = time.monotonic() + effective_timeout
        current_url = url

        try:
            for hop in range(self.max_redirects + 1):
                if cancel_event is not None and cancel_event.is_set():
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="cancelled",
                            retryable=False,
                            safe_message="Downstream connector request was cancelled.",
                            trace_id=trace_id,
                        ),
                        internal_reason="cancelled_during_connector_redirect",
                    )

                try:
                    scheme, hostname, port = self.egress_guard.validate_url(current_url, binding)
                except EgressBlockedError as exc:
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="egress_blocked",
                            retryable=False,
                            safe_message="Outbound network request was blocked by SSRF and egress allowlist policy.",
                            trace_id=trace_id,
                        ),
                        internal_reason=f"egress_blocked:{exc}",
                    ) from exc

                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    self.circuit_breaker.record_failure(cb_key, failure_threshold=binding.cb_failure_threshold)
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="timeout",
                            retryable=True,
                            safe_message="Downstream customer connector timed out before responding.",
                            trace_id=trace_id,
                            hint={"action": "retry_with_smaller_scope"},
                        ),
                        internal_reason="connector_deadline_exceeded",
                    )

                status, resp_headers, raw_body = self._execute_single_http_call(
                    scheme=scheme,
                    hostname=hostname,
                    port=port,
                    method=method_spec.http_method,
                    url=current_url,
                    headers=headers,
                    timeout_seconds=remaining,
                    trace_id=trace_id,
                    cancel_event=cancel_event,
                )

                if status in {301, 302, 303, 307, 308}:
                    location = resp_headers.get("location", "")
                    if not location or hop >= self.max_redirects:
                        raise RuntimeErrorException(
                            SemanticRuntimeError(
                                category="egress_blocked",
                                retryable=False,
                                safe_message="Redirect limit exceeded or missing redirect target.",
                                trace_id=trace_id,
                            ),
                            internal_reason="redirect_rejected",
                        )
                    current_url = urljoin(current_url, location)
                    continue

                if status >= 500 or status == 429:
                    self.circuit_breaker.record_failure(cb_key, failure_threshold=binding.cb_failure_threshold)
                    if status == 429:
                        retry_hdr = float(resp_headers.get("retry-after", "5") or "5")
                        raise RuntimeErrorException(
                            SemanticRuntimeError(
                                category="rate_limited",
                                retryable=True,
                                safe_message="Downstream customer service is rate limiting requests.",
                                trace_id=trace_id,
                                retry_after_seconds=max(0.1, retry_hdr),
                            ),
                            internal_reason=f"upstream_429:{binding.binding_id}",
                        )
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="connector_error",
                            retryable=True,
                            safe_message="Downstream customer connector returned a transient server error.",
                            trace_id=trace_id,
                            hint={"action": "retry_with_bounded_scope"},
                        ),
                        internal_reason=f"upstream_http_{status}:{binding.binding_id}",
                    )

                if status >= 400:
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="connector_error",
                            retryable=False,
                            safe_message="Downstream customer connector rejected the request.",
                            trace_id=trace_id,
                        ),
                        internal_reason=f"upstream_http_{status}:{binding.binding_id}",
                    )

                self.circuit_breaker.record_success(cb_key)
                parsed_data: Any = json.loads(raw_body.decode("utf-8")) if raw_body else {}
                cache_ctrl = resp_headers.get("cache-control", "").lower()
                no_store = "no-store" in cache_ctrl

                total_available: int | None = None
                if "x-total-count" in resp_headers:
                    try:
                        total_available = int(resp_headers["x-total-count"])
                    except ValueError:
                        total_available = None
                if isinstance(parsed_data, dict):
                    total_key = method_spec.total_field or "total_available"
                    if total_available is None and isinstance(parsed_data.get(total_key), int):
                        total_available = int(parsed_data[total_key])
                    items_key = method_spec.items_field or ("items" if "items" in parsed_data else "")
                    if items_key and items_key in parsed_data:
                        parsed_data = parsed_data[items_key]

                return ConnectorResponse(
                    data=parsed_data,
                    status_code=status,
                    no_store=no_store,
                    total_available=total_available,
                    headers=resp_headers,
                )

            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="egress_blocked",
                    retryable=False,
                    safe_message="Too many redirects from downstream connector.",
                    trace_id=trace_id,
                ),
                internal_reason="max_redirects_exceeded",
            )
        except RuntimeErrorException as exc:
            if exc.error.category == "timeout":
                self.circuit_breaker.record_failure(cb_key, failure_threshold=binding.cb_failure_threshold)
            raise

    def _execute_single_http_call(
        self,
        *,
        scheme: str,
        hostname: str,
        port: int,
        method: str,
        url: str,
        headers: dict[str, str],
        timeout_seconds: float,
        trace_id: str,
        cancel_event: threading.Event | None,
    ) -> tuple[int, dict[str, str], bytes]:
        parsed = urlsplit(url)
        target_path = parsed.path or "/"
        if parsed.query:
            target_path = f"{target_path}?{parsed.query}"

        conn: http.client.HTTPConnection
        if scheme == "https":
            conn = http.client.HTTPSConnection(
                hostname,
                port,
                timeout=timeout_seconds,
                context=ssl.create_default_context(),
            )
        else:
            conn = http.client.HTTPConnection(hostname, port, timeout=timeout_seconds)

        done_event = threading.Event()
        was_cancelled = threading.Event()

        def _watch_cancel() -> None:
            if cancel_event is None:
                return
            while not done_event.is_set():
                if cancel_event.wait(timeout=0.02):
                    was_cancelled.set()
                    sock = getattr(conn, "sock", None)
                    if sock is not None:
                        try:
                            sock.shutdown(socket.SHUT_RDWR)
                        except OSError:
                            pass
                    try:
                        conn.close()
                    except OSError:
                        pass
                    return

        watcher: threading.Thread | None = None
        if cancel_event is not None:
            watcher = threading.Thread(target=_watch_cancel, daemon=True)
            watcher.start()

        try:
            conn.request(method, target_path, headers=headers)
            response = conn.getresponse()
            raw = response.read()
            resp_headers = {k.lower(): v for k, v in response.getheaders()}
            return int(response.status), resp_headers, raw
        except (TimeoutError, socket.timeout) as exc:
            if was_cancelled.is_set() or (cancel_event is not None and cancel_event.is_set()):
                raise RuntimeErrorException(
                    SemanticRuntimeError(
                        category="cancelled",
                        retryable=False,
                        safe_message="Downstream connector request was cancelled.",
                        trace_id=trace_id,
                    ),
                    internal_reason="cancelled_socket_timeout",
                ) from exc
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="timeout",
                    retryable=True,
                    safe_message="Downstream customer connector timed out before responding.",
                    trace_id=trace_id,
                    hint={"action": "retry_with_smaller_scope"},
                ),
                internal_reason="connector_socket_timeout",
            ) from exc
        except (OSError, http.client.HTTPException) as exc:
            if was_cancelled.is_set() or (cancel_event is not None and cancel_event.is_set()):
                raise RuntimeErrorException(
                    SemanticRuntimeError(
                        category="cancelled",
                        retryable=False,
                        safe_message="Downstream connector request was cancelled after client disconnect.",
                        trace_id=trace_id,
                    ),
                    internal_reason="cancelled_socket_closed",
                ) from exc
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="connector_error",
                    retryable=True,
                    safe_message="Downstream customer connector is temporarily unreachable.",
                    trace_id=trace_id,
                    hint={"action": "retry_or_inform_user"},
                ),
                internal_reason=f"connector_transport_error:{type(exc).__name__}",
            ) from exc
        finally:
            done_event.set()
            try:
                conn.close()
            except OSError:
                pass
            if watcher is not None:
                watcher.join(timeout=0.5)
