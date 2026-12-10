# Quickstart: 014 AgentLab monorepo

Prerequisites: Node.js 26.15.0 (`.nvmrc`), pnpm 12.18.0, Docker, `git`. Local values live only in `.env.local` (copy `.env.example`; never commit it). `scripts/with-env-local.sh <cmd>` exports `.env.local` without printing values and maps `TEST_DATABASE_URL` to `SEED_DATABASE_URL` for E2E runs.

```bash
docker compose up -d postgres
pnpm install --frozen-lockfile
scripts/with-env-local.sh pnpm db:setup          # prisma generate + migrate deploy + seed + permissions:sync
scripts/with-env-local.sh pnpm dev               # API (@agentlab/api) + SPA (@agentlab/web) together
```

Per package:

```bash
pnpm --filter @agentlab/contracts build
scripts/with-env-local.sh pnpm --filter @agentlab/api test
scripts/with-env-local.sh pnpm --filter @agentlab/api test:e2e
pnpm --filter @agentlab/web test
scripts/with-env-local.sh pnpm verify            # full gate (lint, typecheck, madge, casl, openapi, tests, traceability)
```

Manual check: open `http://localhost:5173`, log in with the seeded local admin (`admin@agentlab.local`, password from `SEED_ADMIN_PASSWORD` in `.env.local`), create a client and product, register an `mcp_server` repository (`productionBranch` `master`, `integrationBranch` `testing`, at least one forbidden path), bind a GitHub PAT secret, press "Probar escaneo estático" and review "Herramientas MCP" and "Actividad".
