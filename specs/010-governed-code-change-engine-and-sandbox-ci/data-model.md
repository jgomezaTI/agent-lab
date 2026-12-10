# Phase 1 Data Model: Governed Code-Change Engine & Multi-Tier Local/CI Verification (`010`)

**Feature**: `010-governed-code-change-engine-and-sandbox-ci`  
**Date**: 2026-12-09

## 1. Core Domain Entities

### 1.1 `VerificationProfile`
Declarative per-product verification specification registered for pre-dev-server checks.

| Field | Type | Validation / Rules |
|---|---|---|
| `profile_id` | `str` | Pattern `^[a-z0-9][a-z0-9._-]{1,63}$` |
| `product_id` | `str` | Non-empty product identifier |
| `tier1_commands` | `tuple[tuple[str, ...], ...]` | Non-empty list of argv command tuples (no `shell=True`; e.g. `("python3", "-m", "unittest", "discover", "-s", "tests")`) |
| `tier1_timeout_seconds` | `int` | `5 <= value <= 120` (default `60`) |
| `tier2_runner` | `str` | Enum: `"none"` (default), `"local_docker_compose"`, `"github_actions_ci"` |
| `tier2_compose_files` | `tuple[str, ...]` | Relative compose file paths when `tier2_runner="local_docker_compose"` |
| `tier2_command` | `tuple[str, ...]` | Optional test command inside compose service |
| `tier2_workflow_name` | `str \| None` | GitHub Actions workflow/check name when `tier2_runner="github_actions_ci"` |
| `tier2_timeout_seconds` | `int` | `10 <= value <= 900` (default `300`) |
| `require_unit_tests_changed` | `bool` | Default `False` (when `True`, revision must include at least one test file modification/addition) |

### 1.2 `CodeChangeBudget`
Explicit resource and cost guardrails enforced per engine run.

| Field | Type | Default / Rules |
|---|---|---|
| `max_changed_files` | `int` | Default `10` (`1..50`) |
| `max_changed_lines` | `int` | Default `400` (`10..5000`) |
| `max_iterations` | `int` | Default `2` (`1..5`) |
| `max_cost_usd` | `float` | Default `0.50` (`> 0.0`, strictly never exceeded) |
| `allow_test_deletion` | `bool` | Default `False` |

### 1.3 `DiffGuardFinding` & `DiffGuardResult`
Deterministic static analysis output from `DiffScopeGuard`.

| Field | Type | Rules |
|---|---|---|
| `rule_id` | `str` | e.g. `out_of_scope_path`, `forbidden_path`, `budget_exceeded`, `hardcoded_secret`, `unsafe_sink`, `high_risk_migration`, `unauthorized_test_deletion` |
| `severity` | `str` | `"critical"` \| `"high"` \| `"medium"` |
| `file_path` | `str` | POSIX relative path in diff |
| `line_number` | `int \| None` | 1-based line in target file if applicable |
| `message` | `str` | Redacted diagnostic description |

`DiffGuardResult`: `passed: bool`, `high_risk_migration: bool`, `changed_files: tuple[str, ...]`, `changed_lines: int`, `findings: tuple[DiffGuardFinding, ...]`.

### 1.4 `VerificationReport`
Structured output of Tier 1 or Tier 2 execution.

| Field | Type | Rules |
|---|---|---|
| `tier` | `int` | `1` or `2` |
| `runner_kind` | `str` | `"subprocess_tier1"` \| `"none"` \| `"local_docker_compose"` \| `"github_actions_ci"` |
| `status` | `str` | `"passed"` \| `"failed"` \| `"timed_out"` \| `"skipped"` \| `"error"` |
| `exit_code` | `int` | Process exit code (`0` on pass/skip) |
| `passed_count` | `int` | `>= 0` |
| `failed_count` | `int` | `>= 0` |
| `duration_ms` | `float` | `>= 0.0` |
| `commands_executed` | `tuple[str, ...]` | Redacted command summaries |
| `redacted_log_excerpt` | `str` | Truncated (`<= 8000` chars) and redacted via `redact_text` |

### 1.5 `ReviewVerdict` & `LlmCallTelemetry`
- `ReviewVerdict`: `reviewer_name` (`"security_reviewer"` | `"optimization_reviewer"`), `verdict` (`"approved"` | `"changes_requested"` | `"rejected"`), `summary`, `findings[]`, `cost_usd`, `latency_ms`.
- `LlmCallTelemetry`: `role` (`"planner"` | `"patch_generator"` | `"security_reviewer"` | `"optimization_reviewer"`), `model_name`, `iteration`, `prompt_tokens`, `completion_tokens`, `cost_usd`, `latency_ms`.

### 1.6 `CodeChangeRevision`
Immutable candidate patch bundle persisted in `code_changes.db`.

| Field | Type | Rules |
|---|---|---|
| `revision_id` | `str` | `rev_<16-hex>` |
| `request_id` | `str` | FK to `009` `ProductChangeRequest` (`pcr_<16-hex>`) |
| `trace_id` | `str` | End-to-end forensic correlation id |
| `tenant_id` / `product_id` / `repo_id` | `str` | Scoped to registered repository |
| `feature_branch` | `str` | Non-protected feature branch |
| `revision_number` | `int` | Monotonic per `request_id` (`1, 2, ...`) |
| `base_commit_sha` | `str` | 40-char lowercase hex commit SHA |
| `diff_digest` | `str` | `sha256:<64-hex>` of canonical `unified_diff` |
| `unified_diff` | `str` | Real `git diff` applicable with `git apply --check` |
| `changed_files` | `tuple[str, ...]` | Sorted relative paths modified/added |
| `changed_lines` | `int` | Total added + removed lines |
| `diff_guard` | `DiffGuardResult` | Mandatory deterministic guard verdict |
| `tier1_report` | `VerificationReport \| None` | Mandatory unless blocked pre-execution by `DiffScopeGuard` |
| `tier2_report` | `VerificationReport \| None` | `skipped` (`runner_kind="none"`) or Tier 2 verdict |
| `review_reports` | `tuple[ReviewVerdict, ...]` | Security & Optimization reviewer reports |
| `llm_telemetry` | `tuple[LlmCallTelemetry, ...]` | Per-role cost & latency breakdown |
| `total_cost_usd` | `float` | Sum of all LLM costs (`<= max_cost_usd`) |
| `status` | `str` | `"ready_for_pr"` \| `"blocked_by_guard"` \| `"high_risk_migration"` \| `"verification_failed"` \| `"review_rejected"` \| `"needs_human_intervention"` \| `"budget_exhausted"` |
| `escalation_reason` | `str \| None` | Redacted diagnostic reason when not `ready_for_pr` |
| `created_at` | `str` | UTC ISO-8601 |

## 2. Revision Lifecycle & Escalation Flow

```text
plan & apply patch ──► DiffScopeGuard ──(fail)──► blocked_by_guard / high_risk_migration (reset workspace)
                              │ (pass)
                              ▼
                  Tier 1 Verification (<= 120s, sanitized env)
                              │
            ┌──(fail/timeout)─┴──(pass)──► Tier 2 (none | local_docker_compose | github_actions_ci)
            │                                        │
            ▼                      ┌──(fail/timeout)─┴──(pass)──► SecurityReviewer + OptimizationReviewer
   retry if iter < max             │                                          │
   & budget allows                 ▼                          ┌──(changes)────┴──(approved)──► ready_for_pr
   else needs_human_intervention / budget_exhausted           ▼
                                                       retry if iter < max & budget allows
```

## 3. SQLite WAL Persistence Layout (`code_changes.db`)

- `code_change_revisions(revision_id PRIMARY KEY, request_id, tenant_id, product_id, repo_id, trace_id, revision_number, status, diff_digest, total_cost_usd, payload_json, created_at)` with `UNIQUE(request_id, revision_number)` and SQLite `BEFORE UPDATE` / `BEFORE DELETE` abort triggers enforcing revision immutability.
