# Phase 0 Architectural Research: Git Repository Registry, Encrypted App Vault & Change Intake Routing (`009`)

**Feature**: `009-git-repo-registry-and-change-intake`  
**Date**: 2026-12-09  
**Constitution Baseline**: `v1.1.0`

## 1. Secret Storage & Envelope Encryption (`SecretVaultService`)

- **Decision**: Implement `SecretVaultService` in `backend/app/vault/` implementing `SecretProviderPort` (read resolution) plus governed management methods (`put_secret`, `rotate_secret`, `revoke_secret`, `list_metadata`, `get_metadata`), backed by a pluggable `SecretVaultBackendPort` with two concrete backends:
  1. `EncryptedSqliteVaultBackend` (default self-contained backend): SQLite WAL database storing per-secret versioned envelopes encrypted with an **HMAC-SHA256 authenticated stream cipher (Encrypt-then-MAC)** using HKDF-like domain-separated subkeys (`enc_key`, `mac_key`) derived from `AGENTLAB_VAULT_MASTER_KEY` and a fresh `secrets.token_bytes(16)` cryptographic nonce per write/rotation.
  2. `HashiCorpVaultManagementBackend` (external Vault KV v2 over HTTPS/TLS in `production_mode`): wraps `HashiCorpVaultSecretProvider` (`006`) and adds KV v2 `POST /v1/{mount}/data/{path}` (write/rotate) and `DELETE /v1/{mount}/metadata/{path}` (revoke) while maintaining `CachedSecretProvider` immediate cache invalidation on write/rotate/revoke.
- **Rationale**:
  - Preserves AgentLab's **zero mandatory third-party dependency** invariant (`pyproject.toml` `dependencies = []`), consistent with `EncryptedFileSecretProvider` in `backend/app/connectors/vault_secrets.py`, while upgrading to SQLite WAL concurrency, per-secret unique nonces (`secrets.token_bytes(16)`), domain-separated enc/mac keys, version history, and tenant-scoped metadata projection (`VaultSecretMetadata`) that **never** exposes plaintext values.
  - Fails closed (`VaultMasterKeyError`) if `AGENTLAB_VAULT_MASTER_KEY` is missing or `< 32` characters in `production_mode=True` (minimum `16` characters in local dev/test).
- **Alternatives Considered**:
  - Requiring `cryptography` (Fernet/AES-GCM) as a mandatory dependency: rejected because `001`–`008` strictly keep core dependencies at zero; a future `FernetVaultBackend` can still plug into `SecretVaultBackendPort` optionally in `012`.
  - Plain `.env` files on disk: rejected because the upcoming Web Application (`012`) must manage multi-tenant API keys without editing files or exposing secrets in plaintext DB columns.

## 2. Safe In-Memory Git Credential Injection (Zero `.git/config` Leaks)

- **Decision**: `GitWorkspaceManager` injects HTTPS credentials strictly via an ephemeral, process-scoped `http.extraHeader=AUTHORIZATION: Basic <base64("x-access-token:" + token)>` passed through `GIT_CONFIG_COUNT=1` / `GIT_CONFIG_KEY_0=http.extraHeader` / `GIT_CONFIG_VALUE_0=...` environment variables (supported since Git 2.31+) with `GIT_TERMINAL_PROMPT=0` and `--no-checkout` / isolated `--single-branch` / local bare clone support — never embedding credentials in the remote URL and never persisting tokens into `.git/config` or command-line `argv` (so `ps aux` and tracebacks cannot leak tokens).
- **Rationale**:
  - Passing credentials via `GIT_CONFIG_*` env vars avoids both `.git/config` persistence AND process `argv` visibility (unlike `git -c http.extraHeader=...`), works uniformly with GitHub PATs and GitHub App installation tokens, and allows clean redaction of any `stderr`/`stdout` via `redact_text(...)` before logging or raising `WorkspacePreparationError`.
  - Supports local filesystem paths (`file://` or bare repo paths) only when `production_mode=False` (for 100% deterministic offline CI tests), while `production_mode=True` strictly enforces HTTPS URLs + `EgressPolicyGuard` host validation.
- **Alternatives Considered**:
  - Temporary `GIT_ASKPASS` shell script written to `/tmp`: rejected because writing any executable script to disk introduces cleanup and race risks compared to pure in-memory `GIT_CONFIG_*` env vars.
  - Cloning with `https://token@github.com/...`: rejected because Git writes the remote URL verbatim into `.git/config`.

## 3. Protected Branches (`master`, `testing`) & Flexible Feature Branch Validation

- **Decision**: `ProductRepositoryRegistration` defaults to `production_branch="master"` and `testing_branch="testing"`, automatically computing `protected_branches = frozenset({production_branch, testing_branch, "master", "main", "testing", *extra_protected_branches})`. Feature branch names accept **any valid Git ref name** chosen by the developer or run (no rigid prefix mandated) as long as it:
  1. Is NOT in `protected_branches` (case-insensitive check as defense in depth),
  2. Matches a strict safe-ref allowlist regex `^[A-Za-z0-9][A-Za-z0-9._/-]{1,118}[A-Za-z0-9]$`,
  3. Contains no `..`, `//`, `@{`, `.lock` suffix, leading `-`, or shell metacharacters.
- **Rationale**: Directly reflects MAS-Consultores' actual branching convention (`master` for production, `testing` for isolated dev/QA, arbitrary descriptive names for feature branches) while remaining immune to command injection, path traversal, and accidental writes to protected branches.
- **Alternatives Considered**:
  - Forcing an `agentlab/` prefix on every feature branch: rejected per explicit user guidance ("la otra feature tiene su nombre cualquiera").

## 4. `forbidden_paths` Precedence & Static AST Scanning (`repository-mapper`)

- **Decision**: Reuse `packages/repository-mapper` (`RepositoryScope`, `scan_repository`, `build_application_graph`) inside `GitWorkspaceManager` without executing any code from the target repository. Path policy evaluation (`PathPolicyEvaluator`) normalizes POSIX relative paths (rejecting `..`, absolute paths, and symlink escapes) and evaluates `forbidden_paths` **first** using `fnmatch`/glob-star matching (`**`), so any match in `forbidden_paths` is always denied even if also covered by `allowed_paths`. Default built-in `forbidden_paths` automatically protect sensitive infrastructure patterns (`.git/**`, `.github/workflows/**`, `**/.env*`, `**/config.php`, `**/*.pem`, `**/*.key`) unless explicitly audited.
- **Rationale**: Enforces Constitution Principle II (design-time static evidence only) and prevents confused-deputy edits to CI pipelines or production configuration files.
- **Alternatives Considered**:
  - Writing a second repository scanner in `backend/app/repo_registry/`: rejected to avoid duplicating `packages/repository-mapper`.

## 5. `ChangeIntakeRouter` Classification Strategy

- **Decision**: Implement a deterministic-first, pluggable `ChangeIntakeRouter` that inspects:
  1. Available registered MCP capabilities / tools for `(tenant_id, product_id)` (e.g. `save_custom_report`, `get_entity_state`, `get_progress_state`),
  2. Knowledge corpus intent cues (documentation/policy/how-to questions),
  3. Code-change intent cues (new column/field not supported by existing MCP schema, new endpoint/filter/screen, bug fix in source code, UI change, or explicit ticket intake from `mas-ticketera`).
  An optional LLM classifier port (`IntakeClassifierPort`) can refine ambiguous natural-language requests while remaining 100% deterministic offline with a scored rule/capability matcher achieving `>= 95%` accuracy on `evals/datasets/009_change_intake_eval.json`.
- **Rationale**: Avoids unnecessary LLM latency/cost on obvious queries, ensures offline CI determinism (`SC-004`), and prevents the support agent from ever generating code inline during a user chat turn (Constitution Principle IV).
- **Alternatives Considered**:
  - LLM-only routing: rejected due to non-determinism in offline CI and latency overhead on simple documentation queries.

## 6. Constitution `v1.1.0` Structured Audit Logging & AST Boundary Preservation

- **Decision**:
  1. Introduce a thin `StructuredAuditEmitter` helper in `backend/app/audit/structured.py` that builds Constitution `v1.1.0`-compliant JSON audit records (`event_id`, `timestamp`, `trace_id`, `actor_id`, `role`, `tenant_id`, `product_id`, `action`, `resource_type`, `resource_id`, `before_digest`, `after_digest`, `outcome`, `redacted_metadata`) backed by an append-only SQLite WAL `StructuredAuditStore` (reusable directly by `010`, `011`, and `012`'s Audit Explorer!) and optionally forwarding to `InMemoryAuditSink` / SIEM dispatcher.
  2. Enforce AST isolation in `backend/tests/integration/test_runtime_boundary.py`: add `backend.app.repo_registry` and `repo_registry` to `forbidden_prefixes` so runtime planes (`mcp`, `capabilities`, `connectors`, `knowledge`, `gateway`, `observability`, `pilot_bridge`) can NEVER import Git workspace or `repository_mapper` modules. Meanwhile `backend/app/vault/` imports ONLY stdlib + `backend.app.connectors.ports`/`secrets` + `backend.app.audit`, making it safely consumable across all planes.
- **Rationale**: Directly prepares the immutable audit foundation required by Constitution `v1.1.0` and `012` without duplicating audit stores later.
- **Alternatives Considered**:
  - Delaying structured `before_digest`/`after_digest` SQLite audit persistence until `012`: rejected because Constitution `v1.1.0` mandates it starting immediately with `009`.
