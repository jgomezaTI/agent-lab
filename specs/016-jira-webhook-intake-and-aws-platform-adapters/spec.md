# Feature Specification: Jira Automation Webhook Intake and AWS Platform Adapters

**Feature Branch**: `016-jira-webhook-intake-and-aws-platform-adapters`
**Created**: 2026-12-10
**Status**: Draft
**Stack**: `nestjs-react` (`mas-core` + `mas-stack-nestjs-react`)
**Depends On**: `014-mas-nestjs-react-mcp-catalog-foundation`, `015-mcp-tool-factory-and-master-to-testing-prs`
**Input**: Plug AgentLab cleanly into MAS Platform Team's production AWS + Jira architecture: receive Jira Automation webhooks (shared-secret validated) to trigger MCP tool or product-change generation and comment PR summaries back on Jira tickets, and provide production adapters for AWS SSM Parameter Store / Secrets Manager, RDS PostgreSQL TLS, and CloudWatch JSON logging.

## Architecture & Modularity Contract

- **New NestJS Modules** (`apps/api/src/modules/`):
  - `jira-intake`: Shared-secret authenticated webhook endpoint (`POST /api/v1/integrations/jira/webhook`), replay/idempotency guard keyed by `(jiraIssueKey, webhookDeliveryId)`, ticket parser mapping Jira project/labels/custom fields to `(customerId, productId, mode)`, asynchronous dispatch to `mcp-factory` via `@nestjs/event-emitter`, and Jira REST v3 comment publisher posting diff summary, contract check badges, and PR link (`master` -> `testing`) back to the originating ticket.
  - `aws-secrets`: Production implementation of `SecretVaultPort` from `014` backed by AWS SSM Parameter Store (SecureString) and AWS Secrets Manager using `@aws-sdk/client-ssm` and `@aws-sdk/client-secrets-manager`, enforcing strict path prefix isolation (`/agentlab/<env>/<customerSlug>/...`) and short-lived in-memory caching with zero plaintext persistence in PostgreSQL.
- **New Web Feature** (`apps/web/src/features/integrations/`):
  - Configuration and diagnostics UI for Jira Automation mappings (client <-> Jira project/label rules, webhook delivery history, retry status) and Vault backend status (`aws_ssm` | `aws_secrets_manager` | `local_dev_encrypted`).
- **Deployment Artifacts** (`deploy/`):
  - `deploy/docker-compose.mas.yml` running `api` + `web` on an internal Docker network (matching Plataformas' EC2 Compose + private encrypted RDS PostgreSQL + CloudWatch JSON stdout logs model, with zero public DB ports and secrets injected via AWS SSM/IAM role).
- **Shared Contracts** (`packages/contracts/src/`):
  - `integrations/index.ts` (Zod v4.2+ schemas for Jira webhook payloads, client mapping rules, delivery logs, and AWS secret provider config) + new audit keys in `packages/contracts/src/audit/index.ts`.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Trigger MCP Tool or Code Proposal from a Jira Ticket (Priority: P1)

As a support engineer or platform coordinator working in Jira, when I label or transition a Jira ticket (e.g., `agentlab-mcp-tool` or `agentlab-code-change`), Jira Automation sends a webhook to AgentLab; AgentLab validates the shared secret, maps the ticket to the right client and repository, generates the `tools/custom/*.ts` tool or product patch (`master` -> `feature/*` -> PR to `testing`), and posts a structured comment back on the Jira ticket with the summary, risk tier, and PR link.

**Why this priority**: Matches Slide 5 of MAS Platform Team's architecture (Jira Automation webhook with shared secret -> agent -> structured comment back in Jira), allowing teams to use AgentLab without leaving Jira.

**Independent Test**: Send a signed Jira webhook payload for a mapped client with label `agentlab-mcp-tool`; verify invalid/missing shared secret returns `401`, duplicate delivery IDs are idempotently ignored (`200` no-op), valid payloads trigger `mcp-factory` asynchronously (`202`), create a `ChangeProposal`, post a formatted comment to the mocked Jira API containing the PR URL and masked details, and log all steps in `AuditLog`.

### User Story 2 - Resolve Production Secrets from AWS SSM Parameter Store / Secrets Manager (Priority: P1)

As a platform/infrastructure engineer deploying AgentLab on MAS's AWS EC2 + RDS environment, I want AgentLab to read GitHub PATs, LiteLLM keys, Jira API tokens, and webhook shared secrets directly from AWS SSM Parameter Store or AWS Secrets Manager using the EC2 IAM instance role—never storing plaintext secrets in `.env` files, repositories, or local SQLite databases.

**Why this priority**: Enforces Slide 10 & Slide 14 compliance (*"Secretos en SSM o Secrets Manager, nunca en el repositorio"*), removing the main security objection to deploying AgentLab in MAS production.

**Independent Test**: Configure `VAULT_BACKEND=aws_ssm` (and `aws_secrets_manager`) against mocked AWS SDK clients; verify prefix enforcement (`/agentlab/<env>/<customerSlug>/*`) prevents cross-tenant secret path access, verify rotation/read works with zero plaintext logged, and verify startup fails fast in `NODE_ENV=production` if `local_dev_encrypted` backend is selected.

### User Story 3 - Deploy Cleanly on MAS EC2 + RDS PostgreSQL + CloudWatch (Priority: P2)

As an operations engineer, I want a production-ready `deploy/docker-compose.mas.yml` and health/readiness probes (`/healthz` without external calls, `/readyz` checking RDS + Vault connectivity) outputting single-line JSON `nestjs-pino` logs ready for CloudWatch Logs with PII automatically redacted.

**Why this priority**: Ensures drop-in operational compatibility with MAS's single-EC2 Docker Compose + private encrypted RDS PostgreSQL + AWS Backup + CloudWatch topology (Slides 3, 4, 13, 14).

**Independent Test**: Validate `deploy/docker-compose.mas.yml`, verify `GET /healthz` returns `200` even when RDS/Jira are unreachable, verify `GET /readyz` reports component health accurately, and verify log output is valid single-line JSON with `email`, `rut`, `authorization`, and `x-jira-webhook-secret` masked.

### Edge Cases

- Jira Automation sends a webhook with an invalid or missing shared secret -> `401` immediately using constant-time comparison (`crypto.timingSafeEqual`), zero processing, logged as `jira_intake.webhook_rejected`.
- Jira ticket cannot be mapped to any registered client/product -> AgentLab posts a polite Spanish clarification comment on Jira (without creating any branch/PR) and marks the delivery `unmapped`.
- A `SecretReference` attempts to reference an AWS SSM path outside `/agentlab/<env>/<customerSlug>/` (path traversal or another tenant's prefix) -> rejected with `403` and logged as `aws_secrets.prefix_violation`.
- `NODE_ENV=production` boots with `VAULT_BACKEND=local_dev_encrypted` -> NestJS bootstrap refuses to start (fail-closed).

## Clarifications

### Session 2026-12-11 (implementer decisions under the owner's "most conservative option" rule; see plan.md Decisions)

- Q: How does the public webhook know the tenant? -> A: Each customer has one `JiraConnection`; the webhook URL carries its id and the `X-AgentLab-Webhook-Secret` header is compared (constant time) only with that connection's vault secret. The body never selects a tenant.
- Q: Is `x-jira-webhook-secret` accepted? -> A: No. `X-AgentLab-Webhook-Secret` is the only accepted header; both names are redacted in logs.
- Q: Which principal and risk tier do Jira proposals use? -> A: `system:jira-intake`, scoped to the connection's customer with `mcp_factory:crear` only, `riskTier = read_only`; a different human still approves and publishes. `shouldAutoOpenDraftPr` must be `false` in 016.
- Q: Is `duplicate` stored? -> A: No; a repeat answers `200` and creates no row.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: `POST /api/v1/integrations/jira/webhook/:connectionId` (one Jira connection per customer, see Clarifications) MUST be explicitly decorated `@Public()` for cookie-auth bypass while enforcing mandatory shared-secret verification (`X-AgentLab-Webhook-Secret` header compared via `crypto.timingSafeEqual` against the Vault-stored secret), returning `401` on mismatch.
- **FR-002**: The `jira-intake` module MUST enforce idempotency using `(jiraIssueKey, deliveryId)` persisted in PostgreSQL (`JiraWebhookDelivery`) so Jira Automation retries never generate duplicate branches or duplicate PRs.
- **FR-003**: Admins with `integraciones:configurar` MUST be able to manage tenant-scoped `JiraRoutingRule` records mapping Jira `(projectKey, labelOrComponent)` to `(customerId, productId, repositoryId, defaultMode)` with full server-side pagination and soft-delete.
- **FR-004**: On valid webhook receipt, `jira-intake` MUST return `202 Accepted` within 300 ms, emit an internal domain event (`jira.ticket.received`) to run `mcp-factory` asynchronously, and post a structured Jira comment (via Jira Cloud REST API v3 using a Vault-resolved token with 10s timeout) containing: proposal status, mode, target repository, `master` -> `feature/*` -> `testing` PR link (or approval-pending link in AgentLab UI), and `correlationId`.
- **FR-005**: The `aws-secrets` module MUST implement `SecretVaultPort` for both `aws_ssm` (`GetParameter` with `WithDecryption: true`, `PutParameter` SecureString) and `aws_secrets_manager` (`GetSecretValue`, `PutSecretValue`), enforcing strict per-tenant path prefix `/agentlab/<env>/<customerSlug>/` on every read/write.
- **FR-006**: Production fail-closed startup check MUST reject `VAULT_BACKEND=local_dev_encrypted` when `NODE_ENV=production`, requiring `aws_ssm` or `aws_secrets_manager`.
- **FR-007**: `GET /healthz` MUST return `200` with `{ status: "ok" }` without touching PostgreSQL, Jira, GitHub, or AWS; `GET /readyz` MUST verify RDS PostgreSQL connectivity and secret backend reachability within a 3s timeout.
- **FR-008**: `nestjs-pino` MUST redact all sensitive headers and PII fields (`authorization`, `cookie`, `x-jira-webhook-secret`, `token`, `password`, `rut`, `email`) so CloudWatch Logs receives compliant single-line JSON.
- **FR-009**: `deploy/docker-compose.mas.yml` MUST define internal-only networking, non-root Node 26 Alpine containers, PostgreSQL TLS configuration (`DATABASE_URL` with `sslmode=verify-full` for RDS), and `.env.example` with zero hardcoded secrets.

### Key Entities

- **JiraRoutingRule**: Tenant mapping from Jira project/label to AgentLab product/repository (`id`, `customerId`, `jiraProjectKey`, `triggerLabel`, `productId`, `repositoryId`, `defaultMode`, `shouldAutoOpenDraftPr`, `deletedAt`).
- **JiraWebhookDelivery**: Idempotent delivery tracker (`id`, `customerId`, `deliveryId`, `jiraIssueKey`, `status` [`accepted` | `unmapped` | `completed` | `failed` | `duplicate`], `proposalId`, `jiraCommentId`, `errorCode`, `createdAt`).

## Criterios de aceptación

- **AC-01**: Given a Jira webhook request with missing or invalid `X-AgentLab-Webhook-Secret`, when calling `POST /api/v1/integrations/jira/webhook/:connectionId`, then the API returns `401` using constant-time verification and logs `jira_intake.webhook_rejected`.
- **AC-02**: Given a valid signed Jira webhook matching a `JiraRoutingRule`, when received twice with the same `(jiraIssueKey, deliveryId)`, then the first call returns `202`, triggers `mcp-factory`, and posts one Jira comment with the PR/approval link, while the second call returns `200` as a deduplicated no-op.
- **AC-03**: Given `VAULT_BACKEND=aws_ssm` or `aws_secrets_manager`, when resolving a secret for `customerSlug="enaex_brasil"`, then paths under `/agentlab/<env>/enaex_brasil/*` succeed while any path outside that prefix fails with `403` and logs `aws_secrets.prefix_violation`.
- **AC-04**: Given `NODE_ENV=production` with `VAULT_BACKEND=local_dev_encrypted`, when booting `apps/api`, then bootstrap fails closed with a clear configuration error.
- **AC-05**: Given RDS PostgreSQL is unreachable, when calling `GET /healthz`, then the API still returns `200` without touching RDS, whereas `GET /readyz` returns `503` reporting database unavailability.
- **AC-06**: Given any webhook, secret resolution, or error log line emitted by `nestjs-pino`, when inspecting stdout JSON logs, then PII (`rut`, `email`) and secrets (`authorization`, `x-jira-webhook-secret`, tokens) are masked.

## Eventos de bitácora

All keys MUST be registered in `packages/contracts/src/audit/index.ts`:

| Event Key | Actor | Affected Person / Subject | Result | Safe Metadata | Tone |
| --- | --- | --- | --- | --- | --- |
| `jira_intake.routing_rule_created` | Admin | JiraRoutingRule | `success` | `customerId`, `ruleId`, `jiraProjectKey`, `triggerLabel`, `defaultMode` | `positive` |
| `jira_intake.routing_rule_deleted` | Admin | JiraRoutingRule | `success` | `customerId`, `ruleId`, `softDelete: true` | `warning` |
| `jira_intake.webhook_accepted` | Jira Automation | JiraWebhookDelivery | `success` | `customerId`, `jiraIssueKey`, `deliveryId`, `proposalId` | `info` |
| `jira_intake.webhook_rejected` | External caller | Jira webhook | `denied` | `reason`, `ipFingerprint` | `danger` |
| `jira_intake.comment_posted` | System | Jira issue | `success` / `error` | `customerId`, `jiraIssueKey`, `proposalId`, `jiraCommentId` | `positive` |
| `aws_secrets.prefix_violation` | System / Actor | SecretReference | `denied` | `customerId`, `attemptedPrefixFingerprint` | `danger` |

## User-Facing Copy

**Product Locale**: `es-CL`

| Context / Surface | String Key (if known) | Literal Text |
| --- | --- | --- |
| Main navigation: Integrations | `nav.integrations` | "Integraciones" |
| Section title: Jira Automation | `integrations.jira.title` | "Webhook de Jira Automation" |
| Section title: AWS Secrets Backend | `integrations.aws.title` | "Almacén de Secretos (AWS SSM / Secrets Manager)" |
| Button: Add Jira routing rule | `integrations.jira.addRule` | "Agregar regla de enrutamiento Jira" |
| Status badge: Production AWS SSM active | `integrations.aws.active` | "AWS SSM activo (producción)" |
| Jira comment header (auto-posted) | `integrations.jira.commentHeader` | "Propuesta generada por AgentLab (rama feature desde master → PR a testing)" |

## Success Criteria *(mandatory)*

- **SC-001**: Jira webhook intake handles valid, invalid, unmapped, and duplicate payloads with 100% idempotency and sub-300 ms webhook ack latency.
- **SC-002**: AWS SSM Parameter Store and Secrets Manager adapters pass 100% of tenant prefix-isolation, fail-closed production startup, and zero-plaintext-leak tests.
- **SC-003**: `deploy/docker-compose.mas.yml` passes container startup, `/healthz`, `/readyz`, and CloudWatch JSON PII-masking checks.
- **SC-004**: `pnpm verify` passes 100% locally.
