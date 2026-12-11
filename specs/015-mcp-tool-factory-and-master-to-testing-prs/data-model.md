# Data Model: 015

## ChangeProposal (`change_proposals`, owner module `mcp-factory`)

| Field | Column | Type | Notes |
| --- | --- | --- | --- |
| id | id | uuid text PK | |
| customerId | customer_id | text FK customers | tenant key |
| productId | product_id | text FK products | |
| repositoryId | repository_id | text FK repositories | role must match mode (`mcp_server` for `mcp_custom_tool`, `product_app` for `product_repo_change`) |
| mode | mode | text | `mcp_custom_tool` \| `product_repo_change` |
| prompt | prompt | text | <= 4,000 chars, PII-masked, credential-free |
| toolName | tool_name | text null | required for `mcp_custom_tool` (MAS naming regex) |
| riskTier | risk_tier | text | `read_only` \| `write_reversible` \| `write_high_risk` |
| status | status | text | see state machine |
| baseBranch | base_branch | text | snapshot of `productionBranch` |
| targetBranch | target_branch | text | snapshot of `integrationBranch` |
| baseCommitSha | base_commit_sha | text null | `master` HEAD of the workspace |
| featureBranch | feature_branch | text null | set at publish |
| diffText | diff_text | text null | <= 512 KiB, excluded from list selects |
| contractReportJson | contract_report_json | jsonb null | gate report |
| validationReportJson | validation_report_json | jsonb null | verification evidence |
| errorCode | error_code | text null | generation/publish failure code |
| prNumber / prUrl | pr_number / pr_url | int null / text null | |
| correlationId | correlation_id | text null | request id |
| requestedById / approvedById | requested_by_id / approved_by_id | text / text null | |
| createdAt / updatedAt / deletedAt / deletedBy | | | soft delete |

Indexes: `(customer_id, deleted_at, status, created_at)`, `(repository_id)`, partial unique `(repository_id, tool_name) WHERE tool_name IS NOT NULL AND deleted_at IS NULL AND status NOT IN ('rejected','failed','gate_failed','pr_open')` (`pr_open` since migration `20261213000000_proposal_slot_release`, so a tool can be iterated after its PR), unique `(repository_id, feature_branch)`.

State machine: `queued -> generating -> (pending_approval | gate_failed | failed)`; `pending_approval -> approved | rejected`; `approved -> publishing`; `publishing -> pr_open | approved (retryable: clone, push, credential or GitHub failure, `errorCode` kept; the retry rebuilds the same commit) | gate_failed | failed (unsupported host, missing diff, rejected PR body, `branch_exists`)`; `factory_busy` (slot queue full) is retryable. A periodic sweep (5 min) fails in-flight rows untouched for 15 min with `errorCode = interrupted`. Proposal `approved` means "may publish"; catalog `approved` means "QA on demo.* passed" — different words on purpose.

## GeneratedFileArtifact (`generated_file_artifacts`, owner `mcp-factory`, append-only)

`id`, `proposal_id` FK, `file_path`, `change_type` (`added`|`modified`), `lines_added`, `lines_removed`, `sha256`, `created_at`. Index `(proposal_id)`.

## ApprovalDecision (`approval_decisions`, owner `pr-governance`, append-only)

`id`, `proposal_id` (no FK across module ownership; validated through the `mcp-factory` barrel), `customer_id`, `decision` (`approved`|`rejected`), `decided_by_id`, `reason` (1..500), `created_at`. Trigger `approval_decisions_append_only` rejects UPDATE/DELETE.

## McpToolRecord (014, additive)

`feature_branch text NULL`. Upserted at PR open with `lifecycle_status = 'pr_open'`, `pr_url`, `feature_branch`, compliance JSON, `template_version`, `source_file_path = tools/custom/<tool>.ts`.
