# REST Contract: 014 (all routes under `/api/v1`, JSON, RFC 9457 errors)

Errors use `application/problem+json`: `{ type, title, status, detail?, instance, correlationId, errors? }` for `400`, `401`, `403`, `404`, `405`, `409`, `422`, `500`. Mutations require the `x-csrf-token` header matching the `csrf_token` cookie. Lists return `{ items, page, pageSize, total }`.

| Method & path | Permission | Audit key | Notes |
| --- | --- | --- | --- |
| GET `/health` | `@Public` | — | liveness |
| POST `/auth/login` | `@Public` | `auth.login_succeeded` / `auth.login_failed` | sets cookies |
| POST `/auth/refresh` | `@Public` | `auth.refresh` | rotation |
| POST `/auth/logout` | `@Authenticated` | `auth.logout` | |
| GET `/auth/me` | `@Authenticated` | — | `{ sub, permissions, customerIds }` |
| GET `/clients` | `clients:ver` | — | sort `displayName,slug,createdAt`; filter `q`, `status`, `includeDeleted` |
| POST `/clients` | `clients:crear` | `clients.customer_created` | |
| PATCH `/clients/:id` | `clients:editar` | `clients.customer_updated` | |
| DELETE `/clients/:id` | `clients:eliminar` | `clients.customer_deleted` | soft delete |
| POST `/clients/:id/restore` | `clients:restaurar` | `clients.customer_restored` | |
| GET `/products` | `productos:ver` | — | filter `customerId` |
| POST `/products` | `productos:crear` | `clients.product_created` | |
| GET `/repositories` | `repositorios:ver` | — | filter `customerId`, `productId`, `repoRole` |
| POST `/repositories` | `repositorios:crear` | `clients.repository_registered` | 422 same branch / empty forbiddenPaths |
| PATCH `/repositories/:id` | `repositorios:editar` | `clients.repository_updated` | |
| DELETE `/repositories/:id` | `repositorios:eliminar` | `clients.repository_deleted` | soft delete |
| POST `/repositories/:id/restore` | `repositorios:restaurar` | `clients.repository_restored` | |
| POST `/repositories/:id/scans` | `repositorios:escanear` | `scanner.repository_scanned` | body `{ ref? }` |
| GET `/repositories/:id/scans` | `repositorios:ver` | — | snapshots, newest first |
| GET `/secrets` | `secretos:ver` | — | metadata only |
| POST `/secrets` | `secretos:crear` | `vault.secret_created` | body has `value` (write-only) |
| POST `/secrets/:id/rotate` | `secretos:rotar` | `vault.secret_rotated` | |
| POST `/secrets/:id/test` | `secretos:probar` | `vault.secret_tested` | `{ ok, latencyMs }` |
| DELETE `/secrets/:id` | `secretos:revocar` | `vault.secret_revoked` | 409 while bound |
| GET `/mcp-tools` | `herramientas_mcp:ver` | — | filter `customerId`, `lifecycleStatus`, `compliant`, `category` |
| POST `/mcp-tools` | `herramientas_mcp:crear` | `mcp.tool_registered` | manual registration (draft) |
| PATCH `/mcp-tools/:id/status` | `herramientas_mcp:cambiar_estado` | `mcp.tool_status_changed` | 409 invalid transition |
| GET `/audit-logs` | `auditoria:ver` | — | filters `from,to,actorId,eventKey,customerId` |
| GET `/audit-logs/export` | `auditoria:exportar` | `audit.logs_exported` | `format=csv|jsonl` |
| PUT/PATCH/DELETE `/audit-logs[/:id]` | — | — | always `405` |

The machine-readable contract is `apps/api/openapi.json`, generated from `packages/contracts` (`node scripts/generate-openapi.mjs`) and drift-checked by `pnpm openapi:check`.
