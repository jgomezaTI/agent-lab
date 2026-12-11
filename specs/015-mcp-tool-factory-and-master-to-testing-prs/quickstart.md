# Quickstart: 015

## Local
1. `pnpm install`, `docker compose up -d postgres`, `pnpm db:setup`, `pnpm permissions:sync`.
2. Environment only from `.env.local` through `scripts/with-env-local.sh` (never `.env`): `AGENTLAB_LLM_BASE_URL`, `AGENTLAB_LLM_MODEL`, `GITHUB_API_BASE_URL` (see `.env.example`).
3. `pnpm verify` (lint, types, unit, API e2e with local git fixtures, MCP e2e, Playwright + axe). No test reaches GitHub or LiteLLM.

## Flow
1. Clientes y repos: register the MCP repo (`mcp_server`, `productionBranch=master`, `integrationBranch=testing`, GitHub PAT secret) and the product repo (`product_app`, non-empty `allowedPaths`).
2. Bóveda: add a `litellm_api_key` secret whose allowed host is the LiteLLM host.
3. Fábrica MCP: generate a proposal; wait for "Pendiente de aprobación" or read the findings.
4. Aprobaciones y PR: a second user approves with a reason, then "Abrir PR hacia testing".

## Live verification (SC-003, human-run, not automated)
Run once by a person with a PAT scoped to a sandbox/fixture repository: confirm the branch `feature/agentlab-*` is created from `master` (`git merge-base --is-ancestor`), the PR is a draft with `base = testing`, and the catalog shows `pr_open`. AgentLab agents never create live PRs on `MAS-Consultores/SGDHabitat` without that explicit human run.
