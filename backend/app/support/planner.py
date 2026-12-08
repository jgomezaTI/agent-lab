from __future__ import annotations

import json
import re
from typing import Any

from backend.app.llm.ports import LLMProviderPort, LLMRequest

_CONVALIDATION_RE = re.compile(
    r"(?i)\b(?:convalidaci[oó]n|convalidar|homologaci[oó]n|homologar|auto[- ]?convalid|credit\s+transfer\s+auto)\b"
)
_LIVE_STATE_KEYWORDS = (
    "mis notas",
    "mi nota",
    "my grades",
    "my score",
    "notas actuales",
    "current grades",
    "mis cursos",
    "enrolled courses",
    "estoy en riesgo",
    "at risk",
    "notas de ",
    "grades of ",
    "grades for ",
    "estado de ",
)
_DOC_POLICY_KEYWORDS = (
    "regla",
    "reglas",
    "manual",
    "politica",
    "política",
    "policy",
    "rule",
    "rules",
    "riesgo",
    "reprobar",
    "fail",
    "failing",
    "error",
    "err-",
    "apelaci",
    "appeal",
    "plazo",
    "deadline",
    "como ",
    "cómo ",
    "how ",
    "procedimiento",
    "procedure",
    "matricula",
    "matrícula",
    "enrollment",
    "clave",
    "password",
    "confidencial",
    "confidential",
    "restringid",
    "restricted",
)
_COURSE_ID_RE = re.compile(r"\b([A-Z]{2,6}-\d{2,4})\b")
_STUDENT_ID_RE = re.compile(r"\b(stu_[A-Za-z0-9_-]+)\b")


def _tokenize(text: str) -> set[str]:
    norm = text.lower().translate(str.maketrans("áéíóúüñ", "aeiouun"))
    return {tok for tok in re.findall(r"[a-z0-9]+", norm) if len(tok) >= 3}


class SupportPlanner:
    """Autonomous support turn planner (deterministic schema/knowledge baseline + optional 003 LLM hook)."""

    def __init__(self, *, llm_provider: LLMProviderPort | None = None, model_name: str = "") -> None:
        self.llm_provider = llm_provider
        self.model_name = model_name

    def extract_entities(
        self,
        *,
        message: str,
        context_params: dict[str, Any],
        thread_history: list[dict[str, Any]],
    ) -> dict[str, Any]:
        merged = dict(context_params)
        # Extract explicit IDs from current message
        cm = _COURSE_ID_RE.search(message)
        if cm and "course_id" not in merged:
            merged["course_id"] = cm.group(1)
        sm = _STUDENT_ID_RE.search(message)
        if sm and "student_id" not in merged:
            merged["student_id"] = sm.group(1)

        # Follow-up continuity: harvest safe course_id from recent thread turns (never permissions!)
        if "course_id" not in merged:
            for turn in reversed(thread_history):
                prev_msg = str(turn.get("user_message", ""))
                prev_m = _COURSE_ID_RE.search(prev_msg)
                if prev_m:
                    merged["course_id"] = prev_m.group(1)
                    break
        return merged

    def build_refinement_query(self, original_query: str, refinement_index: int) -> str:
        tokens = sorted(_tokenize(original_query))
        if refinement_index == 1:
            # Drop noisy stop-words and keep top content terms
            stop = {"como", "cual", "para", "puedo", "tengo", "estoy", "sobre", "what", "when", "with", "that", "this", "from", "the"}
            core = [t for t in tokens if t not in stop]
            return " ".join(core[:8]) if core else original_query
        # Second refinement: expand key stems
        expanded = [t[:5] if len(t) > 5 else t for t in tokens[:6]]
        return " ".join(expanded) if expanded else original_query

    def plan_turn(
        self,
        *,
        message: str,
        available_operational_tools: list[dict[str, Any]],
        context_params: dict[str, Any],
        thread_history: list[dict[str, Any]],
    ) -> dict[str, Any]:
        # Optional live LLM planner path (003 integration) with deterministic fallback
        if self.llm_provider is not None and self.model_name:
            try:
                tool_summaries = [
                    {
                        "name": t.get("name"),
                        "description": t.get("description"),
                        "required": (t.get("inputSchema") or {}).get("required", []),
                    }
                    for t in available_operational_tools
                ]
                resp = self.llm_provider.invoke(
                    LLMRequest(
                        system_prompt=(
                            "You are a governed support planner. Return strict JSON with keys: "
                            "action ('escalate'|'clarify'|'execute'), need_knowledge (bool), "
                            "operational_tools (list of tool names), clarification_question (str)."
                        ),
                        user_payload=json.dumps(
                            {
                                "message": message,
                                "tools": tool_summaries,
                                "context_params": context_params,
                            },
                            ensure_ascii=False,
                        ),
                        model_name=self.model_name,
                        max_output_tokens=256,
                        temperature=0.0,
                        timeout_seconds=5.0,
                        role="support_planner",
                        json_mode=True,
                    )
                )
                parsed = json.loads(resp.content)
                if isinstance(parsed, dict) and parsed.get("action") in {"escalate", "clarify", "execute"}:
                    parsed["entities"] = self.extract_entities(
                        message=message, context_params=context_params, thread_history=thread_history
                    )
                    return parsed
            except Exception:
                pass

        # Deterministic schema-driven offline planner
        if _CONVALIDATION_RE.search(message):
            return {
                "action": "escalate",
                "reason": "excluded_mvp_convalidation",
                "need_knowledge": False,
                "operational_tools": [],
                "entities": {},
            }

        entities = self.extract_entities(
            message=message,
            context_params=context_params,
            thread_history=thread_history,
        )
        low = message.lower()
        wants_live = any(kw in low for kw in _LIVE_STATE_KEYWORDS)
        wants_doc = any(kw in low for kw in _DOC_POLICY_KEYWORDS) or not wants_live

        selected_tools: list[dict[str, Any]] = []
        if wants_live and available_operational_tools:
            q_tokens = _tokenize(message)
            # Score discovered tools dynamically from their schemas/descriptions (zero hardcoded routing table)
            scored = []
            for tool in available_operational_tools:
                desc_text = " ".join(
                    [
                        str(tool.get("name", "")).replace("_", " "),
                        str(tool.get("description", "")),
                        " ".join((tool.get("inputSchema") or {}).get("properties", {}).keys()),
                        " ".join((tool.get("outputSchema") or {}).get("properties", {}).keys()),
                    ]
                )
                overlap = len(q_tokens & _tokenize(desc_text))
                # Also map Spanish 'notas'/'cursos' -> English schema fields 'grades'/'courses'
                if ("nota" in low or "calificaci" in low or "riesgo" in low) and "grade" in desc_text.lower():
                    overlap += 3
                if ("curso" in low or "inscri" in low) and "course" in desc_text.lower():
                    overlap += 2
                if overlap > 0:
                    scored.append((overlap, tool))
            scored.sort(key=lambda pair: (-pair[0], pair[1]["name"]))

            # Check if required inputs exist or can be chained via another discovered tool
            available_keys = set(entities.keys())
            for _, tool in scored:
                req = set((tool.get("inputSchema") or {}).get("required") or [])
                if req.issubset(available_keys):
                    selected_tools.append(tool)
                    out_props = (tool.get("outputSchema") or {}).get("properties") or {}
                    available_keys.update(out_props.keys())
                    for prop_schema in out_props.values():
                        if isinstance(prop_schema, dict) and isinstance(prop_schema.get("items"), dict):
                            available_keys.update((prop_schema["items"].get("properties") or {}).keys())

            # If live state is clearly requested, tools exist, yet required params are missing -> ask concise clarification!
            if not selected_tools and scored:
                top_tool = scored[0][1]
                missing_req = sorted(
                    set((top_tool.get("inputSchema") or {}).get("required") or []) - set(entities.keys())
                )
                return {
                    "action": "clarify",
                    "need_knowledge": False,
                    "operational_tools": [],
                    "missing_fields": missing_req,
                    "clarification_question": (
                        f"Para consultar esta información necesito que me indiques: {', '.join(missing_req)}."
                    ),
                    "entities": entities,
                }

        return {
            "action": "execute",
            "need_knowledge": wants_doc,
            "need_operational": wants_live,
            "operational_tools": selected_tools,
            "entities": entities,
        }
