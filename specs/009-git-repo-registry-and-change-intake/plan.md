# Implementation Plan: Git Repository Registry, Encrypted App Vault & Change Intake Routing

**Branch**: `009-git-repo-registry-and-change-intake` | **Date**: 2026-12-09 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/009-git-repo-registry-and-change-intake/spec.md` and architectural research in [research.md](./research.md).

## Summary

Establish the governed foundation for Scenario 2 (product-repository code changes) and Scenario 3 (Web Application Vault & auditability) while preserving zero mandatory third-party dependencies (`pyproject.toml` `dependencies = []`), strict AST trust boundaries, Constitution `v1.1.0` structured audit logging, and 100% deterministic offline CI testability:

1. **Constitution `v1.1.0` Structured Append-Only Audit Layer (`backend/app/audit/structured.py`)**: Immutable JSON audit records (`StructuredAuditRecord`) with `trace_id`, `actor_id`, `role`, `tenant_id`, `product_id`, `action`, `resource_type`, `resource_id`, `before_digest`/`after_digest`, `outcome`, and recursively redacted metadata persisted in an append-only SQLite WAL `SqliteStructuredAuditStore` (with SQLite triggers rejecting `UPDATE`/`DELETE`), reusable directly across `009`, `010`, `011`, and `012`'s Audit Explorer.
2. **Unified Encrypted App Vault & External Vault Management (`backend/app/vault/`)**: `SecretVaultService` implementing `SecretProviderPort` plus write/rotate/revoke/list-metadata operations over two backends: `EncryptedSqliteVaultBackend` (Encrypt-then-MAC HMAC-SHA256 authenticated stream cipher with domain-separated keys, random 16-byte nonces per write, fail-closed on missing `AGENTLAB_VAULT_MASTER_KEY` in `production_mode`) and `HashiCorpVaultManagementBackend` (HTTPS/TLS KV v2), strictly enforcing tenant ownership and never exposing raw secrets in metadata, API responses, SQLite plaintext, or logs.
3. **Declarative Git Repository Registry & Path Policy Engine (`backend/app/repo_registry/registry.py`, `path_policy.py`)**: SQLite WAL `ProductRepositoryRegistryService` keyed by `(tenant_id, product_id, repo_id)` enforcing `master`/`testing` protected branches, absolute `forbidden_paths` precedence over `allowed_paths`, literal-secret rejection, `dev_server_base_url` (`/gitPull`) + `frontend_review_config` declarations, optimistic concurrency (`version_token`), RBAC, and structured audit emission.
4. **Ephemeral Authenticated Git Workspaces & Static `repository-mapper` Integration (`backend/app/repo_registry/workspace.py`)**: `GitWorkspaceManager` performing isolated checkouts using in-memory `GIT_CONFIG_COUNT`/`http.extraHeader` credential injection (never persisting tokens in `.git/config` or `argv`), flexible non-protected feature-branch creation, static AST scanning via `packages/repository-mapper` (zero target code execution), exact `base_commit_sha` provenance, and guaranteed cleanup.
5. **Change Intake Router & Governed Queue (`backend/app/repo_registry/intake.py`)**: `ChangeIntakeRouter` and `ProductChangeRequestStore` classifying inbound chat/`mas-ticketera`/API requests into `knowledge_query`, `mcp_operation`, or `product_code_change`, persisting `ProductChangeRequest` records with `trace_id`, state-machine validation, and an evaluation dataset (`evals/datasets/009_change_intake_eval.json`) validating `>= 95%` routing accuracy (`SC-004`).

## Technical Context

**Language/Version**: Python 3.12+ (verified on Python 3.14.4).  
**Primary Dependencies**: Python 3.12+ standard library (`sqlite3`, `subprocess`, `tempfile`, `shutil`, `hmac`, `hashlib`, `secrets`, `base64`, `fnmatch`, `urllib.parse`, `json`, `re`, `pathlib`, `threading`, `datetime`); zero mandatory third-party dependencies in `pyproject.toml`.  
**Storage**: SQLite WAL stores (`vault.db`, `repo_registry.db`, `audit.db`) with strict append-only audit triggers and optimistic concurrency (`version_token`), plus optional external HashiCorp Vault KV v2 backend.  
**Testing**: `unittest` / `pytest` across contract (`contracts/*.json`), unit (Vault encryption, repo registry, path policy, workspace checkout + `repository-mapper`, intake router), security (plaintext-secret zero-leak scan, cross-tenant RBAC denial, branch injection, SSRF/HTTP rejection), integration (end-to-end intake → workspace → graph + extended AST runtime-boundary test), and reproducible `SC-001`–`SC-004` evaluation suite.  
**Target Platform**: Linux server / OCI containers (deployable as control-plane libraries & mountable directly by the `012` FastAPI Web Application).  
**Project Type**: Control-plane repository governance, encrypted secret management, structured audit persistence, and change-intake routing modules.  
**Performance Goals**:
- Vault secret write/rotate/resolve `< 20ms` locally with immediate cache invalidation.
- Ephemeral workspace clone + static `repository-mapper` scan over a medium repo fixture `< 5s` offline.
- `ChangeIntakeRouter` routing accuracy `>= 95%` on the representative evaluation dataset (`SC-004`).  
**Constraints**:
- Preserve and extend AST import boundary (`backend/tests/integration/test_runtime_boundary.py`): add `backend.app.repo_registry` and `repo_registry` to `forbidden_prefixes` so runtime planes (`mcp`, `capabilities`, `connectors`, `knowledge`, `gateway`, `observability`, `pilot_bridge`) NEVER import Git workspaces or `repository_mapper`.
- `backend/app/vault/` MUST import only stdlib, `backend.app.connectors.ports`/`secrets`, and `backend.app.audit` (zero control-plane imports).
- Zero raw credentials in `.git/config`, process `argv`, SQLite plaintext, API responses, or audit logs.
- 100% backward compatibility with `001`–`008` (`196/196` existing tests passing).  
**Scale/Scope**: Repository registration, encrypted app/external Vault, ephemeral feature-branch workspaces + static AST graph generation, and change-intake classification/queuing (actual code-patch generation is `010`, GitHub PRs/`/gitPull`/`FrontReviewer` are `011`, and the Web SPA is `012`).

## Constitution Check (`v1.1.0`)

| Principle | Pre- & Post-Design Verification | Status |
|---|---|---|
| **I. Contract-First & Library-First** | 4 strict contracts (`repository-registration.schema.json`, `vault-secret-metadata.schema.json`, `product-change-request.schema.json`, `repo-registry-and-intake.openapi.json`) with `additionalProperties: false` and transport-neutral services/ports. | **PASS** |
| **II. Repository Analysis Is Evidence, Not Runtime Authority** | `GitWorkspaceManager` runs `repository-mapper` statically without executing target repo code; AST boundary in `test_runtime_boundary.py` explicitly blocks runtime packages from importing `repo_registry` or `repository_mapper`. | **PASS** |
| **III. Least Privilege & Customer Isolation** | Every repository, Vault secret, workspace, and `ProductChangeRequest` is strictly scoped by `(tenant_id, product_id)` and RBAC (`operator`/`customer_admin` vs `end_user`); cross-tenant secret resolution and listing denied fail-closed (`403`) without confirming secret existence. | **PASS** |
| **IV. Human-Governed Generation & Publication** | `ChangeIntakeRouter` never generates or deploys code inline in chat — it classifies and queues `ProductChangeRequest` records; protected branches (`master`, `main`, `testing`) are locked against direct agent writes. | **PASS** |
| **V. Untrusted Content & Defensive Boundaries** | Branch names, repo URLs, glob paths, and inbound user text are validated fail-closed; `forbidden_paths` always overrides `allowed_paths`; credentials injected only via in-memory `GIT_CONFIG_*` env vars with `redact_text` on all Git errors. | **PASS** |
| **VI. Traceability, Evaluation & Reproducibility (`v1.1.0`)** | New `SqliteStructuredAuditStore` emits immutable append-only JSON audit records with `trace_id`, `actor_id`, `role`, `tenant_id`, `product_id`, `action`, `resource_id`, `before_digest`/`after_digest`, and `outcome` for 100% of mutations and denials; reproducible intake evaluation report in `evals/reports/009-git-repo-registry-and-change-intake.md`. | **PASS** |
| **VII. Incremental Delivery & Operational Simplicity** | Zero mandatory external dependencies; clean stdlib encrypted SQLite Vault + external Vault KV v2 parity; directly reuses `repository-mapper` and existing `SecretProviderPort`. | **PASS** |

## Project Structure

### Documentation (this feature)

```text
specs/009-git-repo-registry-and-change-intake/
├── spec.md                                           # Feature specification
├── plan.md                                           # This file
├── research.md                                       # Phase 0 architectural decisions
├── data-model.md                                     # Phase 1 entities, state machine, SQLite layout
├── quickstart.md                                     # Phase 1 validation guide
├── checklists/requirements.md                        # Spec quality checklist
├── contracts/
│   ├── repository-registration.schema.json
│   ├── vault-secret-metadata.schema.json
│   ├── product-change-request.schema.json
│   └── repo-registry-and-intake.openapi.json
└── tasks.md                                          # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
contracts/
├── repository-registration.schema.json
├── vault-secret-metadata.schema.json
├── product-change-request.schema.json
└── repo-registry-and-intake.openapi.json

backend/app/
├── audit/
│   └── structured.py                                 # Constitution v1.1.0 StructuredAuditRecord, canonical digest, append-only SqliteStructuredAuditStore
│
├── vault/                                            # Unified Encrypted App Vault & External Vault Management (runtime-safe imports only)
│   ├── __init__.py
│   ├── models.py                                     # VaultSecretMetadata, VaultActorContext, VaultError hierarchy
│   ├── ports.py                                      # SecretVaultBackendPort
│   ├── sqlite_backend.py                             # EncryptedSqliteVaultBackend (Encrypt-then-MAC HMAC-SHA256, random 16B nonce, WAL)
│   ├── external_backend.py                           # HashiCorpVaultManagementBackend (HTTPS KV v2 write/rotate/revoke/read)
│   └── service.py                                    # SecretVaultService (implements SecretProviderPort + RBAC + cache invalidation + audit)
│
└── repo_registry/                                    # Control-plane Git Repo Registry, Ephemeral Workspaces & Change Intake (AST-blocked from runtime)
    ├── __init__.py
    ├── models.py                                     # ProductRepositoryRegistration, FrontendReviewConfig, EphemeralGitWorkspace, ProductChangeRequest, IntakeDecision
    ├── path_policy.py                                # Branch name validator, URL/literal-secret validator, forbidden_paths > allowed_paths PathPolicyEvaluator
    ├── store.py                                      # SqliteRepoRegistryStore (registrations + ProductChangeRequest queue + optimistic version_token)
    ├── registry.py                                   # ProductRepositoryRegistryService (CRUD, RBAC, tenant isolation, structured audit)
    ├── workspace.py                                  # GitWorkspaceManager (GIT_CONFIG_* in-memory auth, feature branch, static repository-mapper scan, cleanup)
    └── intake.py                                     # ChangeIntakeRouter & ProductChangeRequestService (classification + queue + state transitions)

backend/tests/
├── contract/test_repo_registry_and_vault_contracts.py
├── unit/test_vault_service.py
├── unit/test_repo_registry_and_workspace.py
├── unit/test_change_intake_router.py
├── security/test_vault_and_repo_security.py
├── integration/test_repo_registry_intake_e2e.py
├── integration/test_runtime_boundary.py              # Extended: block backend.app.repo_registry from runtime dirs
└── evals/test_change_intake_eval_suite.py

evals/
├── datasets/009_change_intake_eval.json
└── reports/009-git-repo-registry-and-change-intake.md
```

**Structure Decision**: Separating `backend/app/audit/structured.py` and `backend/app/vault/` from `backend/app/repo_registry/` keeps the Vault and immutable audit layer cleanly usable by both runtime services and the future `012` Web Application while maintaining strict AST isolation so runtime planes can never import Git checkout or `repository-mapper` modules.

## Complexity Tracking

No Constitution violations introduced; every Vault backend, Git workspace manager, static mapper hook, structured audit store, and intake router builds cleanly on Python stdlib with zero mandatory third-party dependencies.
