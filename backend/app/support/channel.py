from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Callable
import uuid

from backend.app.audit.events import redact_text
from backend.app.knowledge.models import resolve_product_role
from backend.app.mcp.auth import RuntimeAuthContext
from backend.app.mcp.errors import RuntimeErrorException, SemanticRuntimeError

from .agent import AutonomousSupportAgent
from .config import SupportPolicyConfig
from .store import SqliteSupportStore

SlackIdentityResolver = Callable[[str, str], RuntimeAuthContext | None]


class ThreadMemoryStore:
    """Short-term thread memory scoped strictly by `(tenant_id, product_id, channel_id, thread_id)` (FR-015)."""

    def __init__(
        self,
        *,
        store: SqliteSupportStore,
        config: SupportPolicyConfig | None = None,
        clock: Callable[[], datetime] | None = None,
    ) -> None:
        self.store = store
        self.config = config or SupportPolicyConfig()
        self._clock = clock or (lambda: datetime.now(timezone.utc))

    def get_recent_turns(
        self,
        *,
        tenant_id: str,
        product_id: str,
        channel_id: str,
        thread_id: str,
    ) -> list[dict[str, Any]]:
        if not channel_id or not thread_id:
            return []
        return self.store.list_thread_turns(
            tenant_id=tenant_id,
            product_id=product_id,
            channel_id=channel_id,
            thread_id=thread_id,
            now_iso=self._clock().isoformat(),
        )

    def record_turn(
        self,
        *,
        tenant_id: str,
        product_id: str,
        channel_id: str,
        thread_id: str,
        actor_id: str,
        role: str,
        user_message: str,
        assistant_status: str,
        assistant_summary: str,
    ) -> None:
        if not channel_id or not thread_id:
            return
        expires_at = (self._clock() + timedelta(seconds=self.config.memory_ttl_seconds)).isoformat()
        # Store strictly redacted conversational context; NEVER store raw tokens, PII, or privileged tool payloads
        self.store.append_thread_turn(
            tenant_id=tenant_id,
            product_id=product_id,
            channel_id=channel_id,
            thread_id=thread_id,
            actor_id=actor_id,
            role=role,
            turn_payload={
                "user_message": redact_text(user_message)[:400],
                "assistant_status": assistant_status,
                "assistant_summary": redact_text(assistant_summary)[:240],
            },
            expires_at=expires_at,
            max_turns=self.config.max_turns,
        )


class SlackEventsChannelAdapter:
    """Slack-compatible HTTP Events adapter implementing `SupportChannelPort` with per-message identity (SC-011)."""

    def __init__(
        self,
        *,
        agent: AutonomousSupportAgent,
        memory: ThreadMemoryStore,
        identity_resolver: SlackIdentityResolver,
        default_product_version: str = "2.0.0",
        default_locale: str = "es",
    ) -> None:
        self.agent = agent
        self.memory = memory
        self.identity_resolver = identity_resolver
        self.default_product_version = default_product_version
        self.default_locale = default_locale

    def handle_inbound_event(
        self,
        payload: dict[str, Any],
        *,
        trace_id: str = "",
        auth_override: RuntimeAuthContext | None = None,
    ) -> tuple[int, dict[str, Any]]:
        evt_type = str(payload.get("type", "")).strip()
        resolved_trace = trace_id or f"trc_{uuid.uuid4().hex[:16]}"

        if evt_type == "url_verification":
            challenge = str(payload.get("challenge", "")).strip()
            if not challenge:
                raise RuntimeErrorException(
                    SemanticRuntimeError(
                        category="validation_error",
                        retryable=True,
                        safe_message="Slack url_verification requires non-empty 'challenge'.",
                        trace_id=resolved_trace,
                    )
                )
            return 200, {"challenge": challenge}

        if evt_type != "event_callback":
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="validation_error",
                    retryable=True,
                    safe_message=f"Unsupported Slack event type: {evt_type!r}.",
                    trace_id=resolved_trace,
                )
            )

        event = payload.get("event")
        if not isinstance(event, dict):
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="validation_error",
                    retryable=True,
                    safe_message="Slack event_callback requires an 'event' object.",
                    trace_id=resolved_trace,
                )
            )

        slack_user = str(event.get("user", "")).strip()
        channel_id = str(event.get("channel", "")).strip()
        thread_id = str(event.get("thread_ts") or event.get("ts") or "").strip()
        text = str(event.get("text", "")).strip()
        if not slack_user or not channel_id or not text:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="validation_error",
                    retryable=True,
                    safe_message="Slack message event requires 'user', 'channel', and 'text'.",
                    trace_id=resolved_trace,
                )
            )

        # Resolve fresh per-message caller identity (never inherit permissions from prior thread participants!)
        caller_auth = auth_override or self.identity_resolver(slack_user, resolved_trace)
        if caller_auth is None:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="authentication_failed",
                    retryable=False,
                    safe_message="Unable to resolve authenticated product identity for Slack sender.",
                    trace_id=resolved_trace,
                ),
                internal_reason=f"unknown_slack_user:{slack_user}",
            )

        # Fetch strictly same-actor thread history (or redacted non-privileged user prompts only)
        all_turns = self.memory.get_recent_turns(
            tenant_id=caller_auth.customer_id,
            product_id=caller_auth.product_id,
            channel_id=channel_id,
            thread_id=thread_id,
        )
        # Prevent any privileged response summary from leaking into a lower-privilege participant's context (SC-011)
        safe_history = [t for t in all_turns if t.get("actor_id") == caller_auth.actor_id]

        product_version = str(payload.get("product_version") or self.default_product_version)
        locale = str(payload.get("locale") or self.default_locale)
        answer = self.agent.answer_message(
            auth=caller_auth,
            message=text,
            product_version=product_version,
            locale=locale,
            context_params=dict(event.get("context_params") or {}),
            thread_history=safe_history,
        )
        try:
            role = resolve_product_role(caller_auth.roles)
        except PermissionError:
            role = "unknown"
        if answer.status != "denied" and role != "unknown":
            self.memory.record_turn(
                tenant_id=caller_auth.customer_id,
                product_id=caller_auth.product_id,
                channel_id=channel_id,
                thread_id=thread_id,
                actor_id=caller_auth.actor_id,
                role=role,
                user_message=text,
                assistant_status=answer.status,
                assistant_summary=answer.answer if answer.status == "grounded" else answer.status,
            )
        return 200, {
            "channel_id": channel_id,
            "thread_id": thread_id,
            "sender_actor_id": caller_auth.actor_id,
            "sender_role": role,
            "response": answer.to_dict(),
        }
