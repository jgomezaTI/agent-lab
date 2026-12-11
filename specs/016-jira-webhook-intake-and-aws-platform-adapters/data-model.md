# Data Model: 016

All tables are new (additive migration `20261214000000_jira_intake`). Owner module: `jira-intake`.

## JiraConnection (`jira_connections`)
| Column | Type | Notes |
| --- | --- | --- |
| id | text PK | uuid, part of the webhook URL |
| customer_id | text FK customers | tenant |
| site_url | text | `https://<site>.atlassian.net` |
| api_token_secret_ref_id | text | vault `jira_api_token` (value `<email>:<token>`, allowed host = site host) |
| webhook_secret_ref_id | text | vault `jira_webhook_secret` |
| created_by_id | text | admin user |
| created_at, updated_at, deleted_at, deleted_by | | soft delete |

Indexes: partial unique `(customer_id) WHERE deleted_at IS NULL`; `(customer_id, deleted_at, created_at)`.

## JiraRoutingRule (`jira_routing_rules`)
| Column | Type | Notes |
| --- | --- | --- |
| id | text PK | |
| customer_id | text FK customers | |
| jira_project_key | text | `^[A-Z][A-Z0-9_]{0,19}$` |
| trigger_label | text | `^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$` |
| product_id | text FK products | same customer |
| repository_id | text FK repositories | same customer + product, role fits mode |
| default_mode | text | `mcp_custom_tool` / `product_repo_change` |
| auto_open_draft_pr | boolean default false | must stay false in 016 |
| created_at, updated_at, deleted_at, deleted_by | | soft delete |

Indexes: partial unique `(customer_id, jira_project_key, trigger_label) WHERE deleted_at IS NULL`; `(customer_id, deleted_at, created_at)`.

## JiraWebhookDelivery (`jira_webhook_deliveries`)
| Column | Type | Notes |
| --- | --- | --- |
| id | text PK | |
| customer_id | text FK customers | from the connection (never null) |
| connection_id | text | |
| delivery_id | text | from the body |
| jira_issue_key | text | |
| status | text | `accepted`, `unmapped`, `completed`, `failed` (`duplicate` is a response status only: repeats create no row) |
| rule_id, proposal_id, jira_comment_id, error_code | text null | |
| correlation_id | text null | request id |
| created_at, updated_at | | |

Indexes: unique `(customer_id, jira_issue_key, delivery_id)`; `(customer_id, created_at)`; `(status, updated_at)`.

No raw payload, summary or description is stored (Ley 19.628/21.719). The masked prompt lives only in the 015 proposal.

## Existing entities
- `SecretReference.secret_key_path`: `local://<customerId>/<name>` (local backend) or `/agentlab/<env>/<slug>/<name>/<id>` (AWS); with AWS no `secret_versions` row is written.
- Provider types gain `jira_api_token` and `jira_webhook_secret` (text column, no migration).
