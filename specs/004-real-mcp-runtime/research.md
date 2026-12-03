# Phase 0 Research: Governed Real MCP Runtime & Operational Connector Plane

**Feature**: `004-real-mcp-runtime`  
**Date**: 2026-12-03  
**Spec**: [spec.md](./spec.md)

## Research Objectives

Resolve all architectural, protocol, security, isolation, storage, resilience, and interoperability choices required to deliver an independently operable, production-aligned MCP runtime without violating AgentLab's Constitution (Principles I–VII), runtime/control-plane separation (`test_runtime_boundary.py`), or zero-mandatory-dependency Python 3.12+ standard-library baseline.

---

## Decision 1: MCP Streamable HTTP (JSON-RPC 2.0) + REST Interoperability Transport

- **Decision**: Implement a transport-neutral core (`GovernedMCPRuntime`) exposed simultaneously via:
  1. **MCP Streamable HTTP** (`POST /mcp`, optional `DELETE /mcp` session close) speaking JSON-RPC 2.0 with MCP lifecycle/tool methods (`initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`) and negotiated `MCP-Protocol-Version` / `Mcp-Session-Id` headers.
  2. **REST Interoperability Endpoints** (`/v1/runtime/tools`, `/v1/runtime/tools/{name}/invoke`, `/v1/runtime/deployments/activate`, `/v1/runtime/deployments/{name}/revoke`, `/v1/runtime/deployments/{name}/rollback`, `/v1/runtime/audit/{trace_id}`, `/v1/runtime/health`).
  3. **Zero-dependency stdlib WSGI HTTP app** (`RuntimeHTTPApp` in `backend/app/mcp/http_app.py`) matching `003`'s `ControlPlaneHTTPApp` pattern (sync in-process testability via `handle_request(...)` AND real HTTP serving via `ThreadingHTTPServer` in `backend/app/mcp/server.py`), plus an optional thin FastAPI adapter (`backend/app/mcp/fastapi_router.py`) when FastAPI is installed.
  4. **Real MCP HTTP Client** (`MCPHttpClient` in `backend/app/mcp/client.py`) using `urllib.request` so autonomous consumer agents and integration tests exercise real wire-level Streamable HTTP JSON-RPC 2.0 calls (including socket-level disconnect cancellation).
- **Rationale**:
  - Satisfies `FR-001` (Streamable HTTP + REST over one transport-neutral internal contract; `stdio` explicitly out of scope).
  - Keeps `pyproject.toml` free of mandatory third-party dependencies (`dependencies = []`), enabling deterministic offline CI while staying 100% wire-compatible with external MCP Streamable HTTP clients (Cursor, Claude, Antigravity, LangGraph, custom agents).
  - Reuses the exact `handle_request()` + WSGI + optional FastAPI pattern already proven in `003-llm-and-api-control-plane`.
- **Alternatives Considered**:
  - *Official `mcp` Python SDK (`fastmcp` / `mcp.server`) as mandatory dependency*: Rejected for core baseline because it introduces external network/package dependency drift (`pydantic`, `anyio`, `starlette`, `uvicorn`) and complicates custom per-request audience validation, trace-scoped loop guards, and semantic error envelopes; a future thin adapter can wrap `GovernedMCPRuntime` if needed.
  - *`stdio` MCP server only*: Rejected by clarification (`Session 2026-12-03`) because multi-customer enterprise runtime deployments require network-authenticated Streamable HTTP with explicit token audience enforcement.

---

## Decision 2: Audience-Bound Signed Token Authentication & Zero Token Passthrough

- **Decision**:
  - Define a `RuntimeTokenVerifierPort` Protocol (`backend/app/mcp/auth.py`) producing an immutable `RuntimeAuthContext` (with `actor_id`, `issuer`, `audience`, `customer_id`, `product_id`, `environment`, `permissions`, `roles`, `trace_id`, `agent_id`, `session_id`, `token_jti`, `expires_at`).
  - Provide a zero-dependency stdlib **HS256 (HMAC-SHA256) JWT Verifier** (`JwtRuntimeTokenVerifier`) with strict verification order:
    1. Reject missing/malformed `Authorization: Bearer <token>` immediately (HTTP 401 before touching tool registry or connectors).
    2. Decode JWT header and enforce strict algorithm allowlist (`alg == "HS256"` only; explicitly reject `alg: "none"`, `RS256` key-confusion, or unknown `alg`).
    3. Verify HMAC-SHA256 signature with `hmac.compare_digest` keyed by configured `kid`/issuer key.
    4. Validate `iss` against trusted issuers allowlist, `aud` against the runtime's explicit `expected_audience` (supporting both string and list `aud` claims), `sub` (`actor_id` non-empty), `exp` and optional `nbf` with configurable bounded clock skew (`clock_skew_seconds=30`).
    5. Extract and validate mandatory scope claims (`customer_id`, `product_id`, `environment`, `permissions`, `roles`).
  - Enforce **Zero Token Passthrough (`FR-005`)**: `RuntimeAuthContext` NEVER carries the raw Bearer string into tool execution or connector layers. Downstream connectors resolve isolated customer credentials strictly via `SecretProviderPort` keyed by `OperationalConnectorBinding.secret_ref` (with `EnvSecretProvider` and `InMemorySecretProvider` reference adapters).
- **Rationale**:
  - Directly prevents confused-deputy and cross-runtime token replay attacks (`FR-004`, `FR-005`, `SC-002`, `SC-003`).
  - Keeping verification behind `RuntimeTokenVerifierPort` allows enterprise deployments to plug in an OIDC/JWKS (`RS256`/`ES256`) adapter without changing a single line of runtime authorization logic.
- **Alternatives Considered**:
  - *Static opaque token lookup table (`StaticTokenAuthenticator` from `003`)*: Insufficient for `004` because `FR-004` explicitly requires cryptographic signature verification, `alg` downgrade rejection, `iss`/`sub`/`aud` verification, and `exp`/`nbf` clock-skew validation.
  - *Forwarding caller JWT directly to customer APIs*: Explicitly prohibited by `FR-005` and Constitution III.

---

## Decision 3: Isolated Per-Invocation Subprocess Execution with Host-Mediated Connector RPC

- **Decision**:
  - Execute every approved tool invocation inside a fresh isolated subprocess (`backend/app/mcp/subprocess_executor.py`) launched with `python -I` (isolated mode: ignores `PYTHONPATH`, user site-packages, and inherited environment variables) and a minimal scrubbed environment (`{"PYTHONDONTWRITEBYTECODE": "1", "PYTHONNOUSERSITE": "1", "LANG": "C.UTF-8"}`) inside an ephemeral `tempfile.TemporaryDirectory`.
  - Materialize only the digest-verified `source_files` from `DeployedToolPackage` after re-validating relative paths (no `..`, no symlinks, no absolute paths).
  - **Defense-in-depth network lock**: Before importing the tool entrypoint (`tool_impl:<tool_name>`), the bootstrap harness installs a guarded socket/urllib blocker inside the subprocess so generated code cannot open raw TCP/UDP sockets or invoke `urllib`/`http.client` directly.
  - **Host-Mediated Connector RPC Bridge**: Pass a dynamic `_HostConnectorProxy` object as the `connector` argument (matching `002`/`003` `tool_generator.py`'s exact signature `def <tool_name>(context, payload, connector, timeout_seconds=...) -> dict`). When the tool calls `connector.<method>(**kwargs)`:
    1. The proxy writes a newline-delimited JSON RPC frame `{"rpc": "connector_call", "method": ..., "kwargs": ...}` to dedicated pipe FD (or framed stdout while stderr captures logs).
    2. The host validates `<method>` against the tool's approved `OperationalConnectorBinding`, computes remaining deadline `remaining = deadline - time.monotonic()`, enforces SSRF/egress, rate limits, circuit breaker, and isolated secret credentials, invokes the approved customer connector, and writes `{"ok": true, "result": ...}` or `{"ok": false, "error": ...}` back to subprocess stdin.
    3. On timeout or `cancel_event` (e.g., client HTTP disconnect), the host immediately closes the in-flight downstream HTTP connection/socket AND terminates the subprocess (`proc.kill()`, `proc.wait()`) and cleans up the temp directory, emitting a `cancelled` or `timeout` audit event (`FR-016`, `SC-012`).
- **Rationale**:
  - Satisfies `FR-006` and the clarification decision: zero shared mutable memory between invocations or customers, immediate process termination on timeout/cancel, zero direct network access from generated code, and 100% native compatibility with artifacts generated by `002`/`003`'s `ToolGeneratorAgent`.
  - Reuses the proven `python -I` + scrubbed-env pattern from `002`'s `SubprocessSandboxRunner`, cleanly separated inside `backend/app/mcp/` without importing `backend.app.orchestration`.
- **Alternatives Considered**:
  - *In-process `exec()` / `importlib` execution*: Rejected by clarification (`Session 2026-12-03`) because Python modules share process memory, global state, and cannot be cleanly force-terminated on runaway loops or client disconnects.
  - *Docker/microVM per call as local baseline*: Rejected for local/CI baseline due to high operational complexity and cold-start overhead; however, defining a `ToolExecutorPort` Protocol allows a container/Firecracker executor adapter to replace `SubprocessToolExecutor` transparently in production.

---

## Decision 4: Strict Contract Validation, No-Truncation `payload_too_large` Policy & Indirect Prompt-Injection Defense

- **Decision**:
  - **Input Contract Validation (`FR-009`)**: Implement a deterministic JSON Schema subset validator (`backend/app/mcp/contracts.py`) supporting `type`, `required`, `properties`, `additionalProperties`, `enum`, `minimum`/`maximum`, `minLength`/`maxLength`, `minItems`/`maxItems`, `pattern`, and nested objects/arrays. Validate all invocation arguments BEFORE spawning the tool subprocess or contacting any connector; invalid inputs return `SemanticRuntimeError(category="validation_error", retryable=True, hint=...)`.
  - **Output Projection & Strict No-Truncation Bounds (`FR-010`)**:
    1. After the tool returns raw data, project every object recursively to ONLY properties declared in `manifest.output_schema` (stripping undeclared/internal fields when `additionalProperties` is `false` or absent).
    2. Validate the projected output against `manifest.output_schema`.
    3. Check item counts across declared array fields against effective `max_items` (and check connector metadata such as `total_available` / `has_more` if the downstream response signaled overflow) AND check UTF-8 serialized JSON byte size against `max_payload_bytes`.
    4. **Never truncate unilaterally**: if `item_count > max_items`, `total_available > max_items` without explicit pagination acceptance, or `payload_bytes > max_payload_bytes`, return `SemanticRuntimeError(category="payload_too_large", retryable=True, safe_message=..., total_available=..., hint={"max_items_limit": ..., "max_payload_bytes": ..., "suggested_max_items": ..., "pagination_hint": ...})`.
  - **Untrusted Data & Indirect Prompt Injection Defense (`FR-012`)**:
    1. Redact credential/secret and restricted PII patterns in all string fields using `backend.app.audit.events.redact_value` before returning output to the consumer agent.
    2. Scan tool descriptions (at discovery/activation) and output strings (at invocation) with a deterministic `UntrustedDataGuard` (`backend/app/mcp/content_guard.py`) detecting prompt-injection directives (e.g., `"ignore previous instructions"`, `"ignora las reglas"`, system-role spoofing, tool-call/exfiltration imperatives).
    3. Encapsulate tool outputs in a structured untrusted-data envelope (`{"data": <projected_redacted_payload>, "content_trust": "untrusted_external_data", "injection_signals_detected": [...], "provenance": {...}}` plus MCP text block wrapped with explicit `<untrusted_tool_output tool="..." version="...">...</untrusted_tool_output>` boundary markers) and emit a security audit event whenever injection signals or redacted secrets are detected.
- **Rationale**:
  - Directly satisfies `FR-009`, `FR-010`, `FR-012`, `SC-004`, and the clarification requiring two-stage bounded retrieval instead of silent data loss via unilateral truncation.
- **Alternatives Considered**:
  - *Silent truncation with `truncated=true` flag*: Explicitly rejected by user clarification (`Session 2026-12-03`) because silently dropping records misleads consumer agents into assuming results are complete; explicit retryable `payload_too_large` forces bounded follow-up queries.
  - *Adding `jsonschema` pip dependency*: Rejected to maintain zero mandatory dependencies; a well-tested stdlib validator covers 100% of AgentLab tool schema constructs deterministically.

---

## Decision 5: SSRF/Egress Guard, Multi-Scope Rate Limits, 3-State Circuit Breaker & Partitioned Read Cache

- **Decision**:
  - **Approved Connector Plane (`backend/app/connectors/`)**:
    - `CustomerConnectorPort` Protocol + `HttpOperationalConnector` using stdlib `urllib.request` / `http.client` with an explicit `EgressPolicyGuard` (`backend/app/connectors/ssrf_guard.py`):
      - Validates URL scheme (`https` mandatory in `staging`/`production`; `http` allowed ONLY when `allow_insecure_local_http=True` in `local`/`sandbox`).
      - Extracts hostname, resolves all DNS addresses via `socket.getaddrinfo`, parses via `ipaddress.ip_address`, and rejects `is_private`, `is_loopback`, `is_link_local`, `is_multicast`, `is_reserved`, `is_unspecified` (and IPv4-mapped IPv6 equivalents), unless the exact `host:port` is explicitly listed in an opt-in local test allowlist (`local`/`sandbox` environments only).
      - Enforces exact customer domain allowlist from `OperationalConnectorBinding.allowed_domains`.
      - Uses a custom `urllib.request.HTTPRedirectHandler` that intercepts every `3xx` redirect and re-validates the redirect target URL against scheme + domain allowlist + resolved IP policy before following (blocking cross-domain or internal-IP redirects with `egress_blocked`).
      - Attaches ONLY connector-specific headers/credentials resolved from `SecretProviderPort` (e.g., `X-Customer-Service-Key` or connector-scoped Bearer token from external secret manager) and asserts that caller token values never appear in outbound headers.
      - Supports cooperative cancellation (`cancel_event`) by closing the underlying socket/connection immediately when the client disconnects or invocation deadline expires.
  - **Configurable Protection Defaults (`RuntimePolicyConfig`)** (from `Session 2026-12-03` clarification):
    - `max_calls_per_trace = 10` (configurable)
    - `max_identical_failures = 2` (configurable)
    - `tool_timeout_seconds = 10.0` (configurable per runtime and overridable downward per tool)
    - `cb_failure_threshold = 5` consecutive connector failures/timeouts, `cb_cooldown_seconds = 30.0` (3-state `closed` → `open` → `half_open` single-probe state machine in `backend/app/connectors/circuit_breaker.py`)
    - `cache_ttl_seconds = 60.0`, `cache_max_entries = 1000` (configurable opt-in LRU+TTL cache in `backend/app/mcp/cache.py`)
  - **Multi-Scope Rate Limiting & Trace Loop Guard (`backend/app/mcp/guards.py`)**:
    - Sliding-window / token-bucket limiters scoped independently at 3 levels: `(caller/session)`, `(customer_id, product_id, environment, tool_name)`, and `(connector binding_id)`.
    - Per-trace `TraceLoopGuard` tracking `(trace_id, total_calls)` and `(trace_id, tool_name, canonical_args_hash, error_category)` to halt runaway agent loops at `max_calls_per_trace` or `max_identical_failures` with `SemanticRuntimeError(category="quota_exceeded", retryable=False)`.
  - **Strictly Partitioned Opt-In Read Cache (`backend/app/mcp/cache.py`)**:
    - Opt-in per tool (`cache_policy.enabled == True`), strictly **prohibited** for `risk_level != "read_only"` (`sensitive_read`, `write`, `irreversible`) or downstream responses containing `Cache-Control: no-store`.
    - Key tuple: `(customer_id, product_id, environment, sha256(sorted(effective_permissions)), tool_name, tool_version, sha256(canonical_json(arguments)))`.
    - Immediate slot purge (`invalidate_slot(customer_id, product_id, environment, tool_name)`) invoked atomically inside every `activate`, `revoke`, and `rollback` operation.
- **Rationale**:
  - Satisfies `FR-008`, `FR-011`, `FR-013`, `FR-014`, `FR-016`, `SC-006`, `SC-007`, `SC-010`, `SC-011`, and `SC-012` with fully configurable bounds and zero cross-tenant leakage.
- **Alternatives Considered**:
  - *Redis as mandatory cache/rate-limiter*: Rejected for baseline to preserve zero-dependency local/CI operability; interfaces (`ReadCachePort`, `RateLimiterPort`, `CircuitBreakerPort`) allow Redis-backed distributed adapters in multi-replica production deployments.

---

## Decision 6: Independent Durable Runtime Store & Role-Based Atomic Lifecycle Controls

- **Decision**:
  - Implement `SqliteRuntimeStore` (`backend/app/capabilities/runtime_store.py`) backed by its own dedicated SQLite WAL database (`runtime.db`, strictly separate from `003`'s `control_plane.db` so the runtime operates with 100% availability even if the control plane DB/service is offline — `FR-003`, `SC-009`).
  - Store immutable versioned `DeployedToolPackage` rows keyed by `(customer_id, product_id, environment, name, version)` alongside a mutable `tool_deployment_slots` pointer table (`active_version`, `status` in `{"active", "revoked", "deprecated"}`, `updated_at`, `updated_by`) and an append-only `lifecycle_events`, `pending_capability_requests`, and `runtime_audit_events` log.
  - **Cryptographic Integrity Re-Verification (`FR-002`)**: Implement `compute_package_digest(...)` in `backend/app/capabilities/integrity.py` matching `002`/`003`'s exact canonical JSON SHA-256 algorithm (without importing `backend.app.orchestration`). Verify on BOTH `activate` AND every `load`/cold-start/rollback:
    1. `approval_decision.decision == "approved"` and `approval_decision.decided_by` non-empty and `approval_decision.package_digest == package.package_digest`.
    2. Recomputed SHA-256 of `(proposal_id, source_commit, graph_id, revision_number, manifest, source_files, test_files)` equals `package.package_digest` using `hmac.compare_digest`.
    3. Lifecycle state is not `deprecated`/`drift`/`rejected`.
    4. Any failure rejects activation/load deterministically and emits a high-severity `integrity_violation` audit event.
  - **Role-Based Atomic Lifecycle Operations (`FR-017`)**:
    - Any authenticated caller whose verified `RuntimeAuthContext` holds `runtime_operator` or `approver` role AND matches the target `(customer_id, product_id, environment)` scope may execute:
      - `activate(package)`: verifies prior human approval + digest integrity, persists immutable version row, atomically swaps `tool_deployment_slots.active_version` inside `BEGIN IMMEDIATE`, purges slot cache, records `actor_id` in `lifecycle_events` and `runtime_audit_events`.
      - `revoke(tool_name, reason)`: atomically marks slot `status="revoked"` and `active_version=None` inside `BEGIN IMMEDIATE`, purges slot cache immediately, records `actor_id`.
      - `rollback(tool_name, target_version, reason)`: looks up previously approved immutable version row, re-verifies its digest & approval integrity, atomically swaps `active_version = target_version` and `status = "active"` inside `BEGIN IMMEDIATE`, purges slot cache, records `actor_id`.
    - **In-flight version consistency (`SC-012`)**: At invocation start, the runtime snapshots the immutable `DeployedToolPackage` reference bound to the active version before launching the subprocess; concurrent revocation or rollback immediately changes all subsequent calls while the in-flight invocation completes safely under its bound version snapshot (never re-activating the revoked slot).
  - **Backward Compatibility with `001` Registry**: `SqliteRuntimeStore` implements a compatible `discover(context, name=None)` projection adhering to `contracts/capability-registry.schema.json` while keeping `InMemoryCapabilityRegistry`, `MockGateway`, and `MockRuntime` untouched so all 104 existing tests continue passing without regressions.
- **Rationale**:
  - Satisfies `FR-002`, `FR-003`, `FR-017`, `SC-005`, `SC-009`, and `SC-012` with deterministic atomic ACID transitions and zero user-binding lock-in.
- **Alternatives Considered**:
  - *Sharing `003`'s `control_plane.db`*: Rejected because it violates `FR-003` (runtime independence when control plane is unavailable) and Constitution II/III.
  - *Binding revocation/rollback to original approver user ID*: Explicitly rejected by user clarification (`Session 2026-12-03`) in favor of general role-based authorization (`runtime_operator` or `approver`) within scope.

---

## Decision 7: Strict Control-Plane Separation & Dynamic Autonomous Consumer Integration

- **Decision**:
  - **Physical & AST Import Boundary**: All runtime code resides exclusively in `backend/app/mcp/`, `backend/app/capabilities/`, and `backend/app/connectors/` (plus shared read-only primitives from `backend/app/policies/` and `backend/app/audit/`). Extend `backend/tests/integration/test_runtime_boundary.py` to AST-verify that NONE of `mcp/`, `capabilities/`, or `connectors/` ever import `orchestration`, `agents`, `llm`, `provisioning`, `storage`, `api`, `evals`, or `repository_mapper`.
  - **Missing Capabilities (`FR-018`)**: When a consumer agent requests a capability not available in its authorized catalog, the runtime records a `PendingCapabilityRequest` in its local `pending_capability_requests` table (durable queue for later control-plane ingestion) and returns a structured non-retryable `tool_unavailable` semantic error — NEVER invoking code generation or deployment inline.
  - **Autonomous Consumer Agent Verification (`US1`, `US8`)**: Implement an independent consumer-agent harness (`backend/app/agents/consumer_agent.py`) that talks to the runtime **exclusively over `MCPHttpClient` (Streamable HTTP JSON-RPC 2.0)** using dynamic `tools/list` schema inspection (zero hardcoded per-tool routing tables), demonstrating:
    - Immediate discovery & invocation of newly activated tools without agent code edits (`SC-001`).
    - Multi-tool sequential composition (e.g., `list_enrolled_courses` → `get_student_grades`) bounded by `max_calls_per_trace`.
    - Autonomous 2-stage recovery on `payload_too_large` (`retryable=True` + `suggested_max_items`) and clean halt on `retryable=False` (`permission_denied`, `circuit_open`, `quota_exceeded`).
    - Optional LLM planner hook (compatible with `003`'s `LLMProviderPort` / live OpenAI-compatible proxy) + deterministic schema-driven planner for offline CI!
- **Rationale**:
  - Enforces one-way dependency (`agents/consumer_agent.py` → `mcp/client.py` over HTTP; runtime packages NEVER depend on `agents/`).
  - Validates the core thesis of AgentLab: newly provisioned tools become usable immediately by autonomous consumer agents without code edits or hardcoded tool routers.
- **Alternatives Considered**:
  - *Placing consumer agent inside `backend/app/mcp/`*: Rejected because it blurs the runtime boundary and couples the MCP server to agent reasoning loops.
