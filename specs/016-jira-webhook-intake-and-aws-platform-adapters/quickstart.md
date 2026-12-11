# Quickstart: 016

```bash
pnpm install
scripts/with-env-local.sh pnpm db:migrate
pnpm permissions:sync
pnpm dev                                   # API + web from the repo root
pnpm --filter @agentlab/api test           # unit (fakes for Jira and AWS)
scripts/with-env-local.sh pnpm --filter @agentlab/api test:e2e
pnpm --filter @agentlab/web exec playwright test e2e/integrations.spec.ts
node scripts/check-compose-mas.mjs         # static compose gate
```

Local secret backend stays `VAULT_BACKEND=local_dev_encrypted`. AWS backends need `AGENTLAB_ENV`, `AWS_REGION` and the EC2 instance role (see `docs/runbooks/aws-platform-adapters.md`).
