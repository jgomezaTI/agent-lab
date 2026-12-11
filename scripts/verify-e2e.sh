#!/usr/bin/env bash
# Last stage of `pnpm verify`: API e2e, MCP e2e and Playwright + axe against the e2e database.
# Locally it loads .env.local through with-env-local.sh (values never printed), checks Chromium,
# migrates the e2e database and runs the suites. A missing database fails the gate.
# In CI the same suites run in the `integration-shard` job (with a Postgres service), drafts included,
# so the `verify` job says so explicitly instead of skipping silently.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"
if [[ "${CI:-}" == "true" ]]; then
  echo "verify:e2e: CI runs API/MCP e2e and Playwright + axe in the integration-shard job (drafts included)"
  exit 0
fi
if [[ -z "${AGENTLAB_E2E_ENV:-}" ]]; then
  export AGENTLAB_E2E_ENV=1
  exec scripts/with-env-local.sh bash "$0" "$@"
fi
export LOGIN_THROTTLE_LIMIT="${LOGIN_THROTTLE_LIMIT:-1000}"
export MCP_ENABLED="${MCP_ENABLED:-true}"
if [[ -z "${SEED_DATABASE_URL:-}" ]]; then
  echo "verify:e2e: SEED_DATABASE_URL (or TEST_DATABASE_URL) is missing in .env.local" >&2
  exit 1
fi
node scripts/ensure-playwright.mjs
# Doubles as the database check: an unreachable e2e database fails here, loudly.
DATABASE_URL="$SEED_DATABASE_URL" pnpm --filter @agentlab/api exec prisma migrate deploy
node scripts/harness-telemetry.mjs --gate e2e-api -- pnpm test:e2e:api
node scripts/harness-telemetry.mjs --gate e2e-mcp -- pnpm test:e2e:mcp
node scripts/harness-telemetry.mjs --gate e2e-web -- pnpm test:e2e:web
