#!/usr/bin/env bash
# Run a command with variables from .env.local exported (values are never printed).
# TEST_DATABASE_URL is exposed as SEED_DATABASE_URL so API e2e suites hit agentlab_test.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ ! -f "$root/.env.local" ]]; then
  echo "missing .env.local (copy .env.example)" >&2
  exit 1
fi
set -a
# shellcheck disable=SC1091
. "$root/.env.local"
set +a
if [[ -z "${SEED_DATABASE_URL:-}" && -n "${TEST_DATABASE_URL:-}" ]]; then
  export SEED_DATABASE_URL="$TEST_DATABASE_URL"
fi
cd "$root"
exec "$@"
