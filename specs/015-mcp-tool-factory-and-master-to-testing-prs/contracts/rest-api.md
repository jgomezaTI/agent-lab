# REST API (015) — all under `/api/v1`, RFC 9457 errors, CSRF on mutations

| Method + path | Permission | Audit key | Success | Errors |
| --- | --- | --- | --- | --- |
| GET `/change-proposals` | `mcp_factory:ver` | — | 200 page (no `diffText`) | 401, 403 |
| GET `/change-proposals/{id}` | `mcp_factory:ver` | — | 200 detail (diff, artifacts, report) | 404 (missing/foreign) |
| POST `/change-proposals` | `mcp_factory:crear` | `mcp_factory.proposal_created` | 202 `{ id, status: "queued" }` | 409 `proposal_exists`, 422 (role/mode mismatch, tool name, prompt credential) |
| POST `/change-proposals/{id}/approve` | `mcp_factory:aprobar` | `pr_governance.proposal_approved` | 200 | 403 `four_eyes`, 409 `invalid_state` |
| POST `/change-proposals/{id}/reject` | `mcp_factory:aprobar` | `pr_governance.proposal_rejected` | 200 | 403 `four_eyes`, 409 `invalid_state`, 422 reason |
| POST `/change-proposals/{id}/publish` | `mcp_factory:publicar` | `pr_governance.pr_opened` | 200 `{ prNumber, prUrl, featureBranch, baseCommitSha, targetBranch }` | 403, 409 `approval_required` / `protected_branch` / `already_published`, 422 gate findings, 502 `hosting_failed` |

Worker-written events: `mcp_factory.generation_succeeded`, `mcp_factory.generation_failed`, `mcp_factory.contract_guard_failed`, `mcp_factory.security_gate_failed`, `mcp_factory.diff_scope_blocked`; service-written: `pr_governance.protected_branch_blocked`.
