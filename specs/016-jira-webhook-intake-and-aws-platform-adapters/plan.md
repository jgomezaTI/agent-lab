# Implementation Plan: Jira Automation Webhook Intake and AWS Platform Adapters

**Branch**: `016-jira-webhook-intake-and-aws-platform-adapters` | **Date**: 2026-12-11 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/016-jira-webhook-intake-and-aws-platform-adapters/spec.md`; pre-plan `016.md` (Planificador Specs, 2026-12-10).

## Summary

Connect AgentLab to MAS Platform Team's Jira + AWS production model on top of 014/015.

1. `jira-intake` (new module): per-customer `JiraConnection` (site URL + two vault secret references), tenant-scoped `JiraRoutingRule` CRUD (create/list/soft delete, server pagination), and a public webhook `POST /api/v1/integrations/jira/webhook/:connectionId` authenticated by `X-AgentLab-Webhook-Secret` (SHA-256 digests compared with `crypto.timingSafeEqual` against the secret bound to that connection only). A new `(customerId, jiraIssueKey, deliveryId)` row answers `202`; a repeat answers `200` without a second row. The handler emits `jira.ticket.received` (`@nestjs/event-emitter`); the listener maps the ticket to a rule, creates a 015 proposal through `McpFactoryService.create` with a least-privilege integration principal, and posts exactly one Jira Cloud REST v3 comment (ADF, 10 s timeout, `https://<site>.atlassian.net` only, no redirects) with status, mode, repository, the AgentLab approval link and `correlationId`. Unmapped tickets get one polite es-CL clarification comment and no proposal.
2. `aws-secrets` (new module): production secret stores for `aws_ssm` (`GetParameter WithDecryption`, `PutParameter SecureString`) and `aws_secrets_manager` (`CreateSecret`/`PutSecretValue`/`GetSecretValue`), behind thin gateways over the official SDK clients. Every read and write is checked against `/agentlab/<env>/<customerSlug>/`; a violation is a `403` problem plus `aws_secrets.prefix_violation` (hash of the attempted prefix only) and zero SDK calls. With an AWS backend, Postgres keeps only the reference row (no ciphertext, no plaintext).
3. `vault` (014, extended): a `SecretStorePort` selected by `VAULT_BACKEND` (`local_dev_encrypted` keeps the 014 AES-256-GCM rows; AWS backends delegate to `aws-secrets`). `NODE_ENV=production` with `local_dev_encrypted` refuses to boot.
4. `health` (014, extended): `GET /healthz` (no IO) and `GET /readyz` (Postgres `SELECT 1` + secret store probe, 3 s cap each, `503` without error text) at the root, outside the `api` prefix; `/api/v1/health` stays.
5. Logging: pino-http request/response serializers keep only method, path (no query) and status; header names `x-agentlab-webhook-secret` and `x-jira-webhook-secret` join the redaction list; Chilean RUT/email masking applies to string values too. Proven by a stdout-capture spec.
6. Web `integrations` feature (`/integrations`): Jira connections, routing rules (add dialog, soft delete, server pagination), delivery history, and the secret backend card.
7. Deploy: `deploy/docker-compose.mas.yml`, `deploy/Dockerfile.api`, `deploy/Dockerfile.web`, `deploy/web-server.mjs`, a static compose gate (`scripts/check-compose-mas.mjs`) and the runbook `docs/runbooks/aws-platform-adapters.md` (least-privilege IAM).

## Technical Context

**Selected Stack**: `nestjs-react` — NestJS + React (API + SPA)

**Language/Version**: TypeScript 6.0.3 strict, Node.js 26 Active LTS, pnpm 12.18.0 (unchanged).

**Primary Dependencies**: 014/015 stack. New, approved by the product owner (Javier Gómez) for 016: `@aws-sdk/client-ssm` 3.1164.0 and `@aws-sdk/client-secrets-manager` 3.1164.0 (Apache-2.0, published 2026-11-06, every new transitive pin >= 30 days old; `check-new-deps` green). `@nestjs/event-emitter` 12.0.2 and `openai` were already added by 015. No `@nestjs/terminus`, no `aws-sdk-client-mock`, no YAML parser, no Jira SDK (native `fetch`).

**Storage**: PostgreSQL. New schema file `apps/api/prisma/schema/jira-intake.prisma`; additive migration `20261214000000_jira_intake` (three new tables, partial unique indexes). No change to existing tables' columns.

**Testing**: Vitest unit specs per policy/guard/service/adapter with in-memory fakes (`FakeSsmClient`, `FakeSecretsManagerClient` stub `send`; `FakeJiraClient`; fake `HealthProbe`); Supertest e2e on real Postgres with the Jira client port overridden and the secret store forced to the AWS adapter over fake SDK clients; stdout-capture spec for logs; Playwright + axe with the API mocked (`@critical` on the main flow). **No test calls Jira, AWS, GitHub or LiteLLM.**

**Target Platform**: Linux containers on MAS EC2 (Docker Compose) + private RDS PostgreSQL + CloudWatch stdout JSON.

**Project Type**: pnpm monorepo (`apps/api`, `apps/web`, `packages/contracts`, `packages/ui`).

**Performance Goals**: webhook ack < 300 ms (auth + one insert + emit; the Jira call and the proposal run after the response); readiness <= 3 s per check.

**Constraints**: env only through `apps/api/src/config`; Prisma only in `*.repository.ts`; no network or IO inside DB transactions; no module state; 300 lines/file, 60 lines/function, <= 3 params; no lint suppression anywhere; tenant from the authenticated connection only, never from the body.

**Scale/Scope**: one Jira connection per customer; tens of webhooks per customer per day.

## Constitution Check

*GATE: passed before Phase 0 research; re-checked after Phase 1 design.*

| Gate | Status | Evidence |
| --- | --- | --- |
| I. Security (deny by default, secrets) | PASS | Webhook `@Public()` only behind the per-connection shared secret (constant time, digest compare, dummy compare on unknown connection); every other endpoint `@Can()`; secrets only from the vault; AWS values never logged/returned; prefix policy on every read/write. |
| II. Traceability | PASS | 6 spec audit keys + 3 additive keys registered; admin mutations `@Audit`; webhook and background events written by `AuditService` with `system:jira-intake` / `anonymous` actors and the request correlation id. |
| III. Explicit data models | PASS | `JiraConnection`, `JiraRoutingRule`, `JiraWebhookDelivery` with indexes and partial unique indexes. |
| IV. Performance | PASS | Async dispatch (202), explicit selects, bounded timeouts. |
| V. Unit testing | PASS | One spec per policy/service/adapter, table-driven prefix and secret cases. |
| VII. Error handling | PASS | RFC 9457 problems; webhook 401 body never says why. |
| VIII. Stack-constrained | PASS | `nestjs-react`; approved libraries (owner approval for AWS SDK recorded above). |
| XI. Conventional Commits | PASS | Every commit checked with `.specify/scripts/bash/check-commit-msg.sh`. |
| Modularidad estricta | PASS | `jira-intake -> mcp-factory, vault, clients, audit` and `vault -> aws-secrets -> audit`; never the reverse (madge clean); model ownership updated. |
| Migraciones seguras | PASS | Additive only (new tables); `lint-migrations` and `upgrade-on-data` unchanged. |
| Soft delete | PASS | Connections and rules carry `deleted_at/deleted_by`; deliveries are history rows. |
| A/B Generated MCP contract | N/A | 016 generates no code; it triggers 015, which keeps every gate. |
| C Branch invariant | PASS | 016 never touches git; proposals keep `master -> feature/* -> PR to testing` and the human four-eyes approval. |
| D Tenant isolation / zero raw secrets | PASS | Tenant resolved from the connection; deliveries, rules and connections carry `customerId`; cross-tenant reads answer 404; AWS paths prefixed per tenant. |
| E Salt Security | PASS | Jira text is masked, capped and passed to 015 as untrusted prompt text; 015 secret scan rejects credentials. |

## MAS Stack Validation

| Topic | Decision |
| --- | --- |
| Health route convention (spec `/healthz`, CI `/api/v1/health`, guideline `/health/live|ready`) | PASS: spec wins for 016 (`/healthz`, `/readyz` at the root via `setGlobalPrefix` exclusion + `VERSION_NEUTRAL`); `/api/v1/health` stays for the existing CI check. |
| Async mechanism | PASS: `@nestjs/event-emitter` (security-guidelines default, owner-approved in 015). |
| Locale | PASS: es-CL only (`locales/es-CL.json`). |
| `security-guidelines.md` vs spec | Guidelines win (owner rule): throttling on the public endpoint (global DB throttler), no raw body storage, no external calls in transactions. |

## Migration checklist

- [x] New SQL lives in a new `prisma/migrations/20261214000000_jira_intake/migration.sql`. No edits to a migration already on the base branch.
- [x] `NOT NULL` only on new tables (no existing table altered).
- [x] No destructive statement (not applicable).
- [x] `tasks.md` includes `pnpm lint` (migration lint plus negative fixtures); the `upgrade-on-data` CI job already exists from 014 and is unchanged.

## Decisions (ambiguities resolved before coding)

The owner asked to pick the most conservative option for every ambiguity and that `security-guidelines.md` wins. Each item is an implementer decision under that rule, open to owner confirmation.

| ID | Question (pre-plan) | Decision |
| --- | --- | --- |
| Q16-01 | Tenant discriminator and header | One `JiraConnection` per customer. The webhook URL carries the connection id: `POST /api/v1/integrations/jira/webhook/:connectionId`. The secret is compared only against that connection's `jira_webhook_secret` (no scan across tenants). Canonical header `X-AgentLab-Webhook-Secret` (FR-001); `x-jira-webhook-secret` is NOT accepted, but both are redacted in logs. Unknown, deleted or malformed connection id, deleted customer, revoked secret, missing or wrong header: identical `401` and a dummy digest compare so timing does not reveal which case happened. |
| Q16-02 | Vault port | New `SecretStorePort` in `vault` (`write/read/ping`) selected by `VAULT_BACKEND` with `useFactory`; the 014 `SecretVaultPort` (seal/open) stays as the local adapter's cipher. `VAULT_MASTER_KEY` is required only for `local_dev_encrypted`. |
| Q16-03 | Jira settings | `jira_connections` table: `siteUrl` (`https://<site>.atlassian.net` only), `apiCredentialRefId` (`jira_api_token` secret whose value is `<bot-email>:<api-token>`, allowed host = site host) and `webhookSecretRefId` (`jira_webhook_secret`). No email column (no PII at rest). Jira Cloud REST v3 only. |
| Q16-04 | Proposal principal | `system:jira-intake`, a synthetic tenant context limited to the connection's customer and to `mcp_factory:crear`. Jira proposals always use `riskTier = read_only` and still need a different human with `mcp_factory:aprobar` and a human publish. `shouldAutoOpenDraftPr` is stored but must be `false` in 016 (the API rejects `true`). |
| Q16-05 | Rule uniqueness and matching | Unique per customer: `(customer_id, jira_project_key, trigger_label)` among live rules. A rule matches when the issue's project key equals `jiraProjectKey` and one of its labels equals `triggerLabel`; the oldest matching rule wins. The rule decides the mode (`defaultMode`); the repository role must fit the mode and the repository must belong to the product and customer (checked at creation). Components are not matched in 016. |
| Q16-06 | Comment policy | Exactly one comment per delivery, posted after the proposal is created (or after the delivery is marked unmapped/failed). No later edits in 016. The comment carries no prompt or diff text. |
| Q16-07 | Status codes | `202` new delivery (mapped or unmapped), `200` duplicate (no second row, no event), `401` authentication failure, `422` invalid payload (after authentication). |
| Q16-08 | `deliveryId` | Required body field `deliveryId` (`^[A-Za-z0-9._:-]{1,128}$`), set in the Jira Automation body (for example a smart value of the rule execution). No manual retry endpoint in 016; history shows the status and error code. |
| Q16-09 | Health | `/healthz` + `/readyz` at the root; `/api/v1/health` kept. Store probe: `GetParameter`/`GetSecretValue` on `/agentlab/<env>/readyz`; "not found" counts as reachable (no extra IAM action). |
| Q16-10 | Rule update | Not in 016 (create + soft delete cover FR-003 "manage"); no update audit key. |
| Q16-11 | CASL subject for deliveries | One category `integraciones` mapped to `JiraRoutingRule`; connections and deliveries use the same tenant `where` fragment (`customerId in scope`), and every delivery row has a non-null `customerId` (taken from the connection). |
| Q16-12 | es-CL copy | Listed below. |
| Q16-13 | RDS password | Out of the image: Plataformas injects `DATABASE_URL` at deploy time from SSM into the container environment (compose `environment:` passthrough, no `.env` file); the RDS CA bundle is mounted read-only at `/etc/ssl/rds/global-bundle.pem` and referenced with `sslrootcert`. Documented in the runbook. |
| Q16-14 | PII masking | One implementation in `apps/api/src/logging/pii.ts`; `audit` re-exports it. The golden wrapper keeps its own copy (it ships into client repos). |
| Q16-15 | Libraries and env names | AWS SDK approved; env: `VAULT_BACKEND`, `AGENTLAB_ENV`, `AWS_REGION`, `AGENTLAB_WEB_BASE_URL`. The unused placeholders `AWS_SSM_PREFIX`, `JIRA_BASE_URL`, `JIRA_WEBHOOK_SECRET_REF` leave `.env.example` (Jira settings are per customer). |
| Q16-16 | Secret cache | No cache (most conservative: revocation and rotation apply immediately). The spec's "short-lived caching" is optional and deferred. |
| Q16-17 | Caller-supplied paths | AWS paths are derived by the server (`/agentlab/<env>/<slug>/<name>/<secretRefId>`) and re-checked on every read against the row's live customer slug; a stored path outside the prefix (tampered, migrated or bound row) is a `403` + `aws_secrets.prefix_violation`. |
| Q16-18 | Duplicate scope | Idempotency key `(customerId, jiraIssueKey, deliveryId)`; insert races resolve on the unique index (one `202`, the rest `200`). |
| Q16-19 | Event loss after `202` | A crash between the response and the listener leaves the delivery `accepted`; a sweep marks rows untouched for 15 min as `failed/interrupted` (timer with `unref()`, cleared on destroy). No automatic retry (no duplicate proposals). |
| Q16-20 | Web container | Node 26 Alpine, non-root, `deploy/web-server.mjs` (no dependencies) serving the SPA and proxying `/api/` to the API service on the internal network. |

## Project Structure

```text
apps/api/src/modules/
  jira-intake/   index.ts, jira-intake.module.ts, jira-intake.permissions.ts,
                 jira-webhook.controller.ts, jira-connections.controller.ts, jira-rules.controller.ts, integrations-status.controller.ts,
                 jira-intake.service.ts (webhook), jira-dispatch.service.ts (listener + sweep),
                 jira-config.service.ts (connections, rules, deliveries),
                 jira-intake.repository.ts, webhook-secret.guard.ts, jira-ticket.service.ts,
                 jira-comment.token.ts (ADF builder, es-CL copy), jira-client.token.ts, jira-rest-client.service.ts, *.spec.ts
  aws-secrets/   index.ts, aws-secrets.module.ts, secret-path.guard.ts, aws-clients.token.ts,
                 secret-gateway.service.ts (SSM + Secrets Manager gateways), aws-secret-store.service.ts, *.spec.ts
  vault/         secret-store.token.ts, local-secret-store.service.ts (+ VaultService/Module/Repository changes)
  health/        health.controller.ts, health.repository.ts, readiness.service.ts, health.spec.ts
apps/api/src/logging/  pii.ts, redact.ts, pino-options.ts (+ specs)
apps/api/src/config/   env.ts (+ env.spec.ts)
apps/api/prisma/schema/jira-intake.prisma, migrations/20261214000000_jira_intake/
apps/api/test/  jira-intake.e2e.ts, aws-secrets.e2e.ts, health.e2e.ts, support/jira-doubles.e2e.ts
packages/contracts/src/integrations/index.ts (+ audit keys, vault provider types)
apps/web/src/features/integrations/ (api, components, hooks), routes/integrations.tsx, e2e/integrations.spec.ts
deploy/  docker-compose.mas.yml, Dockerfile.api, Dockerfile.web, web-server.mjs
scripts/check-compose-mas.mjs, docs/runbooks/aws-platform-adapters.md
```

## Endpoints

| Method + path | Auth | Audit key | Notes |
| --- | --- | --- | --- |
| POST `/api/v1/integrations/jira/webhook/:connectionId` | `@Public()` + shared secret | `jira_intake.webhook_accepted` / `jira_intake.webhook_rejected` (service) | 202 / 200 duplicate / 401 / 422 |
| GET `/api/v1/integrations/jira/connections` | `integraciones:ver` | — | paginated, `customerId` filter |
| POST `/api/v1/integrations/jira/connections` | `integraciones:configurar` | `jira_intake.connection_created` | 409 one live connection per customer |
| DELETE `/api/v1/integrations/jira/connections/:id` | `integraciones:configurar` | `jira_intake.connection_deleted` | soft delete; 409 while live rules exist |
| GET `/api/v1/integrations/jira/routing-rules` | `integraciones:ver` | — | paginated, `customerId`, `jiraProjectKey` filters |
| POST `/api/v1/integrations/jira/routing-rules` | `integraciones:configurar` | `jira_intake.routing_rule_created` | 409 duplicate, 422 ownership/role |
| DELETE `/api/v1/integrations/jira/routing-rules/:id` | `integraciones:configurar` | `jira_intake.routing_rule_deleted` | soft delete |
| GET `/api/v1/integrations/jira/deliveries` | `integraciones:ver` | — | paginated, `customerId`, `status` filters |
| GET `/api/v1/integrations/vault-status` | `integraciones:ver` | — | `{ backend, environment, isProduction }`, never values |
| GET `/healthz`, GET `/readyz` | `@Public()` | — | root, version neutral |

## Audit events

Spec keys: `jira_intake.routing_rule_created`, `jira_intake.routing_rule_deleted`, `jira_intake.webhook_accepted` (metadata `jiraIssueKey`, `deliveryId`, `status`; `proposalId` lands on the delivery row and on `comment_posted` because the proposal is created after the `202`), `jira_intake.webhook_rejected` (`reason`, `ipFingerprint`; `customerId` only from the connection in the URL, never from the untrusted body; sampled per caller), `jira_intake.comment_posted` (`success`/`failure`; spec `error` maps to the stack vocabulary `failure`), `aws_secrets.prefix_violation` (`attemptedPrefixFingerprint`). Additive: `jira_intake.connection_created`, `jira_intake.connection_deleted`, `jira_intake.dispatch_failed`.

## Language Strings & User-Facing Copy (es-CL)

| Key | Literal |
| --- | --- |
| `nav.integrations` | "Integraciones" |
| `integrations.title` | "Integraciones" |
| `integrations.jira.title` | "Webhook de Jira Automation" |
| `integrations.aws.title` | "Almacén de Secretos (AWS SSM / Secrets Manager)" |
| `integrations.jira.addRule` | "Agregar regla de enrutamiento Jira" |
| `integrations.aws.active` | "AWS SSM activo (producción)" |
| `integrations.aws.secretsManager` | "AWS Secrets Manager activo" |
| `integrations.aws.local` | "Bóveda local cifrada (solo desarrollo)" |
| `integrations.jira.commentHeader` | "Propuesta generada por AgentLab (rama feature desde master → PR a testing)" |
| `integrations.jira.unmappedComment` | "Hola. AgentLab no encontró una regla de enrutamiento para este ticket (proyecto y etiqueta). No se creó ninguna rama ni PR. Pide a un administrador que agregue la regla o revisa la etiqueta del ticket." |
| `integrations.connections.*` | "Conexiones Jira", "Agregar conexión", "Sitio Jira", "Credencial API de Jira", "Secreto del webhook", "URL del webhook", "Aún no hay conexiones.", "Eliminar conexión" |
| `integrations.rules.*` | "Reglas de enrutamiento", "Proyecto Jira", "Etiqueta", "Modo", "Repositorio", "Aún no hay reglas.", "Eliminar regla" |
| `integrations.deliveries.*` | "Historial de entregas", "Ticket", "Estado", "Código de error", "Correlación", "Aún no hay entregas." |
| `integrations.status.*` | "Aceptada", "Sin regla", "Completada", "Falló", "Duplicada" |
| `activity.events.jira_intake.*`, `activity.events.aws_secrets.*` | one label per audit key |

## Complexity Tracking

| Violation | Severity | Why Needed | Simpler / Compliant Alternative Rejected Because |
| --- | --- | --- | --- |
| Webhook path adds `/:connectionId` to the FR-001 path | LOW | Tenant must come from an authenticated, tenant-scoped secret, never from the body, and secrets must not be scanned across tenants | A single platform secret mixes tenants; a body field for the tenant is unauthenticated input |
| Webhook audit written by the service (`@NoAudit` with reason) | LOW | `@Audit` on failure reads `customerId` from the untrusted body, which would let a caller attribute rejected rows to any tenant | Decorator semantics are shared by every 014/015 handler |
| No in-memory secret cache | LOW | Immediate rotation/revocation | Spec wording allows it but no FR/AC requires it |
| Webhook bounds in the DB bucket table plus a 250 ms floor on every `401` (review M6) | LOW | Unauthenticated floods must not reach the vault, AWS or the audit table, and latency must not reveal which connection ids exist | An in-memory limiter is per process and forbidden module state; equalizing with a dummy AWS read would spend IAM calls on attackers |
| `SecretBindingRegistry` port instead of a vault -> jira-intake query (review M5) | LOW | Revocation must see Jira bindings without an import cycle or vault code touching a jira-owned model | A raw SQL count on `jira_connections` from the vault breaks model ownership |
| No Jira comment edits on PR open | LOW | One comment per delivery (Q16-06) keeps the integration idempotent | Edits need a second outbound path per proposal event |
| AWS write inside the vault create/rotate transaction | LOW | The row and the SSM/Secrets Manager value must not diverge: a failed AWS write rolls the row back; the derived path only exists once the row id does | A write after commit could leave a row pointing at no value |
| Audit metadata keys `ipFingerprint` / `attemptedPrefixFingerprint` (spec said `ipHash` / `attemptedPrefixHash`) | LOW | The 014 audit policy (security-guidelines wins) rejects metadata keys containing `hash`; `ipFingerprint` is the 014 key and derivation (salted SHA-256, 16 hex) | Relaxing the audit key policy weakens a security gate |
| Webhook payload `.strict()` at the top level | LOW | `mas/zod-strict-writes`; unknown top-level keys answer `422` after authentication | Stripping silently hides caller mistakes |
| Timers in `jira-dispatch.service.ts` (`mas/no-timer-scheduling` warning) | LOW | Stale-delivery sweep (Q16-19) every 5 min, `unref()`, cleared on destroy; same accepted warning as 015 until the queue decision | BullMQ/pg-boss is pending the owner decision (approved-libraries.md) |
| Rule form inline, not a dialog | LOW | Same pattern as the vault and factory forms; fewer focus-trap cases for axe | A dialog adds no behavior in 016 (no rule edit) |
| Compose logs via `json-file` with rotation | LOW | CloudWatch agent ships stdout without new IAM; `awslogs` documented in the runbook | `awslogs` needs `logs:*` grants on the instance role |
