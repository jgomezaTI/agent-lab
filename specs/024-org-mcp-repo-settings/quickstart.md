# Quickstart Validation Guide: Organization MCP Repository Settings and Product Repository Pairing

**Feature**: `024-org-mcp-repo-settings`
**Branch**: `024-org-mcp-repo-settings`

## Prerequisites

- Node.js `26.15.0` (`.nvmrc`) and `pnpm@12.18.0`
- Local PostgreSQL 16 running (`docker compose up -d postgres`)
- Local environment configured in `.env.local` (loaded via `scripts/with-env-local.sh`)

## 1. Apply Database Migration & Build Contracts

```bash
pnpm --filter @agentlab/contracts build
bash scripts/with-env-local.sh pnpm db:migrate
```

## 2. Start Local Development Environment

```bash
pnpm dev
```

API runs on `http://127.0.0.1:3001` and Web SPA runs on `http://127.0.0.1:5173` (with `/api` proxy).

## 3. End-to-End Validation Scenarios

1. **Create Organization with MCP Defaults (`024 AC-01`)**:
   - Open **Clientes y Repositorios** → click **Nuevo cliente**.
   - Enter identifier, display name, and optional MCP defaults (`mcpGithubOwner`, `mcpTemplateRepo`, distinct branches `master`/`testing`) and submit.
   - Verify the organization appears in **Clientes** with the MCP owner shown in the **Configuración MCP** column and an audit entry in **Actividad**.
2. **Configure Organization MCP Settings & Vault Binding (`024 AC-02`, `024 AC-03`, `024 AC-04`)**:
   - Create an active `github_pat` secret for the customer in **Bóveda de Secretos**.
   - Return to **Clientes y Repositorios**, open the row menu → **Configurar MCP**, bind the credential, and save.
   - Attempt to revoke that secret in **Bóveda de Secretos** and verify revocation is blocked with the customer MCP conflict message and a `denied` audit entry.
3. **Product Repository Pair Visibility & Duplicate Role Protection (`024 AC-05`, `024 AC-06`, `024 AC-07`, `024 AC-08`)**:
   - Create a product for the organization. Verify it appears in **Productos y pares de repositorios** with both **Repo del producto** and **Repo servidor MCP** marked **Pendiente**.
   - Open the product row menu → **Conectar repo MCP**; verify customer, product, `mcp_server`, default branches, and Vault credential are pre-filled with focus on Git URL and `allowedPaths` hidden.
   - Save and verify **Repo servidor MCP** flips to **Conectado**; attempting to register a second active `mcp_server` repository for the same product shows the localized duplicate-role conflict error.
   - Connect the **Repo del producto** with optional `allowedPaths` and verify both slots show **Conectado**.

## 4. Automated Verification Suite

```bash
pnpm --filter @agentlab/contracts build
pnpm lint:fast
pnpm typecheck
pnpm --filter @agentlab/api test
pnpm --filter @agentlab/web test
bash scripts/with-env-local.sh pnpm verify
```

Expected: all unit, API e2e, Playwright + axe-core (`@critical`), OpenAPI contract, diff coverage (≥ 80%), and spec traceability (`--spec specs/024-org-mcp-repo-settings`) gates exit `0`.
