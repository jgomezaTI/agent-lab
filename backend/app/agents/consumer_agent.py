from __future__ import annotations

from dataclasses import dataclass, field
import re
from typing import Any, Callable

from backend.app.mcp.client import MCPHttpClient

PlannerHook = Callable[[str, list[dict[str, Any]], dict[str, Any]], list[dict[str, Any]]]


def _tokenize(text: str) -> set[str]:
    return {tok for tok in re.findall(r"[a-z0-9]+", text.lower()) if len(tok) >= 3}


@dataclass
class ConsumerExecutionReport:
    status: str  # completed | capability_missing | degraded_halted
    trace_id: str
    discovered_tools: list[str] = field(default_factory=list)
    steps: list[dict[str, Any]] = field(default_factory=list)
    final_data: dict[str, Any] = field(default_factory=dict)
    message: str = ""
    queued_request_id: str = ""


class AutonomousMCPConsumerAgent:
    """Consumer agent discovering, selecting, composing, and recovering MCP tools dynamically.

    Uses ZERO hardcoded per-tool routing tables and communicates strictly via `MCPHttpClient`.
    """

    def __init__(
        self,
        *,
        client: MCPHttpClient,
        max_steps: int = 8,
        planner_hook: PlannerHook | None = None,
    ) -> None:
        self.client = client
        self.max_steps = max_steps
        self._planner_hook = planner_hook

    @staticmethod
    def _score_tool(query_tokens: set[str], tool: dict[str, Any]) -> int:
        tool_text = " ".join(
            [
                str(tool.get("name", "")).replace("_", " "),
                str(tool.get("description", "")),
                " ".join(str(k) for k in (tool.get("inputSchema", {}).get("properties", {}) or {}).keys()),
                " ".join(str(k) for k in (tool.get("outputSchema", {}).get("properties", {}) or {}).keys()),
            ]
        )
        tool_tokens = _tokenize(tool_text)
        return len(query_tokens & tool_tokens)

    @staticmethod
    def _build_arguments(tool: dict[str, Any], known_values: dict[str, Any]) -> dict[str, Any] | None:
        schema = tool.get("inputSchema") or {}
        props = schema.get("properties") or {}
        required = list(schema.get("required") or [])
        args: dict[str, Any] = {}
        for key in props:
            if key in known_values and known_values[key] is not None:
                args[key] = known_values[key]
        if any(req not in args for req in required):
            return None
        return args

    @staticmethod
    def _extract_values_from_output(data: Any, known_values: dict[str, Any]) -> None:
        """Harvest newly discovered scalar fields (e.g., course_id from courses list) for multi-tool chaining."""
        if isinstance(data, dict):
            for k, v in data.items():
                if isinstance(v, (str, int, float)) and k not in known_values:
                    known_values[k] = v
                elif isinstance(v, list) and v and isinstance(v[0], dict):
                    for item_k, item_v in v[0].items():
                        if isinstance(item_v, (str, int, float)) and item_k not in known_values:
                            known_values[item_k] = item_v

    def _plan_dynamically(
        self,
        *,
        query: str,
        tools: list[dict[str, Any]],
        known_values: dict[str, Any],
    ) -> list[dict[str, Any]]:
        if self._planner_hook is not None:
            return self._planner_hook(query, tools, dict(known_values))

        q_tokens = _tokenize(query)
        scored = [(self._score_tool(q_tokens, t), t) for t in tools]
        relevant = [t for score, t in sorted(scored, key=lambda pair: (-pair[0], pair[1]["name"])) if score > 0]
        if not relevant:
            return []

        # Order by dependency: tools whose required inputs are already available go first,
        # followed by tools whose required inputs appear in earlier tools' output schemas.
        ordered: list[dict[str, Any]] = []
        available_keys = set(known_values.keys())
        remaining = list(relevant)
        while remaining:
            progressed = False
            for candidate in list(remaining):
                req_keys = set((candidate.get("inputSchema") or {}).get("required") or [])
                if req_keys.issubset(available_keys):
                    ordered.append(candidate)
                    remaining.remove(candidate)
                    out_props = (candidate.get("outputSchema") or {}).get("properties") or {}
                    available_keys.update(out_props.keys())
                    for prop_schema in out_props.values():
                        if isinstance(prop_schema, dict) and isinstance(prop_schema.get("items"), dict):
                            available_keys.update((prop_schema["items"].get("properties") or {}).keys())
                    progressed = True
            if not progressed:
                break
        return ordered

    def _invoke_with_recovery(
        self,
        *,
        tool: dict[str, Any],
        arguments: dict[str, Any],
        trace_id: str,
        remaining_steps: int,
        steps_log: list[dict[str, Any]],
    ) -> tuple[bool, dict[str, Any]]:
        current_args = dict(arguments)
        attempts = 0
        max_attempts = min(3, max(1, remaining_steps))

        while attempts < max_attempts:
            attempts += 1
            http_status, rpc_resp = self.client.tools_call(tool["name"], current_args, trace_id=trace_id)
            if http_status != 200 or not isinstance(rpc_resp, dict):
                err_info = {"category": "connector_error", "retryable": False, "safe_message": "Runtime HTTP failure."}
                steps_log.append({"tool": tool["name"], "arguments": dict(current_args), "error": err_info})
                return False, err_info

            if "error" in rpc_resp:
                err_data = rpc_resp["error"].get("data") or {
                    "category": "internal_error",
                    "retryable": False,
                    "safe_message": rpc_resp["error"].get("message", "RPC error"),
                }
                steps_log.append({"tool": tool["name"], "arguments": dict(current_args), "error": err_data})
                return False, err_data

            result = rpc_resp.get("result") or {}
            if not result.get("isError", False):
                structured = result.get("structuredContent") or {}
                steps_log.append(
                    {
                        "tool": tool["name"],
                        "arguments": dict(current_args),
                        "status": "ok",
                        "source": structured.get("source", "connector"),
                        "tool_version": structured.get("tool_version", ""),
                    }
                )
                return True, structured

            err_data = result.get("structuredContent") or {}
            steps_log.append({"tool": tool["name"], "arguments": dict(current_args), "error": err_data})

            if not err_data.get("retryable", False):
                return False, err_data

            category = err_data.get("category")
            hint = err_data.get("hint") or {}
            schema_props = (tool.get("inputSchema") or {}).get("properties") or {}

            if category == "payload_too_large":
                suggested = int(hint.get("suggested_max_items") or 10)
                if "max_items" in schema_props:
                    current_args["max_items"] = suggested
                if "offset" in schema_props and "offset" not in current_args:
                    current_args["offset"] = 0
                elif "page" in schema_props and "page" not in current_args:
                    current_args["page"] = 1
                continue

            if category == "timeout":
                if "max_items" in schema_props:
                    prev = int(current_args.get("max_items") or 20)
                    current_args["max_items"] = max(1, prev // 2)
                continue

            return False, err_data

        return False, {"category": "quota_exceeded", "retryable": False, "safe_message": "Retry budget exhausted."}

    @staticmethod
    def _output_keys(tool: dict[str, Any]) -> set[str]:
        out_props = (tool.get("outputSchema") or {}).get("properties") or {}
        keys = set(out_props.keys())
        for prop_schema in out_props.values():
            if isinstance(prop_schema, dict) and isinstance(prop_schema.get("items"), dict):
                keys.update((prop_schema["items"].get("properties") or {}).keys())
        return keys

    def _plan_stages(
        self,
        *,
        query: str,
        tools: list[dict[str, Any]],
        known_values: dict[str, Any],
    ) -> list[list[dict[str, Any]]]:
        """Group relevant discovered tools into sequential stages, with compatible alternatives per stage."""
        ordered = self._plan_dynamically(query=query, tools=tools, known_values=known_values)
        stages: list[list[dict[str, Any]]] = []
        for tool in ordered:
            req_keys = frozenset((tool.get("inputSchema") or {}).get("required") or [])
            out_keys = self._output_keys(tool)
            matched_stage: list[dict[str, Any]] | None = None
            for stage in stages:
                primary = stage[0]
                p_req = frozenset((primary.get("inputSchema") or {}).get("required") or [])
                p_out = self._output_keys(primary)
                # Same required input contract & overlapping non-trivial output schema => alternative tool
                non_meta_overlap = (out_keys & p_out) - {"customer_id"}
                if req_keys == p_req and non_meta_overlap:
                    matched_stage = stage
                    break
            if matched_stage is not None:
                matched_stage.append(tool)
            else:
                stages.append([tool])
        return stages

    def handle_query(
        self,
        *,
        query: str,
        known_values: dict[str, Any] | None = None,
        trace_id: str = "",
        missing_capability_name: str = "",
    ) -> ConsumerExecutionReport:
        if not self.client.session_id:
            self.client.initialize(trace_id=trace_id)

        status, list_resp = self.client.tools_list(trace_id=trace_id)
        if status != 200 or not isinstance(list_resp, dict) or "result" not in list_resp:
            return ConsumerExecutionReport(
                status="degraded_halted",
                trace_id=trace_id,
                message="Unable to discover authorized capabilities from MCP runtime.",
            )

        tools = list(list_resp["result"].get("tools") or [])
        discovered_names = [t["name"] for t in tools]
        context_values = dict(known_values or {})
        stages = self._plan_stages(query=query, tools=tools, known_values=context_values)

        if not stages:
            requested_cap = missing_capability_name or "_".join(sorted(_tokenize(query))[:4]) or "unknown_capability"
            _, queued_resp = self.client.enqueue_capability_request(
                requested_capability=requested_cap,
                reason=f"No authorized runtime tool matched query: {query}",
                trace_id=trace_id,
            )
            req_id = str((queued_resp or {}).get("request_id", ""))
            return ConsumerExecutionReport(
                status="capability_missing",
                trace_id=trace_id,
                discovered_tools=discovered_names,
                queued_request_id=req_id,
                message=(
                    f"No authorized tool is currently available for this request; "
                    f"queued capability request '{requested_cap}' for control-plane review."
                ),
            )

        steps_log: list[dict[str, Any]] = []
        outputs: dict[str, Any] = {}
        for candidates in stages:
            stage_succeeded = False
            last_tool_name = candidates[0]["name"]
            last_outcome: dict[str, Any] = {}

            for tool in candidates:
                last_tool_name = tool["name"]
                if len(steps_log) >= self.max_steps:
                    return ConsumerExecutionReport(
                        status="degraded_halted",
                        trace_id=trace_id,
                        discovered_tools=discovered_names,
                        steps=steps_log,
                        final_data=outputs,
                        message="Consumer agent stopped at configured step budget.",
                    )

                args = self._build_arguments(tool, context_values)
                if args is None:
                    last_outcome = {
                        "category": "validation_error",
                        "safe_message": f"Insufficient parameters to invoke discovered tool '{tool['name']}'.",
                    }
                    continue

                ok, outcome = self._invoke_with_recovery(
                    tool=tool,
                    arguments=args,
                    trace_id=trace_id,
                    remaining_steps=self.max_steps - len(steps_log),
                    steps_log=steps_log,
                )
                last_outcome = outcome
                if ok:
                    outputs[tool["name"]] = outcome.get("data")
                    self._extract_values_from_output(outcome.get("data"), context_values)
                    stage_succeeded = True
                    break

            if not stage_succeeded:
                return ConsumerExecutionReport(
                    status="degraded_halted",
                    trace_id=trace_id,
                    discovered_tools=discovered_names,
                    steps=steps_log,
                    final_data=outputs,
                    message=(
                        f"Halted cleanly without fabricating data because '{last_tool_name}' "
                        f"failed ({last_outcome.get('category', 'error')}): {last_outcome.get('safe_message', '')}"
                    ),
                )

        return ConsumerExecutionReport(
            status="completed",
            trace_id=trace_id,
            discovered_tools=discovered_names,
            steps=steps_log,
            final_data=outputs,
            message=f"Completed query dynamically using {len(outputs)} discovered tool(s).",
        )
