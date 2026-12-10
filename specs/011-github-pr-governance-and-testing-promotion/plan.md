# Implementation Plan: GitHub PR Governance, Dev-Server `/gitPull`, `FrontReviewer` & Production Promotion

**Branch**: `011-github-pr-governance-and-testing-promotion` | **Date**: 2026-12-09 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/011-github-pr-governance-and-testing-promotion/spec.md` and architectural research in [research.md](./research.md).

## Summary

Complete Scenario 2 by connecting verified `010` `CodeChangeRevision` bundles to GitHub Pull Requests, MAS-Consultores' real development servers (`demo.<producto>.grupomasconsultores.cl/gitPull`), automated visual/frontend review (**`FrontReviewerAgent`**), 4-eyes anti-TOCTOU production promotion (`testing → master`), non-destructive `git revert` rollbacks, and redacted lifecycle notifications — keeping zero mandatory third-party dependencies (`pyproject.toml` `dependencies = []`), strict AST trust boundaries, and 100% deterministic offline CI testability:

1. **Protected-Branch Push Guard & GitHub PR Adapter (`backend/app/pr_governance/git_hosting.py`)**: `GitHostingPort`, `GitHubPullRequestAdapter` (stdlib HTTPS `api.github.com` + Vault-authenticated in-memory `GIT_CONFIG_*` `git push`), and `InMemoryGitHostingDouble` strictly blocking direct pushes or `--force` to `master`, `main`, `testing`, or any protected branch (`SC-001`), while rendering structured forensic PR governance manifests with zero secrets/PII (`FR-005`).
2. **Direct Development-Server `/gitPull` Deployment & Functional Verifier (`backend/app/pr_governance/dev_server.py`)**: `DevServerGitPullPort`, `HttpDevServerGitPullAdapter`, `DevServerDeploymentService` (`auto_http` & `manual_assisted` modes directly targeting `demo.<producto>.grupomasconsultores.cl/gitPull`), and `DevServerVerifier` running read-only HTTP health / API / Moodle `wsfunction` contract probes under strict SSRF/egress validation (`SC-002`).
3. **Conditional Visual & Frontend Reviewer (`backend/app/pr_governance/front_reviewer.py`)**: `FrontendCapturePort`, `FrontVisionReviewerPort`, and **`FrontReviewerAgent`** activating automatically when `CodeChangeRevision.changed_files` touches UI/frontend files (`.tsx`, `.jsx`, `.js`, `.css`, `.html`, `.mustache`, `.ctp`, `templates/**`, `views/**`) and cleanly skipping (`skipped_not_applicable`) on backend-only changes. Captures screenshots, JS console errors, HTTP 4xx/5xx network errors, and DOM checks on `demo.<producto>.grupomasconsultores.cl/`, evaluates visual fidelity via multimodal LLM or explicit `dom_only_fallback`, and fails closed on critical JS/HTTP/layout/capture errors (`SC-003`).
4. **4-Eyes Anti-TOCTOU Promotion Gate & `git revert` Rollback (`backend/app/pr_governance/promotion.py`)**: `PullRequestGovernanceService` (`publish_feature_pr`, `open_promotion_pr`, `create_rollback_pr` strictly using `git revert` with `0` force-pushes) and `PromotionGateService` enforcing green CI, passing dev-server verification, passing/`skipped_not_applicable` `FrontReviewer`, 4-eyes (`approver != requester` and `approver != author`), branch-scoped `master` approval, and live `expected_head_sha` anti-TOCTOU validation (`SC-004`, `SC-005`).
5. **Append-Only Governance Store & Redacted Notifications (`backend/app/pr_governance/store.py`, `notifications.py`)**: SQLite WAL `SqlitePrGovernanceStore` (with immutable triggers on `promotion_decisions`) + `ChangeNotificationDispatcher` for `mas_ticketera`, Slack, and Web Console (`FR-007`, `FR-008`).

## Technical Context

**Language/Version**: Python 3.12+ (verified on Python 3.14.4).  
**Primary Dependencies**: Python 3.12+ standard library (`sqlite3`, `subprocess`, `urllib.request`, `urllib.parse`, `ipaddress`, `hashlib`, `json`, `re`, `pathlib`, `threading`, `datetime`, `base64`); zero mandatory third-party dependencies in `pyproject.toml`.  
**Storage**: SQLite WAL (`pr_governance.db`) with append-only triggers on `promotion_decisions`, reusing `009`'s `audit.db` (`SqliteStructuredAuditStore`) and `010`'s `code_changes.db`.  
**Testing**: `unittest` / `pytest` across contract, unit (dev-server `/gitPull`, `DevServerVerifier`, `FrontReviewerAgent` frontend/backend-skip/fallback/failure, PR governance, 4-eyes, TOCTOU, `git revert`), security (protected push/force-push blocking, SSRF blocking, token expiry redaction, append-only decision triggers, cross-branch approval reuse), integration (full `009` + `010` + `011` pipeline + AST runtime boundary), and reproducible `SC-001`–`SC-005` eval report (`evals/reports/011-pr-governance-and-front-reviewer.md`).  
**Target Platform**: Linux server / OCI containers (control-plane governance layer mounted directly by `012` Web Application).  
**Constraints**:
- Extend AST import boundary (`backend/tests/integration/test_runtime_boundary.py`): add `backend.app.pr_governance` and `pr_governance` to `forbidden_prefixes` for all runtime directories.
- Zero direct pushes or `force-push` to `master`, `main`, or `testing`.
- 100% backward compatibility with `001`–`010` (`235+` existing tests passing).  
**Scale/Scope**: Feature branch push, `/gitPull` dev-server deployment, functional probes, conditional `FrontReviewerAgent`, `feature → testing` & `testing → master` PR governance, `git revert` rollback, and redacted notifications (`012` builds the Web SPA UI over these services).

## Constitution Check (`v1.1.0`)

| Principle | Pre- & Post-Design Verification | Status |
|---|---|---|
| **I. Contract-First & Library-First** | 3 strict contracts (`front-review-report.schema.json`, `pull-request-governance.schema.json`, `pr-governance.openapi.json`) with `additionalProperties: false` and transport-neutral ports (`GitHostingPort`, `DevServerGitPullPort`, `FrontendCapturePort`, `NotificationChannelPort`). | **PASS** |
| **II. Repository Analysis Is Evidence, Not Runtime Authority** | `backend/app/pr_governance/` strictly isolated inside the control plane via AST boundary test (`test_runtime_boundary.py`). | **PASS** |
| **III. Least Privilege & Customer Isolation** | Tenant/RBAC enforcement on push, `/gitPull`, `FrontReviewer`, PR creation, 4-eyes `approver` promotion, and rollback; Vault-only tokens with zero raw credential leaks; SSRF/egress guard on all outbound dev-server URLs. | **PASS** |
| **IV. Human-Governed Generation & Publication** | Staged `feature → demo.*/gitPull → testing → master` invariant; zero direct pushes/force-pushes to protected branches; explicit 4-eyes human approval bound to `(target_branch="master", expected_head_sha)`. | **PASS** |
| **V. Untrusted Content & Defensive Boundaries** | SSRF validation blocks private/metadata IPs on `/gitPull`, HTTP probes, and `FrontReviewer`; non-vision LLM degrades transparently to `dom_only_fallback`; capture/auth errors fail closed (`capture_error` / `github_auth_error`). | **PASS** |
| **VI. Traceability, Evaluation & Reproducibility (`v1.1.0`)** | Every push, `/gitPull`, probe, `FrontReviewer` capture, PR, approval, TOCTOU invalidation, `master` merge, and rollback emits immutable structured JSON audit logs correlated by `trace_id`; reproducible report in `evals/reports/011-pr-governance-and-front-reviewer.md`. | **PASS** |
| **VII. Incremental Delivery & Operational Simplicity** | Uses the team's existing development server (`demo.<producto>.grupomasconsultores.cl/gitPull`) directly with zero extra preview clusters or mandatory dependencies. | **PASS** |

## Project Structure

### Documentation (this feature)

```text
specs/011-github-pr-governance-and-testing-promotion/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── checklists/requirements.md
├── contracts/
│   ├── front-review-report.schema.json
│   ├── pull-request-governance.schema.json
│   └── pr-governance.openapi.json
└── tasks.md
```

### Source Code (repository root)

```text
contracts/
├── front-review-report.schema.json
├── pull-request-governance.schema.json
└── pr-governance.openapi.json

backend/app/pr_governance/                            # Control-plane PR, Dev-Server /gitPull, FrontReviewer & Promotion (AST-blocked from runtime)
├── __init__.py
├── models.py                                         # DevServerDeploymentRecord, DevServerVerificationReport, FrontReviewReport, PullRequestRecord, PromotionDecision, RollbackPullRequest
├── store.py                                          # SQLite WAL SqlitePrGovernanceStore (append-only promotion_decisions triggers)
├── git_hosting.py                                    # GitHostingPort, protected-branch push guard, GitHubPullRequestAdapter, InMemoryGitHostingDouble, PR manifest builder
├── dev_server.py                                     # DevServerGitPullPort, HttpDevServerGitPullAdapter, DevServerDeploymentService, DevServerVerifier (with SSRF guard)
├── front_reviewer.py                                 # FrontendCapturePort, FrontVisionReviewerPort, FrontReviewerAgent (conditional trigger, screenshots/JS/network/DOM, dom_only_fallback)
├── promotion.py                                      # PullRequestGovernanceService (feature->testing, testing->master, git revert rollback) & PromotionGateService (4-eyes + anti-TOCTOU)
└── notifications.py                                  # NotificationChannelPort & ChangeNotificationDispatcher (mas_ticketera, slack, web_console)

backend/tests/
├── contract/test_pr_governance_contracts.py
├── unit/test_dev_server_and_front_reviewer.py
├── unit/test_pr_governance_and_promotion.py
├── security/test_pr_governance_security.py
├── integration/test_pr_governance_e2e.py
├── integration/test_runtime_boundary.py              # Extended: block backend.app.pr_governance from runtime dirs
└── evals/test_pr_governance_eval_suite.py

evals/reports/
└── 011-pr-governance-and-front-reviewer.md
```

## Complexity Tracking

No Constitution violations introduced; every GitHub REST call, `/gitPull` adapter, functional probe, `FrontReviewerAgent` orchestration, 4-eyes/TOCTOU gate, `git revert` rollback, and notification dispatcher builds cleanly on Python stdlib with zero mandatory external dependencies.
