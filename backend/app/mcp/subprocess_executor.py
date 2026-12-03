from __future__ import annotations

import json
from pathlib import Path
import queue
import subprocess
import sys
import tempfile
import threading
import time
from typing import Any, Callable

from backend.app.capabilities.integrity import DeployedToolPackage, validate_relative_file_map

from .auth import RuntimeAuthContext
from .errors import RuntimeErrorException, SemanticRuntimeError

_BOOTSTRAP_RUNNER = r"""
import http.client
import importlib
import json
import socket
import sys
import urllib.request

_proto_out = sys.stdout
_proto_in = sys.stdin
sys.stdout = sys.stderr

class DirectNetworkBlockedError(PermissionError):
    pass

def _blocked_network(*args, **kwargs):
    raise DirectNetworkBlockedError("Direct outbound network access from tool subprocess is forbidden; use host connector.")

socket.socket = _blocked_network
socket.create_connection = _blocked_network
socket.create_server = _blocked_network
urllib.request.urlopen = _blocked_network
urllib.request.OpenerDirector.open = _blocked_network
http.client.HTTPConnection = _blocked_network
http.client.HTTPSConnection = _blocked_network

class _HostConnectorProxy:
    def __getattr__(self, method_name):
        def _invoke(**kwargs):
            frame = {"rpc": "connector_call", "method": method_name, "kwargs": kwargs}
            _proto_out.write(json.dumps(frame, ensure_ascii=True) + "\n")
            _proto_out.flush()
            resp_line = _proto_in.readline()
            if not resp_line:
                raise RuntimeError("Host connector RPC channel closed unexpectedly")
            resp = json.loads(resp_line)
            if not resp.get("ok"):
                raise RuntimeError(resp.get("error", "Host connector error"))
            return resp.get("result")
        return _invoke

def _main():
    sys.path.insert(0, ".")
    init_line = _proto_in.readline()
    if not init_line:
        sys.exit(2)
    req = json.loads(init_line)
    entrypoint = req["entrypoint"]
    mod_name, fn_name = entrypoint.split(":", 1)
    try:
        mod = importlib.import_module(mod_name)
        fn = getattr(mod, fn_name)
        result = fn(
            req["context"],
            req["arguments"],
            _HostConnectorProxy(),
            timeout_seconds=req["timeout_seconds"],
        )
        _proto_out.write(json.dumps({"rpc": "tool_result", "data": result}, ensure_ascii=False) + "\n")
        _proto_out.flush()
    except DirectNetworkBlockedError as exc:
        _proto_out.write(json.dumps({"rpc": "tool_error", "error_type": "DirectNetworkBlockedError", "message": str(exc)}) + "\n")
        _proto_out.flush()
        sys.exit(1)
    except PermissionError as exc:
        _proto_out.write(json.dumps({"rpc": "tool_error", "error_type": "PermissionError", "message": str(exc)}) + "\n")
        _proto_out.flush()
        sys.exit(1)
    except ValueError as exc:
        _proto_out.write(json.dumps({"rpc": "tool_error", "error_type": "ValueError", "message": str(exc)}) + "\n")
        _proto_out.flush()
        sys.exit(1)
    except Exception as exc:
        _proto_out.write(json.dumps({"rpc": "tool_error", "error_type": type(exc).__name__, "message": str(exc)}) + "\n")
        _proto_out.flush()
        sys.exit(1)

if __name__ == "__main__":
    _main()
"""


class SubprocessToolExecutor:
    """Executes approved tool packages inside an isolated `python -I` subprocess per invocation (FR-006)."""

    @staticmethod
    def _kill_process(proc: subprocess.Popen[str]) -> None:
        if proc.poll() is None:
            try:
                proc.kill()
            except OSError:
                pass
            try:
                proc.wait(timeout=2.0)
            except subprocess.TimeoutExpired:
                pass

    def execute(
        self,
        *,
        package: DeployedToolPackage,
        auth_context: RuntimeAuthContext,
        arguments: dict[str, Any],
        connector_dispatch: Callable[[str, dict[str, Any], float], Any],
        timeout_seconds: float,
        cancel_event: threading.Event | None = None,
    ) -> dict[str, Any]:
        validate_relative_file_map(package.source_files, "source_files")
        effective_timeout = max(0.05, float(timeout_seconds))
        deadline = time.monotonic() + effective_timeout
        trace_id = auth_context.trace_id

        if cancel_event is not None and cancel_event.is_set():
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="cancelled",
                    retryable=False,
                    safe_message="Tool execution cancelled before subprocess launch.",
                    trace_id=trace_id,
                ),
                internal_reason="cancelled_before_subprocess",
            )

        with tempfile.TemporaryDirectory(prefix="agentlab_mcp_exec_") as tmp_dir:
            root = Path(tmp_dir).resolve()
            for rel_path, content in package.source_files.items():
                target = (root / rel_path).resolve()
                if not str(target).startswith(str(root)):
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="integrity_violation",
                            retryable=False,
                            safe_message="Tool package contains unsafe file path.",
                            trace_id=trace_id,
                        ),
                        internal_reason=f"path_escape:{rel_path}",
                    )
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(content, encoding="utf-8")

            scrubbed_env = {
                "PYTHONDONTWRITEBYTECODE": "1",
                "PYTHONNOUSERSITE": "1",
                "LANG": "C.UTF-8",
            }
            proc = subprocess.Popen(
                [sys.executable, "-I", "-u", "-c", _BOOTSTRAP_RUNNER],
                cwd=str(root),
                env=scrubbed_env,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                bufsize=1,
            )

            line_queue: queue.Queue[str | None] = queue.Queue()

            def _reader() -> None:
                assert proc.stdout is not None
                try:
                    for raw_line in proc.stdout:
                        line_queue.put(raw_line)
                finally:
                    line_queue.put(None)

            reader_thread = threading.Thread(target=_reader, daemon=True)
            reader_thread.start()

            # Pass ONLY verified caller scope (never raw bearer tokens)
            scoped_context = {
                "actor_id": auth_context.actor_id,
                "customer_id": auth_context.customer_id,
                "product_id": auth_context.product_id,
                "environment": auth_context.environment,
                "permissions": sorted(auth_context.permissions),
                "trace_id": auth_context.trace_id,
            }
            init_payload = {
                "entrypoint": package.effective_entrypoint(),
                "context": scoped_context,
                "arguments": arguments,
                "timeout_seconds": effective_timeout,
            }

            try:
                assert proc.stdin is not None
                proc.stdin.write(json.dumps(init_payload, ensure_ascii=False) + "\n")
                proc.stdin.flush()

                while True:
                    if cancel_event is not None and cancel_event.is_set():
                        self._kill_process(proc)
                        raise RuntimeErrorException(
                            SemanticRuntimeError(
                                category="cancelled",
                                retryable=False,
                                safe_message="Tool invocation cancelled following client disconnect.",
                                trace_id=trace_id,
                            ),
                            internal_reason="cancelled_during_subprocess_execution",
                        )

                    remaining = deadline - time.monotonic()
                    if remaining <= 0:
                        self._kill_process(proc)
                        raise RuntimeErrorException(
                            SemanticRuntimeError(
                                category="timeout",
                                retryable=True,
                                safe_message="Tool execution exceeded configured timeout and was terminated.",
                                trace_id=trace_id,
                                hint={"action": "retry_with_smaller_scope"},
                            ),
                            internal_reason=f"subprocess_timeout:{effective_timeout}s",
                        )

                    try:
                        line = line_queue.get(timeout=min(0.03, remaining))
                    except queue.Empty:
                        continue

                    if line is None:
                        # Subprocess exited without returning a tool_result frame
                        self._kill_process(proc)
                        raise RuntimeErrorException(
                            SemanticRuntimeError(
                                category="internal_error",
                                retryable=False,
                                safe_message="Isolated tool execution terminated unexpectedly.",
                                trace_id=trace_id,
                            ),
                            internal_reason=f"subprocess_eof_returncode:{proc.returncode}",
                        )

                    try:
                        msg = json.loads(line)
                    except json.JSONDecodeError as exc:
                        self._kill_process(proc)
                        raise RuntimeErrorException(
                            SemanticRuntimeError(
                                category="internal_error",
                                retryable=False,
                                safe_message="Isolated tool execution emitted invalid protocol frame.",
                                trace_id=trace_id,
                            ),
                            internal_reason=f"subprocess_invalid_json:{exc}",
                        ) from exc

                    rpc_kind = msg.get("rpc")
                    if rpc_kind == "connector_call":
                        method_name = str(msg.get("method", ""))
                        call_kwargs = dict(msg.get("kwargs") or {})
                        rem = deadline - time.monotonic()
                        if rem <= 0:
                            self._kill_process(proc)
                            raise RuntimeErrorException(
                                SemanticRuntimeError(
                                    category="timeout",
                                    retryable=True,
                                    safe_message="Tool execution timed out before connector dispatch.",
                                    trace_id=trace_id,
                                ),
                                internal_reason="timeout_before_connector_rpc",
                            )
                        try:
                            connector_result = connector_dispatch(method_name, call_kwargs, rem)
                        except RuntimeErrorException:
                            self._kill_process(proc)
                            raise
                        except Exception as exc:
                            self._kill_process(proc)
                            raise RuntimeErrorException(
                                SemanticRuntimeError(
                                    category="connector_error",
                                    retryable=False,
                                    safe_message="Approved customer connector call failed.",
                                    trace_id=trace_id,
                                ),
                                internal_reason=f"connector_dispatch_error:{type(exc).__name__}",
                            ) from exc

                        try:
                            proc.stdin.write(
                                json.dumps({"ok": True, "result": connector_result}, ensure_ascii=False) + "\n"
                            )
                            proc.stdin.flush()
                        except BrokenPipeError:
                            self._kill_process(proc)
                            raise RuntimeErrorException(
                                SemanticRuntimeError(
                                    category="internal_error",
                                    retryable=False,
                                    safe_message="Tool subprocess closed before receiving connector response.",
                                    trace_id=trace_id,
                                ),
                                internal_reason="subprocess_broken_pipe",
                            )
                        continue

                    if rpc_kind == "tool_result":
                        data = msg.get("data")
                        try:
                            proc.wait(timeout=1.0)
                        except subprocess.TimeoutExpired:
                            self._kill_process(proc)
                        if not isinstance(data, dict):
                            raise RuntimeErrorException(
                                SemanticRuntimeError(
                                    category="connector_error",
                                    retryable=False,
                                    safe_message="Tool returned non-object result.",
                                    trace_id=trace_id,
                                ),
                                internal_reason="tool_result_not_dict",
                            )
                        return data

                    if rpc_kind == "tool_error":
                        self._kill_process(proc)
                        err_type = str(msg.get("error_type", "RuntimeError"))
                        err_msg = str(msg.get("message", "Tool execution error"))
                        if err_type == "DirectNetworkBlockedError":
                            raise RuntimeErrorException(
                                SemanticRuntimeError(
                                    category="egress_blocked",
                                    retryable=False,
                                    safe_message="Direct outbound network access from tool code is blocked by policy.",
                                    trace_id=trace_id,
                                ),
                                internal_reason=f"direct_network_blocked:{err_msg}",
                            )
                        if err_type == "PermissionError":
                            raise RuntimeErrorException(
                                SemanticRuntimeError(
                                    category="permission_denied",
                                    retryable=False,
                                    safe_message="Caller lacks required permission for this capability.",
                                    trace_id=trace_id,
                                ),
                                internal_reason=f"tool_permission_error:{err_msg}",
                            )
                        if err_type == "ValueError":
                            raise RuntimeErrorException(
                                SemanticRuntimeError(
                                    category="validation_error",
                                    retryable=True,
                                    safe_message="Tool rejected invalid invocation parameters.",
                                    trace_id=trace_id,
                                ),
                                internal_reason=f"tool_value_error:{err_msg}",
                            )
                        raise RuntimeErrorException(
                            SemanticRuntimeError(
                                category="internal_error",
                                retryable=False,
                                safe_message="Tool execution failed safely inside isolated runtime.",
                                trace_id=trace_id,
                            ),
                            internal_reason=f"tool_error:{err_type}:{err_msg}",
                        )
            finally:
                self._kill_process(proc)
                for stream in (proc.stdin, proc.stdout, proc.stderr):
                    if stream is not None:
                        try:
                            stream.close()
                        except OSError:
                            pass
                reader_thread.join(timeout=0.5)
