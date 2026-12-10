# Phase 1 Data Model: Git Repository Registry, Encrypted App Vault & Change Intake Routing (`009`)

**Feature**: `009-git-repo-registry-and-change-intake`  
**Date**: 2026-12-09

## 1. Core Domain Entities

### 1.1 `ProductRepositoryRegistration`
Governed binding of a `(tenant_id, product_id, repo_id)` to a Git repository, protected branches, path boundaries, Vault credential reference, development server (`/gitPull`), and frontend review configuration.

| Field | Type | Validation / Rules |
|---|---|---|
| `repo_id` | `str` | Pattern `^[a-z0-9][a-z0-9._-]{1,63}$`, unique per `(tenant_id, product_id)` |
| `tenant_id` | `str` | Non-empty, strictly matched against authenticated caller's tenant |
| `product_id` | `str` | Non-empty product identifier (e.g. `masclientadmin`, `mas_ticketera`) |
| `repo_url` | `str` | HTTPS URL required in `production_mode=True`; NEVER contains embedded `user:pass@` or literal tokens (`ghp_`, `github_pat_`, `sk-`); local path allowed only in `production_mode=False` |
| `production_branch` | `str` | Default `"master"`, valid Git ref name |
| `testing_branch` | `str` | Default `"testing"`, valid Git ref name, distinct from `production_branch` |
| `protected_branches` | `tuple[str, ...]` | Always contains `production_branch`, `testing_branch`, `"master"`, `"main"`, `"testing"` (cannot be removed) |
| `allowed_paths` | `tuple[str, ...]` | Non-empty normalized POSIX globs (no leading `/`, no `..`) |
| `forbidden_paths` | `tuple[str, ...]` | Always takes precedence over `allowed_paths`; merges mandatory safety defaults (`.git/**`, `.github/workflows/**`, `**/.env*`, `**/*.pem`, `**/*.key`) |
| `vault_token_ref` | `str` | Must match `^secret://[A-Za-z0-9._/-]+$` scoped to `tenant_id` |
| `languages` | `tuple[str, ...]` | Allowed values: `php`, `python`, `typescript`, `javascript`, `rust`, `java`, `sql`, `css`, `html`, `mustache` |
| `verification_profile` | `str` | Declarative profile id (e.g. `php_lint_and_unit`, `laravel_ci_optional`, `python_pytest`) |
| `dev_server_base_url` | `str \| None` | Optional HTTPS URL in `production_mode=True` (e.g. `https://demo.masclientadmin.grupomasconsultores.cl`), validated via SSRF/host guard |
| `dev_git_pull_path` | `str` | Default `"/gitPull"`, must start with `/` and contain no `..` |
| `dev_git_pull_mode` | `str` | Enum: `"manual_assisted"` (default) or `"auto_http"` |
| `dev_auth_secret_ref` | `str \| None` | Optional `secret://...` ref for dev server `/gitPull` or test login |
| `frontend_review_config` | `FrontendReviewConfig` | `enabled: bool`, `frontend_file_globs: tuple[str, ...]`, `review_routes: tuple[str, ...]` |
| `version_token` | `str` | Optimistic concurrency token (SHA-256 digest of canonical JSON, rotated on every update) |
| `status` | `str` | `"active"` \| `"disabled"` |
| `created_at` / `updated_at` | `str` | UTC ISO-8601 timestamps |

### 1.2 `VaultSecretMetadata` & Encrypted Envelope
Non-sensitive metadata projection returned by all administrative read/list/write/rotate endpoints. **Plaintext values never appear in this entity.**

| Field | Type | Validation / Rules |
|---|---|---|
| `secret_ref` | `str` | `^secret://<tenant_id>/[A-Za-z0-9._/-]+$` (or `shared/` only for platform-operator role) |
| `tenant_id` | `str` | Owner tenant (enforced on read, write, rotate, revoke, and resolve) |
| `product_id` | `str` | Associated product or `"*"` for tenant-wide secrets |
| `provider` | `str` | Enum: `"github"`, `"moodle"`, `"litellm"`, `"dev_server"`, `"slack"`, `"siem"`, `"generic"` |
| `version` | `int` | Monotonic integer starting at `1`, incremented on every rotation |
| `value_digest` | `str` | Salted SHA-256 fingerprint (`sha256:<16-hex>`) for change verification without revealing plaintext |
| `status` | `str` | `"active"` \| `"revoked"` |
| `rotated_by` | `str` | `actor_id` of operator/admin |
| `created_at` / `updated_at` | `str` | UTC ISO-8601 timestamps |

**Encrypted Envelope (stored only inside `vault_secret_envelopes` SQLite table)**:
- `secret_ref` (PK), `version` (PK), `nonce_b64` (16-byte random CSPRNG nonce), `ciphertext_b64`, `hmac_sha256` (Encrypt-then-MAC over `version || secret_ref || tenant_id || nonce || ciphertext` with domain-separated keys derived from `AGENTLAB_VAULT_MASTER_KEY`).
- **Master Key Validation**: `AGENTLAB_VAULT_MASTER_KEY` MUST be `>= 32` characters when `production_mode=True` and `>= 16` characters in local dev/test (`production_mode=False`); missing or shorter keys raise `VaultMasterKeyError` fail-closed on initialization.

### 1.3 `EphemeralGitWorkspace`
Isolated checkout descriptor produced by `GitWorkspaceManager`.

| Field | Type | Validation / Rules |
|---|---|---|
| `workspace_id` | `str` | `ws_<16-hex>` |
| `tenant_id` / `product_id` / `repo_id` | `str` | Must match registered repository |
| `workspace_path` | `str` | Isolated directory under configured workspace root (`chmod 0700`) |
| `base_branch` | `str` | Usually `testing` (from registration `testing_branch`) |
| `base_commit_sha` | `str` | Exact 40-char lowercase hex SHA from `git rev-parse HEAD` |
| `feature_branch` | `str` | Valid flexible Git branch name strictly NOT in `protected_branches` |
| `graph_id` | `str` | Identifier of `ApplicationGraph` produced statically by `repository-mapper` |
| `graph_path` | `str` | Path to persisted JSON graph artifact |
| `scanned_file_count` | `int` | Count of in-scope files mapped statically |
| `status` | `str` | `"ready"` \| `"cleaned"` \| `"error"` |
| `created_at` / `cleaned_at` | `str \| None` | UTC ISO-8601 |

### 1.4 `ProductChangeRequest`
Structured, auditable intake record created when `ChangeIntakeRouter` classifies a request as `product_code_change` (or submitted directly via API/`mas-ticketera`).

| Field | Type | Validation / Rules |
|---|---|---|
| `request_id` | `str` | `pcr_<16-hex>` |
| `trace_id` | `str` | End-to-end forensic correlation id |
| `tenant_id` / `product_id` / `repo_id` | `str` | Scoped to a registered active repository |
| `requested_by` | `str` | Authenticated caller `actor_id` |
| `source_channel` | `str` | `"chat"` \| `"mas_ticketera"` \| `"slack"` \| `"web_console"` \| `"api"` |
| `external_ticket_ref` | `str \| None` | Optional external ticket key (e.g. `TICK-1042`, `MAS-318`) |
| `summary` | `str` | 10–300 chars concise title |
| `description` | `str` | Detailed functional requirement (redacted of secrets/PII before persistence) |
| `target_branch_base` | `str` | Default repository's `testing_branch` (`"testing"`) |
| `suggested_feature_branch` | `str` | Validated non-protected feature branch name |
| `affected_area_hint` | `str` | `"backend"` \| `"frontend"` \| `"fullstack"` \| `"unknown"` |
| `routing_rationale` | `str` | Auditable explanation of why `product_code_change` was selected over `knowledge_query`/`mcp_operation` |
| `status` | `str` | Lifecycle state machine (see Section 2) |
| `version_token` | `str` | Optimistic concurrency token |
| `created_at` / `updated_at` | `str` | UTC ISO-8601 |

### 1.5 `StructuredAuditRecord` (Constitution `v1.1.0`)
Immutable append-only JSON audit record persisted in `structured_audit_events`.

| Field | Type | Notes |
|---|---|---|
| `event_id` | `str` | `aud_<16-hex>` |
| `timestamp` | `str` | UTC ISO-8601 |
| `trace_id` | `str` | Required forensic trace correlation id |
| `actor_id` | `str` | Authenticated caller id |
| `role` | `str` | Primary caller role |
| `tenant_id` | `str` | Tenant scope |
| `product_id` | `str` | Product scope |
| `action` | `str` | e.g. `repo.register`, `repo.update_paths`, `vault.secret_write`, `vault.secret_rotate`, `vault.secret_revoke`, `vault.access_denied`, `workspace.prepare`, `workspace.cleanup`, `intake.classify`, `change_request.create`, `change_request.transition` |
| `resource_type` | `str` | `repository`, `vault_secret`, `git_workspace`, `change_request` |
| `resource_id` | `str` | Target id |
| `before_digest` | `str \| None` | SHA-256 of canonical prior state (null on create/read) |
| `after_digest` | `str \| None` | SHA-256 of canonical new state (null on denial/delete) |
| `outcome` | `str` | `"allowed"` \| `"denied"` \| `"failed"` |
| `redacted_metadata` | `dict[str, Any]` | Recursively redacted via `redact_value()` |

## 2. State Transitions (`ProductChangeRequest`)

```text
intake_queued ──► workspace_ready ──► in_progress ──► awaiting_pr_review ──► in_testing ──► promoted
      │                 │                  │                   │                  │
      ├─► workspace_error (recoverable ──► workspace_ready)    │                  │
      └─► cancelled / rejected ◄───────────────────────────────┴──────────────────┘
```

Invalid transitions raise `ChangeRequestTransitionError` (HTTP `409 Conflict`).

## 3. SQLite WAL Persistence Layout

1. `vault.db` (`EncryptedSqliteVaultBackend`):
   - `vault_secrets_meta(secret_ref PRIMARY KEY, tenant_id, product_id, provider, version, value_digest, status, rotated_by, created_at, updated_at)`
   - `vault_secret_envelopes(secret_ref, version, nonce_b64, ciphertext_b64, hmac_sha256, PRIMARY KEY(secret_ref, version))`
2. `repo_registry.db` (`SqliteRepoRegistryStore`):
   - `repository_registrations(tenant_id, product_id, repo_id, payload_json, version_token, status, updated_at, PRIMARY KEY(tenant_id, product_id, repo_id))`
   - `product_change_requests(request_id PRIMARY KEY, tenant_id, product_id, repo_id, trace_id, status, payload_json, version_token, updated_at)`
3. `audit.db` (`SqliteStructuredAuditStore`):
   - `structured_audit_events(seq INTEGER PRIMARY KEY AUTOINCREMENT, event_id UNIQUE, timestamp, trace_id, actor_id, role, tenant_id, product_id, action, resource_type, resource_id, before_digest, after_digest, outcome, metadata_json)` — **append-only** (no `UPDATE` or `DELETE` methods exposed; SQLite triggers reject modification/deletion).
