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

## SC-004 manual p95 check (T067, not a gate)

A timing assertion would break the deterministic test rule, so p95 latency is measured by hand on a local PostgreSQL:

1. Load volume into the local database (never staging): `scripts/with-env-local.sh pnpm db:setup`, then create one client with 500 repositories and 500 MCP tools through the API (for example a small loop with `curl` and the session cookie of the seeded admin).
2. Warm up with 20 requests per endpoint, then time 200 requests each for `GET /api/v1/clients?page=1&pageSize=20`, `GET /api/v1/repositories?page=1&pageSize=20`, `GET /api/v1/mcp-tools?page=1&pageSize=20` and `GET /api/v1/audit-logs?page=1&pageSize=20`, for example `for i in $(seq 200); do curl -s -o /dev/null -w '%{time_total}\n' -b cookies.txt "$URL"; done | sort -n | sed -n '190p'` (the 190th of 200 sorted samples is p95).
3. SC-004 holds when every p95 is under 0.300 s. Record the numbers and the machine in the PR description; if one fails, run `EXPLAIN ANALYZE` on the query from the API debug log and check the index on its filter.

Manual check: open `http://localhost:5173`, log in with the seeded local admin (`admin@agentlab.local`, password from `SEED_ADMIN_PASSWORD` in `.env.local`), create a client and product, register an `mcp_server` repository (`productionBranch` `master`, `integrationBranch` `testing`, at least one forbidden path), bind a GitHub PAT secret, press "Probar escaneo estático" and review "Herramientas MCP" and "Actividad".
