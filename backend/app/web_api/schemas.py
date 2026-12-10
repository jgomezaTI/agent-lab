from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


RoleName = Literal[
    "end_user",
    "customer_admin",
    "operator",
    "approver",
    "auditor",
    "platform_admin",
]


class StrictWebModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class EmptyRequest(StrictWebModel):
    pass


class LoginRequest(StrictWebModel):
    email: str = Field(..., min_length=3)
    password: str = Field(..., min_length=1)


class WebSessionProjection(StrictWebModel):
    actor_id: str
    email: str
    roles: list[RoleName]
    tenant_ids: list[str]
    product_ids: list[str]
    csrf_token: str = Field(..., min_length=16)
    auth_method: Literal["oidc_jwt", "signed_cookie", "widget_proxy"]
    expires_at: str


class WebConfigMutationReceipt(StrictWebModel):
    resource_id: str
    version_token: str | None
    audit_event_id: str
    trace_id: str
    updated_at: str
    data: dict[str, Any]


class CreateProductRequest(StrictWebModel):
    tenant_id: str = Field(..., min_length=1)
    product_id: str = Field(..., pattern=r"^[a-z0-9][a-z0-9._-]{1,63}$")
    display_name: str = Field(..., min_length=1, max_length=120)
    description: str = Field(default="", max_length=1000)


class WebRepoCreateRequest(StrictWebModel):
    tenant_id: str = Field(..., min_length=1)
    product_id: str = Field(..., min_length=1)
    repo_id: str = Field(..., min_length=1)
    repo_url: str = Field(..., min_length=1)
    production_branch: str = Field(default="master")
    testing_branch: str = Field(default="testing")
    allowed_paths: list[str] = Field(..., min_length=1)
    forbidden_paths: list[str] = Field(default_factory=list)
    vault_token_ref: str = Field(..., min_length=1)
    languages: list[str] = Field(..., min_length=1)
    verification_profile: str = Field(..., min_length=1)
    dev_server_base_url: str | None = None
    dev_git_pull_path: str = Field(default="/gitPull")
    dev_git_pull_mode: Literal["auto_http", "manual_assisted"] = "manual_assisted"
    dev_auth_secret_ref: str | None = None
    review_routes: list[str] = Field(default_factory=list)


class WebRepoUpdateRequest(StrictWebModel):
    tenant_id: str = Field(..., min_length=1)
    product_id: str = Field(..., min_length=1)
    expected_version_token: str = Field(..., min_length=1)
    allowed_paths: list[str] | None = None
    forbidden_paths: list[str] | None = None
    dev_server_base_url: str | None = None
    dev_git_pull_path: str | None = None
    dev_git_pull_mode: Literal["auto_http", "manual_assisted"] | None = None
    dev_auth_secret_ref: str | None = None
    review_routes: list[str] | None = None


class WebRepoScanRequest(StrictWebModel):
    tenant_id: str = Field(..., min_length=1)
    product_id: str = Field(..., min_length=1)
    branch: str | None = None


class WebVaultWriteRequest(StrictWebModel):
    tenant_id: str = Field(..., min_length=1)
    product_id: str = Field(..., min_length=1)
    secret_ref: str = Field(..., pattern=r"^secret://[A-Za-z0-9._-]+/[A-Za-z0-9._/-]+$")
    provider: Literal["github", "moodle", "litellm", "dev_server", "slack", "siem", "generic"]
    secret_value: str = Field(..., min_length=1)


class WebVaultRefActionRequest(StrictWebModel):
    tenant_id: str = Field(..., min_length=1)
    secret_ref: str = Field(..., pattern=r"^secret://[A-Za-z0-9._-]+/[A-Za-z0-9._/-]+$")


class UploadManualRequest(StrictWebModel):
    tenant_id: str = Field(..., min_length=1)
    product_id: str = Field(..., min_length=1)
    title: str = Field(..., min_length=1, max_length=200)
    content: str = Field(..., min_length=1)
    format: Literal["markdown", "text", "latex"]
    version: str = Field(default="1.0")
    classification: str = Field(default="public")


class ManualLifecycleRequest(StrictWebModel):
    tenant_id: str = Field(..., min_length=1)
    reason: str = Field(..., min_length=3)
    sanitized_content: str | None = None


class CreateMcpServerRequest(StrictWebModel):
    tenant_id: str = Field(..., min_length=1)
    product_id: str = Field(..., min_length=1)
    server_id: str = Field(..., pattern=r"^[a-z0-9][a-z0-9._-]{1,63}$")
    display_name: str = Field(..., min_length=1, max_length=120)
    transport_url: str = Field(..., min_length=1)
    rate_limit_rpm: int = Field(default=60, ge=1)
    enabled: bool = True


class UpdateMcpServerRequest(StrictWebModel):
    tenant_id: str = Field(..., min_length=1)
    expected_version_token: str = Field(..., min_length=1)
    enabled: bool | None = None
    rate_limit_rpm: int | None = Field(default=None, ge=1)


class McpKillSwitchRequest(StrictWebModel):
    tenant_id: str = Field(..., min_length=1)
    enabled: bool
    expected_version_token: str = Field(..., min_length=1)
    reason: str = Field(..., min_length=3)


class CreateWebChangeRequest(StrictWebModel):
    tenant_id: str = Field(..., min_length=1)
    product_id: str = Field(..., min_length=1)
    repo_id: str | None = None
    message: str = Field(..., min_length=5)
    external_ticket_ref: str | None = None


class WebChangeActionRequest(StrictWebModel):
    tenant_id: str = Field(..., min_length=1)
    notes: str | None = None


class WebPromoteRequest(StrictWebModel):
    tenant_id: str = Field(..., min_length=1)
    expected_head_sha: str = Field(..., min_length=4)
    rationale: str = Field(..., min_length=5)


class WebDecisionRequest(StrictWebModel):
    tenant_id: str = Field(..., min_length=1)
    rationale: str = Field(..., min_length=5)


class WebChatRequest(StrictWebModel):
    tenant_id: str | None = None
    product_id: str = Field(..., min_length=1)
    message: str = Field(..., min_length=1, max_length=4000)
    channel: Literal["web_playground", "masclientadmin_widget"] = "web_playground"
    conversation_id: str | None = None
    simulated_role: RoleName | None = None
    confirmation_token: str | None = None


class WebChatCitation(StrictWebModel):
    document_id: str
    version: str
    section: str
    excerpt: str


class PendingConfirmation(StrictWebModel):
    confirmation_token: str
    action_summary: str
    target_entity: str


class WebChatResponse(StrictWebModel):
    answer: str
    status: Literal[
        "answered",
        "insufficient_evidence",
        "change_request_queued",
        "confirmation_required",
        "denied",
    ]
    citations: list[WebChatCitation]
    change_request_id: str | None
    pending_confirmation: PendingConfirmation | None
    trace_id: str
    estimated_cost_usd: float = Field(..., ge=0.0)
    latency_ms: float = Field(..., ge=0.0)
