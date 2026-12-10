# Phase 1 Data Model: GitHub PR Governance, Dev-Server `/gitPull`, `FrontReviewer` & Production Promotion (`011`)

**Feature**: `011-github-pr-governance-and-testing-promotion`  
**Date**: 2026-12-09

## 1. Core Domain Entities

### 1.1 `DevServerDeploymentRecord`
Tracks loading a feature branch onto the product's existing development server (`demo.<producto>.grupomasconsultores.cl/gitPull`).

| Field | Type | Validation / Rules |
|---|---|---|
| `deployment_id` | `str` | `dep_<16-hex>` |
| `request_id` | `str` | `pcr_<16-hex>` |
| `revision_id` | `str` | `rev_<16-hex>` |
| `trace_id` | `str` | Correlated trace id |
| `tenant_id` / `product_id` / `repo_id` | `str` | Scoped to registered repo |
| `dev_server_base_url` | `str` | Validated via SSRF/egress guard |
| `git_pull_url` | `str` | `dev_server_base_url + dev_git_pull_path` |
| `feature_branch` | `str` | Valid non-protected feature branch |
| `mode` | `str` | `"auto_http"` \| `"manual_assisted"` |
| `deployed_commit_sha` | `str \| None` | 40-char hex SHA if reported/confirmed |
| `status` | `str` | `"awaiting_manual_pull"` \| `"deployed"` \| `"failed"` |
| `confirmed_by` | `str \| None` | Actor who triggered or confirmed `/gitPull` |
| `redacted_details` | `str` | Redacted response/status summary |
| `executed_at` | `str` | UTC ISO-8601 |

### 1.2 `DevServerVerificationReport`
Read-only functional verification executed against `demo.<producto>.grupomasconsultores.cl/`.

| Field | Type | Rules |
|---|---|---|
| `verification_id` | `str` | `dvr_<16-hex>` |
| `deployment_id` | `str` | FK to `DevServerDeploymentRecord` |
| `request_id` / `revision_id` / `trace_id` | `str` | Provenance links |
| `dev_server_base_url` | `str` | Allowlisted target host |
| `checks` | `tuple[FunctionalProbeCheck, ...]` | Each: `name`, `path`, `http_status`, `passed`, `detail` |
| `status` | `str` | `"passed"` \| `"failed"` \| `"error"` |
| `executed_at` | `str` | UTC ISO-8601 |

### 1.3 `FrontReviewReport`
Output of conditional `FrontReviewerAgent`.

| Field | Type | Rules |
|---|---|---|
| `front_review_id` | `str` | `frv_<16-hex>` |
| `request_id` / `revision_id` / `trace_id` | `str` | Provenance links |
| `tenant_id` / `product_id` | `str` | Tenant/product scope |
| `status` | `str` | `"approved"` \| `"changes_requested"` \| `"failed"` \| `"skipped_not_applicable"` \| `"capture_error"` |
| `vision_mode` | `str` | `"multimodal_llm"` \| `"dom_only_fallback"` \| `"not_applicable"` |
| `matched_frontend_files` | `tuple[str, ...]` | Files in diff matching `frontend_file_globs` |
| `routes_checked` | `tuple[str, ...]` | Routes visited on `dev_server_base_url` |
| `console_errors` | `tuple[str, ...]` | Redacted JS console/page errors |
| `failed_network_requests` | `tuple[str, ...]` | Redacted HTTP 4xx/5xx asset/API requests |
| `layout_findings` | `tuple[str, ...]` | Visual/DOM findings (overflow, missing column, broken table) |
| `screenshot_artifacts` | `tuple[FrontendCaptureArtifact, ...]` | Each: `route`, `viewport`, `artifact_path`, `sha256` |
| `summary` | `str` | Human-readable verdict summary |
| `cost_usd` | `float` | `>= 0.0` (`0.0` when skipped or DOM fallback) |
| `executed_at` | `str` | UTC ISO-8601 |

### 1.4 `PullRequestRecord`
Governance tracking record for both `feature → testing` and `testing → master` Pull Requests.

| Field | Type | Rules |
|---|---|---|
| `pr_record_id` | `str` | `prr_<16-hex>` |
| `request_id` / `revision_id` / `trace_id` | `str` | Provenance links |
| `tenant_id` / `product_id` / `repo_id` | `str` | Scoped to registered repo |
| `source_branch` | `str` | Feature branch (for `testing` PR) or `testing` (for `master` PR) |
| `target_branch` | `str` | `"testing"` or `"master"` |
| `pr_number` | `int` | `>= 1` |
| `pr_url` | `str` | Pull Request URL |
| `head_sha` | `str` | 40-char hex SHA |
| `merge_commit_sha` | `str \| None` | Populated after controlled merge |
| `ci_status` | `str` | `"pending"` \| `"passed"` \| `"failed"` |
| `front_review_id` | `str \| None` | Reference to `FrontReviewReport` |
| `dev_verification_id` | `str \| None` | Reference to `DevServerVerificationReport` |
| `governance_body` | `str` | Structured PR markdown manifest (zero secrets/PII) |
| `status` | `str` | `"open"` \| `"merged"` \| `"merge_conflict"` \| `"closed"` \| `"github_auth_error"` |
| `created_at` / `updated_at` | `str` | UTC ISO-8601 |

### 1.5 `PromotionDecision` & `RollbackPullRequest`
- **`PromotionDecision`** (append-only): `decision_id` (`pmd_<16-hex>`), `pr_record_id`, `tenant_id`, `product_id`, `target_branch`, `approver_id`, `requester_id`, `author_id`, `expected_head_sha`, `observed_head_sha`, `outcome` (`"approved_and_merged"` | `"rejected"` | `"denied_4eyes"` | `"blocked_precondition"` | `"invalidated_toctou"`), `rationale`, `trace_id`, `decided_at`.
- **`RollbackPullRequest`**: `rollback_id` (`rbk_<16-hex>`), `original_pr_record_id`, `tenant_id`, `product_id`, `repo_id`, `target_branch`, `reverted_commit_sha`, `rollback_branch`, `pr_number`, `pr_url`, `requested_by`, `reason`, `trace_id`, `status`, `created_at`.

## 2. End-to-End Governance State Flow

```text
CodeChangeRevision (ready_for_pr)
   │
   ├─► 1. Push feature branch (block master/main/testing & force-push)
   ├─► 2. DevServerDeploymentService (/gitPull auto_http or manual_assisted on demo.*)
   ├─► 3. DevServerVerifier (read-only HTTP/API/wsfunction probes)
   ├─► 4. FrontReviewerAgent (conditional: approved | skipped_not_applicable; block on failed/changes_requested/capture_error)
   ├─► 5. PR feature → testing (structured forensic manifest) → merge to testing
   ├─► 6. PR testing → master → PromotionGateService (CI green + Dev pass + FrontReview ok + 4-eyes + expected_head_sha anti-TOCTOU) → merge to master
   └─► 7. Optional Rollback → git revert PR (zero force-push) + ChangeNotificationDispatcher
```

## 3. SQLite WAL Persistence (`pr_governance.db`)

- `dev_deployments`, `dev_verifications`, `front_reviews`, `pull_requests`, `rollback_prs`, and append-only `promotion_decisions` (with `BEFORE UPDATE` / `BEFORE DELETE` SQLite `ABORT` triggers).
