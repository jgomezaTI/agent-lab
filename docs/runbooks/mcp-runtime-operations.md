# Operational Runbook: Governed Real MCP Runtime (`004-real-mcp-runtime`)

## 1. Architecture & Runtime Independence

The Governed MCP Runtime (`backend/app/mcp/`, `backend/app/capabilities/`, `backend/app/connectors/`) runs independently of the Control Plane (`backend/app/api/`, `backend/app/orchestration/`, `backend/app/storage/`) and source repositories.

- **Durable store**: dedicated SQLite WAL database (`runtime.db`), containing immutable versioned `DeployedToolPackage` rows, atomic `tool_deployment_slots` pointers, `connector_bindings` (secret references only), `lifecycle_events`, `pending_capability_requests`, and secret-redacted `runtime_audit_events`.
- **Health verification**: `GET /v1/runtime/health` confirms `{"status": "ok", "control_plane_dependency": false}`.

## 2. JWT Issuer & Audience Rotation (`FR-004`)

1. Configure `JwtRuntimeTokenVerifier(expected_audience=..., issuer_secrets={...}, clock_skew_seconds=30)` with explicit per-runtime audience (never share audiences across environments or runtimes).
2. During key rotation, register both the retiring and new issuer keys in `issuer_secrets`, roll consumer token issuance to the new key, wait until prior `exp + clock_skew_seconds` elapses, then remove the retired key.
3. Unsigned tokens (`alg: none`), algorithm downgrades (`RS256` into HS256 verifier), wrong `aud`, and expired tokens are rejected at the HTTP boundary (`401 authentication_failed`) before registry or connector lookup.

## 3. External Connector Secret Rotation (`FR-005`)

1. Connector bindings store ONLY `secret://<customer>/<product>/<key_name>` references — never literal credentials.
2. Rotate the underlying customer API credential in the external secret provider (`EnvSecretProvider` or production secret manager) and reload/refresh the secret binding; no tool package re-generation or re-approval is required.
3. Caller JWTs are never retained on `RuntimeAuthContext` and never forwarded downstream.

## 4. Emergency Single-Tool Revocation & Hot Rollback (`FR-017`)

Any authenticated actor holding role `runtime_operator` or `approver` scoped to `(customer_id, product_id, environment)` can execute lifecycle controls (no single-user lock-in; `actor_id` is recorded in `lifecycle_events` and `runtime_audit_events`):

- **Immediate Revocation** (propagates `< 5s`, purges slot read cache, zero impact on other customers/tools):
  ```bash
  curl -X POST http://<runtime-host>/v1/runtime/deployments/<tool_name>/revoke \
    -H "Authorization: Bearer $OPERATOR_JWT" \
    -H "Content-Type: application/json" \
    -d '{"reason": "Emergency halt due to upstream anomaly"}'
  ```
- **Hot Rollback to Previously Approved Version** (re-verifies stored SHA-256 `package_digest` & human approval atomically):
  ```bash
  curl -X POST http://<runtime-host>/v1/runtime/deployments/<tool_name>/rollback \
    -H "Authorization: Bearer $OPERATOR_JWT" \
    -H "Content-Type: application/json" \
    -d '{"target_version": "0.1.0", "reason": "Restore verified previous version"}'
  ```
- **Controlled Deprecation**:
  ```bash
  curl -X POST http://<runtime-host>/v1/runtime/deployments/<tool_name>/deprecate \
    -H "Authorization: Bearer $OPERATOR_JWT" \
    -H "Content-Type: application/json" \
    -d '{"reason": "Replaced by v2 capability"}'
  ```
- **In-flight behavior**: Calls already executing complete safely under their immutable bound version snapshot (never re-activating a revoked slot); all new calls immediately see the updated state.

## 5. Operating During a Control-Plane or Source-Repository Outage (`FR-003`, `SC-009`)

1. Do **not** restart or drain the runtime if the control plane (`003`) or Git host is unavailable.
2. All active tools continue discovering and executing normally from local `runtime.db` and external customer connectors.
3. Requests for missing capabilities are safely persisted into `pending_capability_requests` (`202 pending_provisioning`) for deferred ingestion once the control plane recovers.

## 6. Incident Forensics by `trace_id` (`FR-019`)

Retrieve the complete secret-redacted event timeline and latency/cache metrics for any incident:

```bash
curl -s http://<runtime-host>/v1/runtime/audit/<trace_id> \
  -H "Authorization: Bearer $OPERATOR_JWT"
```
