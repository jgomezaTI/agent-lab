# Research: 016 Jira Webhook Intake and AWS Platform Adapters

## R1. Shared-secret verification without timing leaks
- **Decision**: hash presented and stored secrets with SHA-256 and compare the 32-byte digests with `crypto.timingSafeEqual`. When the connection is unknown or unusable, compare the presented digest against a per-process random digest and still answer `401`.
- **Rationale**: raw `timingSafeEqual` throws on unequal lengths (length leak); digests are always 32 bytes. The dummy compare keeps the unknown-connection path on the same code path.
- **Alternatives**: HMAC body signatures (Jira Automation "Send web request" only supports static headers); a platform-wide secret (mixes tenants).

## R2. Tenant resolution for a public endpoint
- **Decision**: connection-scoped route `/integrations/jira/webhook/:connectionId`; the connection row gives `customerId`; the body never selects a tenant.
- **Alternatives**: `X-AgentLab-Customer` header (same trust as the route, less discoverable); body `customerId` (unauthenticated).

## R3. AWS SDK usage
- **Decision**: `SSMClient` and `SecretsManagerClient` built once per process with `AWS_REGION` and the default credential chain (EC2 instance role). Thin gateways translate SDK errors (`ParameterNotFound`, `ResourceNotFoundException`) into `null`/`not_found`; everything else is `unavailable`. Secrets Manager writes try `PutSecretValue` and fall back to `CreateSecret` on `ResourceNotFoundException`.
- **Testing**: gateways take an object with `send(command)`; specs pass stubs that record commands. No `aws-sdk-client-mock`.

## R4. Path policy
- **Decision**: `/agentlab/<env>/<customerSlug>/<name>/<secretRefId>`; checks: exact prefix with trailing slash (so `enaex` never matches `enaex_brasil`), lowercase segment grammar, no `..`, `//`, `%`, backslash or control characters, env equal to `AGENTLAB_ENV`. Hash (SHA-256, 16 hex) of the attempted prefix (first three segments) goes to the audit row, never the path itself.

## R5. Health at the root
- **Decision**: `setGlobalPrefix("api", { exclude: ["healthz", "readyz"] })` in the shared `applyRouting`, handlers `VERSION_NEUTRAL`. Each readiness check races a 3 s timer that is cleared in `finally`.

## R6. Log masking
- **Decision**: pino-http `serializers.req` -> `{ id, method, url }` (query dropped), `serializers.res` -> `{ statusCode }`, so headers never reach stdout; the `logMethod` hook redacts sensitive keys (now including the two webhook header names) and masks RUT/email in string values and plain messages.

## R7. Jira Cloud comment
- **Decision**: `POST {site}/rest/api/3/issue/{key}/comment`, body ADF, `Authorization: Basic base64(email:token)`, `AbortSignal.timeout(10_000)`, `redirect: "error"`, site regex `^https://[a-z0-9][a-z0-9-]{0,62}\.atlassian\.net$` re-checked in the adapter, issue key regex `^[A-Z][A-Z0-9_]{0,19}-[1-9][0-9]{0,9}$`.

## R8. Container images
- **Decision**: multi-stage `node:26-alpine`, `USER node`, `pnpm deploy --prod` for the API; static SPA served by a dependency-free Node server. Compose: internal network, no Postgres service (RDS), no published DB port, `read_only: true`, `cap_drop: [ALL]`, `no-new-privileges`, healthchecks on `/healthz`.
