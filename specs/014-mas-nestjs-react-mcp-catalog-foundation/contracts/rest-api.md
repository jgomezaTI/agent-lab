# REST Contract: 014 (all routes under `/api/v1`, JSON, RFC 9457 errors)

Errors use `application/problem+json`: `{ type, title, status, detail?, instance, correlationId, errors? }` for `400`, `401`, `403`, `404`, `405`, `409`, `422`, `500`. Mutations require the `x-csrf-token` header matching the CSRF cookie (`__Host-csrf_token` in secure deployments, `csrf_token` in local development) and an `Origin` in `CORS_ORIGIN` or equal to the request host; `Sec-Fetch-Site: cross-site` is rejected. Only `/api/v1/mcp` and its sub-paths skip the session guards. A route without `@Can`, `@Authenticated` or `@Public` answers `403 missing_policy`. Lists return `{ items, page, pageSize, total }`.

| Method & path | Permission | Audit key | Notes |
| --- | --- | --- | --- |
| GET `/health` | `@Public` | — | liveness |
| POST `/auth/login` | `@Public` | `auth.login_succeeded` / `auth.login_failed` | sets cookies |
| POST `/auth/refresh` | `@Public` | `auth.refresh` | rotation |
| POST `/auth/logout` | `@Authenticated` | `auth.logout` | |
| GET `/auth/me` | `@Authenticated` | — | `{ sub, permissions, customerIds }` |
| GET `/clients` | `clients:ver` | — | sort `displayName,slug,createdAt`; filter `q`, `status`, `includeDeleted` (needs `clients:restaurar`) |
| POST `/clients` | `clients:crear` | `clients.customer_created` | |
| PATCH `/clients/:id` | `clients:editar` | `clients.customer_updated` | |
| DELETE `/clients/:id` | `clients:eliminar` | `clients.customer_deleted` | soft delete |
| POST `/clients/:id/restore` | `clients:restaurar` | `clients.customer_restored` | |
| GET `/products` | `productos:ver` | — | filter `customerId`, `includeDeleted` (needs `productos:restaurar`) |
| POST `/products` | `productos:crear` | `clients.product_created` | |
| PATCH `/products/:id` | `productos:editar` | `clients.product_updated` | `displayName`, `stackType` |
| DELETE `/products/:id` | `productos:eliminar` | `clients.product_deleted` | soft delete |
| POST `/products/:id/restore` | `productos:restaurar` | `clients.product_restored` | 409 while the customer is deleted |
| GET `/repositories` | `repositorios:ver` | — | filter `customerId`, `productId`, `repoRole`, `includeDeleted` (needs `repositorios:restaurar`) |
| POST `/repositories` | `repositorios:crear` | `clients.repository_registered` | 422 same branch / empty forbiddenPaths |
| PATCH `/repositories/:id` | `repositorios:editar` | `clients.repository_updated` | changing `gitUrl` unbinds the secret; binding a secret needs `secretos:rotar`; 422 when the secret host does not match |
| DELETE `/repositories/:id` | `repositorios:eliminar` | `clients.repository_deleted` | soft delete |
| POST `/repositories/:id/restore` | `repositorios:restaurar` | `clients.repository_restored` | |
| POST `/repositories/:id/scans` | `repositorios:escanear` | `scanner.repository_scanned` | body `{ ref? }`, default `productionBranch`; diagnostics `secret_host_mismatch`, `byte_limit_exceeded` |
| GET `/repositories/:id/scans` | `repositorios:ver` | — | snapshots, newest first |
| GET `/secrets` | `secretos:ver` | — | metadata only |
| POST `/secrets` | `secretos:crear` | `vault.secret_created` | body has `value` (write-only) and optional `allowedHost` (default `github.com` for `github_pat`) |
| POST `/secrets/:id/rotate` | `secretos:rotar` | `vault.secret_rotated` | 409 `concurrent_rotation` |
| POST `/secrets/:id/test` | `secretos:probar` | `vault.secret_tested` | `{ ok, latencyMs }` |
| DELETE `/secrets/:id` | `secretos:revocar` | `vault.secret_revoked` | 409 while bound |
| GET `/mcp-tools` | `herramientas_mcp:ver` | — | filter `customerId`, `lifecycleStatus`, `compliant`, `category` |
| POST `/mcp-tools` | `herramientas_mcp:crear` | `mcp.tool_registered` | manual registration (draft) |
| PATCH `/mcp-tools/:id/status` | `herramientas_mcp:cambiar_estado` | `mcp.tool_status_changed` | 409 invalid transition |
| GET `/audit-logs` | `auditoria:ver` | — | filters `from,to,actorId,eventKey,customerId` |
| GET `/audit-logs/export` | `auditoria:exportar` | `audit.logs_exported` | `format=csv|jsonl` |
| PUT/PATCH/DELETE `/audit-logs[/:id]` | — | — | always `405` |

The machine-readable contract is `apps/api/openapi.json`, generated from `packages/contracts` (`node scripts/generate-openapi.mjs`) and drift-checked by `pnpm openapi:check`.
