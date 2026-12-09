from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
import hmac
import time
from typing import Callable, Mapping

from backend.app.mcp.errors import RuntimeErrorException, SemanticRuntimeError


@dataclass(frozen=True)
class SlackWebhookSecretConfig:
    """Cryptographic signing configuration supporting zero-downtime dual-key rotation (FR-008)."""

    primary_secret: str
    previous_secret: str | None = None
    previous_secret_expires_at: str | None = None
    replay_window_seconds: int = 300

    def __post_init__(self) -> None:
        if not self.primary_secret or not self.primary_secret.strip():
            raise ValueError("primary_secret must be non-empty")
        if self.replay_window_seconds < 1:
            raise ValueError("replay_window_seconds must be >= 1")


class SlackSignatureVerifier:
    """Verifies Slack HMAC-SHA256 request signatures and anti-replay timestamp windows pre-parse (FR-008, SC-004)."""

    def __init__(
        self,
        *,
        config: SlackWebhookSecretConfig,
        wall_clock: Callable[[], float] | None = None,
    ) -> None:
        self.config = config
        self._clock = wall_clock or time.time

    @staticmethod
    def _header(headers: Mapping[str, str], name: str) -> str:
        target = name.lower()
        for k, v in headers.items():
            if k.lower() == target:
                return v.strip()
        return ""

    @staticmethod
    def compute_signature(signing_secret: str, timestamp: str | int, raw_body: bytes) -> str:
        basestring = f"v0:{timestamp}:".encode("utf-8") + raw_body
        digest = hmac.new(signing_secret.encode("utf-8"), basestring, hashlib.sha256).hexdigest()
        return f"v0={digest}"

    def sign_request(
        self,
        raw_body: bytes,
        *,
        timestamp: int | None = None,
        use_previous_secret: bool = False,
    ) -> dict[str, str]:
        ts = int(timestamp if timestamp is not None else self._clock())
        secret = (
            self.config.previous_secret
            if (use_previous_secret and self.config.previous_secret)
            else self.config.primary_secret
        )
        return {
            "X-Slack-Request-Timestamp": str(ts),
            "X-Slack-Signature": self.compute_signature(secret, ts, raw_body),
        }

    def _previous_secret_active(self, now_epoch: float) -> bool:
        if not self.config.previous_secret:
            return False
        if not self.config.previous_secret_expires_at:
            return True
        exp_dt = datetime.fromisoformat(self.config.previous_secret_expires_at)
        if exp_dt.tzinfo is None:
            exp_dt = exp_dt.replace(tzinfo=timezone.utc)
        return now_epoch <= exp_dt.timestamp()

    def verify_raw_request(
        self,
        *,
        headers: Mapping[str, str],
        raw_body: bytes,
        trace_id: str,
    ) -> None:
        ts_raw = self._header(headers, "X-Slack-Request-Timestamp")
        sig_raw = self._header(headers, "X-Slack-Signature")
        if not ts_raw or not sig_raw:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="authentication_failed",
                    retryable=False,
                    safe_message="Missing required Slack webhook signature headers.",
                    trace_id=trace_id,
                ),
                internal_reason="missing_slack_signature_headers",
            )
        try:
            ts_val = int(ts_raw)
        except ValueError as exc:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="authentication_failed",
                    retryable=False,
                    safe_message="Invalid Slack request timestamp header.",
                    trace_id=trace_id,
                ),
                internal_reason="invalid_slack_timestamp",
            ) from exc

        now = float(self._clock())
        if abs(now - ts_val) > self.config.replay_window_seconds:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="authentication_failed",
                    retryable=False,
                    safe_message="Slack webhook timestamp is outside the permitted anti-replay window.",
                    trace_id=trace_id,
                ),
                internal_reason="slack_timestamp_outside_replay_window",
            )

        expected_primary = self.compute_signature(self.config.primary_secret, ts_raw, raw_body)
        if hmac.compare_digest(sig_raw, expected_primary):
            return

        if self._previous_secret_active(now) and self.config.previous_secret:
            expected_prev = self.compute_signature(self.config.previous_secret, ts_raw, raw_body)
            if hmac.compare_digest(sig_raw, expected_prev):
                return

        raise RuntimeErrorException(
            SemanticRuntimeError(
                category="authentication_failed",
                retryable=False,
                safe_message="Invalid Slack webhook cryptographic signature.",
                trace_id=trace_id,
            ),
            internal_reason="invalid_slack_signature",
        )
