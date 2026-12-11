---
description: "Task list for 016 Jira webhook intake and AWS platform adapters"
---

# Tasks: Jira Automation Webhook Intake and AWS Platform Adapters

**Input**: `specs/016-jira-webhook-intake-and-aws-platform-adapters/` (spec.md, plan.md, research.md, data-model.md, contracts/, quickstart.md)

**Required MAS Inputs**: `.specify/memory/constitution.md`, `.specify/memory/stack.md`, `.specify/memory/security-guidelines.md` (wins on conflict), `.specify/memory/language-policy.md`.

**Tests**: required. Deterministic only: `FakeJiraClient`, stubbed AWS SDK clients (`send`), fake health probes; no Jira, AWS, GitHub or LiteLLM call.

**Traceability**: every AC is cited (`// covers: AC-0X`, describe `016/AC-0X`) in at least one `*.spec.ts`; `pnpm verify` runs `check-spec-traceability.mjs` for 014, 015 and 016.

| AC | Tasks | Test evidence |
| --- | --- | --- |
| AC-01 | T020, T021, T024, T040 | `apps/api/src/modules/jira-intake/webhook-secret.spec.ts`, `apps/api/src/modules/jira-intake/jira-intake.spec.ts`, `apps/api/test/jira-intake.e2e.ts` |
| AC-02 | T022–T027, T040 | `apps/api/src/modules/jira-intake/jira-intake.spec.ts`, `apps/api/src/modules/jira-intake/jira-dispatch.spec.ts`, `apps/api/test/jira-intake.e2e.ts`, `apps/web/e2e/integrations.spec.ts` |
| AC-03 | T030–T035, T041 | `apps/api/src/modules/aws-secrets/secret-path.spec.ts`, `apps/api/src/modules/aws-secrets/aws-secrets.spec.ts`, `apps/api/test/aws-secrets.e2e.ts` |
| AC-04 | T011, T036 | `apps/api/src/config/env.spec.ts`, `apps/api/test/aws-secrets.e2e.ts` (boot refuses) |
| AC-05 | T050–T052 | `apps/api/src/modules/health/health.spec.ts`, `apps/api/test/health.e2e.ts` |
| AC-06 | T053–T055 | `apps/api/src/logging/log-masking.spec.ts`, `apps/api/test/jira-intake.e2e.ts` |

## Phase 1: Setup

- [ ] T001 Branch `016-jira-webhook-intake-and-aws-platform-adapters` from local `main` (015 merged `--no-ff`); `.specify/feature.json` -> `specs/016-jira-webhook-intake-and-aws-platform-adapters`.
- [ ] T002 Dependencies (owner-approved, >= 30 days, Apache-2.0): `@aws-sdk/client-ssm` 3.1164.0, `@aws-sdk/client-secrets-manager` 3.1164.0 in `apps/api`; `check-new-deps --base main` green; lockfile committed.
- [ ] T003 `pnpm verify` runs `check-spec-traceability.mjs --spec specs/016-...` and `node scripts/check-compose-mas.mjs` (+ `--self-test`).

## Phase 2: Foundation (blocks every story)

- [ ] T010 Contracts `packages/contracts/src/integrations/index.ts`: webhook payload (strip unknown keys, ADF or string description, label and key grammars), connection/rule/delivery create + list + view schemas, `VAULT_BACKENDS`, vault status view, es-CL message keys; subpath export; provider types `jira_api_token`, `jira_webhook_secret`; 9 audit keys in `audit/index.ts`.
- [ ] T011 Env: `VAULT_BACKEND` (enum, default `local_dev_encrypted`), `AGENTLAB_ENV` (slug, default `dev`), `AWS_REGION` (required for AWS backends), `AGENTLAB_WEB_BASE_URL` (https or empty); production + local backend throws (AC-04); `VAULT_MASTER_KEY` only for the local backend; `.env.example` updated (drop unused `AWS_SSM_PREFIX`, `JIRA_BASE_URL`, `JIRA_WEBHOOK_SECRET_REF`); `env.spec.ts`.
- [ ] T012 Prisma `jira-intake.prisma` + back relations; migration `20261214000000_jira_intake` (partial unique indexes); `eslint/model-ownership.js` adds `jira-intake`.
- [ ] T013 CASL manifest `integraciones` (`ver`, `configurar`), `SUBJECT_BY_CATEGORY`, `permission-catalog.ts`, e2e `ALL_PERMISSIONS`; `pnpm permissions:sync`.
- [ ] T014 Vault `SecretStorePort` (`write/read/ping`, `useFactory` on `VAULT_BACKEND`), local adapter over the 014 cipher, `VaultService` create/rotate/reveal through the port (AWS: no `secret_versions` row), `revealInbound` (webhook secret, provider-typed) and `revealForHost`; `vault.spec.ts` stays green.

## Phase 3: US1 Jira webhook intake (P1)

- [ ] T020 `webhook-secret.verifier.ts`: SHA-256 digests + `timingSafeEqual`, dummy compare for unusable connections; spec (missing, empty, shorter, longer, wrong, correct, array header). AC-01.
- [ ] T021 `jira-webhook.controller.ts`: `@Public()` (reason comment), `@NoAudit` (reason), route `/integrations/jira/webhook/:connectionId`, 202/200 via `@Res({ passthrough: true })`.
- [ ] T022 `jira-ticket.parser.ts`: ADF to text, caps, PII masking, prompt assembly; spec.
- [ ] T023 `jira-intake.service.ts`: authenticate -> parse -> insert delivery (unique race => 200) -> audit -> emit `jira.ticket.received`; spec with in-memory doubles. AC-01, AC-02.
- [ ] T024 Rejections audited as `jira_intake.webhook_rejected` (`reason`, `ipHash`, no `customerId`, actor `anonymous`).
- [ ] T025 `jira-dispatch.service.ts`: `@OnEvent` listener: rule match, `McpFactoryService.create` with `system:jira-intake` principal (`read_only`), one comment, delivery `completed`/`unmapped`/`failed`, audits; stale sweep (15 min, `unref`, cleared on destroy); spec. AC-02.
- [ ] T026 `jira-comment.ts` (ADF, es-CL copy, approval link, correlation id, sanitized) and `jira-rest.client.ts` (site allowlist, issue key grammar, 10 s timeout, `redirect: "error"`, Basic credential only in the header); spec with stubbed `fetch`.
- [ ] T027 `jira-config.controller.ts` + `jira-config.service.ts`: connections (one per customer, secrets live/same customer/provider/host), rules (product/repository ownership, role fits mode, `autoOpenDraftPr=false`), deliveries; soft delete; tenant 404; spec.

## Phase 4: US2 AWS secret stores (P1)

- [ ] T030 `secret-path.policy.ts` (build + assert, trailing-slash prefix, grammar, traversal, encoded, env); table spec incl. `enaex` vs `enaex_brasil`. AC-03.
- [ ] T031 `aws-clients.token.ts`: SDK clients from `AWS_REGION`, default credential chain.
- [ ] T032 `secret-gateway.ts`: SSM (`GetParameter WithDecryption`, `PutParameter SecureString Overwrite`) and Secrets Manager (`GetSecretValue`, `PutSecretValue` with `CreateSecret` fallback) gateways; probe semantics; spec with stub `send`.
- [ ] T033 `aws-secret-store.service.ts`: policy on every read/write, `PrefixViolation` (zero SDK calls) + `aws_secrets.prefix_violation` audit (hash only); spec. AC-03.
- [ ] T034 Vault maps `PrefixViolation` to a `403` problem on test/reveal paths.
- [ ] T035 `GET /integrations/vault-status`.
- [ ] T036 Boot test: production + local backend refuses to compile the app. AC-04.

## Phase 5: US3 Deploy, health, logs (P2)

- [ ] T050 `/healthz` (no IO) and `/readyz` (Prisma `SELECT 1` in `health.repository.ts` + store ping, 3 s cap each, 503 without error text); `applyRouting` excludes both from the prefix; spec with never-resolving fakes and fake timers. AC-05.
- [ ] T051 e2e: `/healthz` 200 with a broken probe, `/readyz` 503 when the database probe fails, `/api/v1/health` still 200. AC-05.
- [ ] T052 `deploy/docker-compose.mas.yml`, `deploy/Dockerfile.api`, `deploy/Dockerfile.web`, `deploy/web-server.mjs`; `scripts/check-compose-mas.mjs` (+ self-test fixtures).
- [ ] T053 Logging: `pii.ts` shared masker, redaction keys `x-agentlab-webhook-secret`, `x-jira-webhook-secret`; string values masked; pino-http serializers drop headers and query. AC-06.
- [ ] T054 `log-masking.spec.ts`: real pino-http middleware writing to a captured stream; every line single-line JSON; no secret, RUT or email in clear. AC-06.
- [ ] T055 Runbook `docs/runbooks/aws-platform-adapters.md` (least-privilege IAM, env, readiness, RDS TLS).

## Phase 6: Web `integrations`

- [ ] T060 Route `/integrations` (lazy), nav `nav.integrations`, es-CL strings, activity labels.
- [ ] T061 Connections section (form with `packages/ui` primitives), rules table + add-rule dialog + delete, deliveries table, vault backend card.
- [ ] T062 Component tests for components with logic; hooks spec.
- [ ] T063 Playwright + axe `apps/web/e2e/integrations.spec.ts` (`@critical`), `quality-gates.json` feature entry. AC-02.

## Phase 7: E2E and convergence

- [ ] T040 `apps/api/test/jira-intake.e2e.ts`: 401 cases + audit + no row; 202 then 200 with one proposal and one comment; concurrent duplicate; unmapped comment; cross-tenant 404 on rules/deliveries/connections; log capture.
- [ ] T041 `apps/api/test/aws-secrets.e2e.ts`: AWS backend over stub clients, create/rotate/test without `secret_versions` rows, tampered path => 403 + audit + zero SDK calls.
- [ ] T070 OpenAPI regenerated, public API snapshots, `pnpm lint`, `pnpm verify` green (logged to `~/.cache/agentlab-016/verify-r1.log`), evidence file for review.

## Analysis (speckit-analyze, before coding)

| Id | Severity | Finding | Resolution |
| --- | --- | --- | --- |
| A1 | CRITICAL | Public webhook with no tenant discriminator (pre-plan Q16-01) | Connection-scoped route; secret per connection; plan Q16-01 |
| A2 | HIGH | Spec FR-005 asks for a get/put port; 014 port is seal/open | New `SecretStorePort` (plan Q16-02) |
| A3 | HIGH | Header name differs inside the spec (`X-AgentLab-Webhook-Secret` vs `x-jira-webhook-secret`) | FR-001 header is canonical; both redacted |
| A4 | HIGH | `@Audit` failure rows read `customerId` from the untrusted body | Webhook audits written by the service (`@NoAudit` with reason) |
| A5 | HIGH | pino-http request logs could carry headers outside the `logMethod` hook | Serializers drop headers; stdout-capture spec (AC-06) |
| A6 | HIGH | Proposal principal undefined for machine intake | `system:jira-intake`, one customer, `mcp_factory:crear` only, `read_only`, human approval unchanged |
| A7 | MEDIUM | Spec result `error` not in `AUDIT_RESULTS` | stored as `failure` |
| A8 | MEDIUM | `duplicate` listed as a stored status | response-only; repeats create no row |
| A9 | MEDIUM | Event lost if the process dies after `202` | stale sweep marks `failed/interrupted` |
| A10 | MEDIUM | `AC-03` 403 needs a reachable path | stored path re-checked on every read; tampered row e2e |
| A11 | LOW | FR-009/SC-003 have no AC | static compose gate + runbook; container start not run in CI (no images built locally) |
