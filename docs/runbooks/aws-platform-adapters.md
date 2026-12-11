# Runbook: Jira intake and AWS platform adapters (`016`)

Deploy target: one MAS EC2 host running Docker Compose (`deploy/docker-compose.mas.yml`), a private encrypted RDS PostgreSQL, tenant secrets in SSM Parameter Store (or Secrets Manager), and logs from container stdout to CloudWatch. `node scripts/check-compose-mas.mjs` gates the compose file, both Dockerfiles and `.dockerignore` in `pnpm verify`.

## 1. Environment (no env file)

The compose file passes every secret through by name. Plataformas exports them into the deploy shell from SSM with the instance role, then runs `docker compose -f deploy/docker-compose.mas.yml up -d`. Nothing secret is written to disk on the host, baked into an image or committed.

| Variable | Value | Notes |
| --- | --- | --- |
| `AGENTLAB_IMAGE_TAG` | release tag | required by compose |
| `DATABASE_URL` | `postgresql://<user>:<password>@<rds-endpoint>:5432/agentlab?sslmode=verify-full&sslrootcert=/etc/ssl/rds/global-bundle.pem` | from SSM; RDS CA bundle mounted read-only at `/etc/ssl/rds/global-bundle.pem` |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `SESSION_SECRET` | random, 32+ bytes | from SSM |
| `VAULT_BACKEND` | `aws_ssm` (compose default) or `aws_secrets_manager` | `local_dev_encrypted` refuses to boot with `NODE_ENV=production` (AC-04) |
| `AGENTLAB_ENV` | `prod`, `staging`, ... | environment segment of every secret path |
| `AWS_REGION` | for example `us-east-1` | required for the AWS backends |
| `AGENTLAB_WEB_BASE_URL` | `https://agentlab.<dominio>` | approval links in Jira comments; https only |
| `AGENTLAB_LLM_BASE_URL`, `AGENTLAB_LLM_MODEL`, `CORS_ORIGIN`, `GITHUB_API_BASE_URL` | as in `.env.example` | |

`VAULT_MASTER_KEY` is not used by the AWS backends and must not be set in production.

## 2. Least-privilege IAM (EC2 instance role)

AWS credentials come only from the default chain (the instance role). No access keys in env.

SSM backend (`<env>` = `AGENTLAB_ENV`):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "TenantSecrets",
      "Effect": "Allow",
      "Action": ["ssm:GetParameter", "ssm:PutParameter"],
      "Resource": "arn:aws:ssm:<region>:<account>:parameter/agentlab/<env>/*"
    },
    {
      "Sid": "SecureStringKms",
      "Effect": "Allow",
      "Action": ["kms:Decrypt", "kms:Encrypt", "kms:GenerateDataKey"],
      "Resource": "arn:aws:kms:<region>:<account>:key/<agentlab-key-id>",
      "Condition": { "StringEquals": { "kms:ViaService": "ssm.<region>.amazonaws.com" } }
    }
  ]
}
```

Secrets Manager backend: `secretsmanager:GetSecretValue`, `secretsmanager:PutSecretValue` and `secretsmanager:CreateSecret` on `arn:aws:secretsmanager:<region>:<account>:secret:/agentlab/<env>/*`, plus the same KMS grant through `secretsmanager.<region>.amazonaws.com`.

Not granted: `ssm:GetParametersByPath`, `DeleteParameter`, `secretsmanager:ListSecrets`, `DeleteSecret`. The API never lists or deletes; revoking a secret in AgentLab stops its use immediately (no cache).

Paths are derived by the server: `/agentlab/<env>/<customerSlug>/<secretName>/<secretRefId>`. Every read and write is re-checked against the live customer slug with a trailing slash (so `enaex` never reaches `enaex_brasil`). A stored path outside that prefix answers `403` and writes `aws_secrets.prefix_violation` (a salted fingerprint of the attempted prefix, never the path) before any AWS call. Investigate every such audit row: it means a row was edited or migrated by hand.

## 3. Probes and readiness

- `GET /healthz`: liveness. No database, AWS, Jira or GitHub call. Always `200` while the process serves HTTP.
- `GET /readyz`: `SELECT 1` on PostgreSQL and a probe read of `/agentlab/<env>/readyz` (a missing parameter counts as reachable, so no extra IAM action is needed). Each check is capped at 3 s. `503` with `{ status: "unavailable", checks: { database, vault } }` and no error text when either is down.
- Compose gates `web` on the api `/readyz` healthcheck. Use `/healthz` for restarts and `/readyz` for load-balancer traffic.
- `/api/v1/health` remains for existing monitors.

## 4. Network

- `api` publishes no port; it joins only the `internal` network. `web` publishes `8080` and proxies `/api/` to `api:3000`.
- Security groups: the ALB (or host reverse proxy) reaches the EC2 on `8080` only; RDS accepts `5432` only from the EC2 security group and is not publicly accessible; outbound `443` for SSM/Secrets Manager (VPC endpoints preferred), Jira Cloud and the LLM gateway.
- `TRUST_PROXY=1` trusts exactly one hop (the web proxy), which appends the caller address to `X-Forwarded-For`.

## 5. Logs (CloudWatch)

The api writes single-line JSON (`nestjs-pino`) to stdout. Request logs keep only id, method, path and status; headers, cookies, query strings and bodies are not logged. Emails and RUTs are masked and `authorization`, cookies, `x-agentlab-webhook-secret`, `x-jira-webhook-secret` and token-like keys are redacted (AC-06). Ship the Docker `json-file` logs with the CloudWatch agent, or switch the compose `logging` driver to `awslogs` (the instance role then needs `logs:CreateLogStream` and `logs:PutLogEvents` on the log group).

## 6. Jira Automation setup (per customer)

1. In AgentLab, create two secrets for the customer: `jira_api_token` (value `<bot-email>:<api-token>`, allowed host `<site>.atlassian.net`) and `jira_webhook_secret` (random, 32+ characters).
2. In **Integraciones**, create the customer's Jira connection with both secrets and the site URL `https://<site>.atlassian.net`, then add routing rules (project key + trigger label + product + repository + mode).
3. In Jira Automation, add a **Send web request** action:
   - URL: `https://agentlab.<dominio>/api/v1/integrations/jira/webhook/<connectionId>`
   - Header: `X-AgentLab-Webhook-Secret: <webhook secret>`
   - `deliveryId` must be unique per rule execution and match `^[A-Za-z0-9._:-]{1,128}$`; an optional `"agentlab": { "toolName": "..." }` overrides the default tool name.
   - Body: `{ "deliveryId": "{{rule.id}}:{{issue.key}}:{{now.millis}}", "issue": { "key": "{{issue.key}}", "fields": { "summary": "{{issue.summary}}", "description": "{{issue.description}}", "labels": {{issue.labels.asJsonStringArray}}, "project": { "key": "{{issue.project.key}}" } } } }`
4. Answers: `202` accepted (mapped or unmapped), `200` duplicate (same issue and `deliveryId`), `401` any authentication failure (identical for every cause), `422` invalid payload. Unknown top-level keys are rejected (strict payload).
5. Each delivery gets exactly one Jira comment. Jira proposals are always `read_only`, created by `system:jira-intake`, and still need a different human to approve and publish. No draft PR is opened automatically.
6. Deliveries untouched for 15 minutes are marked `failed` (`interrupted`); there is no automatic retry, so re-trigger the Jira rule with a new execution if needed.

## 7. Rotation

- Webhook secret: rotate the `jira_webhook_secret` in AgentLab, then update the Jira Automation header. Requests with the old value get `401` from that moment (no grace window).
- Jira API token: rotate the `jira_api_token` value; the next comment uses it (no cache).
