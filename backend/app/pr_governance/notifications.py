from __future__ import annotations

from datetime import datetime, timezone
import json
import secrets
from typing import Protocol
import urllib.error
import urllib.request

from backend.app.audit.events import redact_text
from backend.app.audit.structured import SqliteStructuredAuditStore

from .dev_server import validate_dev_server_egress
from .models import ChangeLifecycleNotification


class NotificationChannelPort(Protocol):
    """Port delivering redacted lifecycle notifications to originating channels (FR-007)."""

    channel_name: str

    def send(self, notification: ChangeLifecycleNotification) -> bool:
        ...


class InMemoryNotificationChannel:
    """Offline test double capturing redacted lifecycle notifications."""

    def __init__(self, channel_name: str = "mas_ticketera") -> None:
        self.channel_name = channel_name
        self.delivered: list[ChangeLifecycleNotification] = []

    def send(self, notification: ChangeLifecycleNotification) -> bool:
        self.delivered.append(notification)
        return True


class HttpWebhookNotificationChannel:
    """Stdlib HTTPS webhook notification channel for mas-ticketera or Slack with SSRF protection."""

    def __init__(
        self,
        *,
        channel_name: str,
        webhook_url: str,
        auth_token: str | None = None,
        production_mode: bool = True,
        timeout_seconds: float = 5.0,
    ) -> None:
        self.channel_name = channel_name
        self.webhook_url = validate_dev_server_egress(webhook_url, production_mode=production_mode)
        self._auth_token = auth_token
        self.timeout_seconds = float(timeout_seconds)

    def send(self, notification: ChangeLifecycleNotification) -> bool:
        payload = json.dumps(notification.to_dict(), sort_keys=True, ensure_ascii=True).encode("utf-8")
        headers = {"Content-Type": "application/json", "Accept": "application/json"}
        if self._auth_token:
            headers["Authorization"] = f"Bearer {self._auth_token}"
        req = urllib.request.Request(self.webhook_url, data=payload, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=self.timeout_seconds) as resp:
                return 200 <= resp.status < 300
        except (urllib.error.URLError, TimeoutError, OSError):
            return False


class ChangeNotificationDispatcher:
    """Dispatches redacted lifecycle updates back to mas_ticketera, Slack, or Web Console."""

    def __init__(
        self,
        *,
        audit_store: SqliteStructuredAuditStore,
        channels: dict[str, NotificationChannelPort] | None = None,
    ) -> None:
        self.audit_store = audit_store
        self.channels: dict[str, NotificationChannelPort] = dict(channels or {})

    def register_channel(self, channel: NotificationChannelPort) -> None:
        self.channels[channel.channel_name] = channel

    def notify(
        self,
        *,
        channel: str,
        event_type: str,
        tenant_id: str,
        product_id: str,
        request_id: str,
        trace_id: str,
        actor_id: str,
        role: str,
        summary: str,
        external_ticket_ref: str | None = None,
        pr_url: str | None = None,
        dev_server_url: str | None = None,
    ) -> ChangeLifecycleNotification:
        notif = ChangeLifecycleNotification(
            notification_id=f"ntf_{secrets.token_hex(8)}",
            channel=channel,
            event_type=event_type,
            tenant_id=tenant_id,
            product_id=product_id,
            request_id=request_id,
            trace_id=trace_id,
            summary=redact_text(summary)[:1000],
            external_ticket_ref=external_ticket_ref,
            pr_url=pr_url,
            dev_server_url=dev_server_url,
            sent_at=datetime.now(timezone.utc).isoformat(),
        )
        adapter = self.channels.get(channel)
        delivered = adapter.send(notif) if adapter is not None else False
        self.audit_store.emit(
            trace_id=trace_id,
            actor_id=actor_id,
            role=role,
            tenant_id=tenant_id,
            product_id=product_id,
            action="notification.dispatch",
            resource_type="notification",
            resource_id=notif.notification_id,
            outcome="allowed" if delivered or adapter is None else "failed",
            after_state=notif.to_dict(),
            metadata={"delivered": delivered, "channel": channel, "event_type": event_type},
        )
        return notif
