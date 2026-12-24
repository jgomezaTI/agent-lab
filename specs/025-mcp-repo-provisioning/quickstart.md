# Quickstart: Automated GitHub MCP Server Repository Provisioning

**Feature**: `025-mcp-repo-provisioning`

## Local Setup & Verification

1. Ensure Node 26 (`.nvmrc`) and local Postgres (`agentlab-postgres`) are running:
   ```bash
   export NVM_DIR="$HOME/.nvm" && . "$NVM_DIR/nvm.sh" && nvm use 26
   ```
2. Apply migration, regenerate Prisma client, and sync new permission (`repositorios:provisionar`):
   ```bash
   bash scripts/with-env-local.sh pnpm db:migrate
   bash scripts/with-env-local.sh pnpm permissions:sync
   ```
3. Build contracts and verify OpenAPI / CASL:
   ```bash
   pnpm --filter @agentlab/contracts build
   node scripts/generate-openapi.mjs
   pnpm casl && pnpm openapi:check
   ```
4. Run unit, API E2E, Playwright + axe, and full verification gates:
   ```bash
   pnpm verify
   ```

## Manual Smoke Flow (against Local Mock GitHub or Real Org PAT)

1. Navigate to `/clients`, configure an organization's MCP defaults (`Configurar MCP`) with a GitHub owner and an active `github_pat` secret allowed for `github.com`.
2. In **Productos y pares de repositorios**, open `Acciones` on a product with `Repo servidor MCP: Pendiente` and select **Crear repo MCP en GitHub**.
3. Review pre-filled defaults (private visibility badge, normalized repo name `mcp-<org>-<product>`, `builtin` or `github_template`, branches, Vault secret) and submit **Crear e inicializar repositorio**.
4. Observe busy lock (`Creando repositorio en GitHub…`), modal close, success toast, updated **Conectado** badge in Products, and registered `mcp_server` repository with `DEFAULT_MCP_FORBIDDEN_PATHS`.
