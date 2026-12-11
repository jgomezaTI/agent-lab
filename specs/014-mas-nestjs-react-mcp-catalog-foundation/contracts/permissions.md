# Permission Manifests: 014

Manifests live in `apps/api/src/modules/<domain>/<domain>.permissions.ts`; `pnpm casl` verifies every `@Can()` matches a manifest action and every non-reserved action is used; `pnpm permissions:sync` upserts all codes into `permissions`.

| Domain | Category | Actions |
| --- | --- | --- |
| clients | `clients` | `ver`, `crear`, `editar`, `eliminar`, `restaurar`, `eliminar_permanente` (reserved) |
| clients | `productos` | `ver`, `crear`, `eliminar_permanente` (reserved) |
| clients | `repositorios` | `ver`, `crear`, `editar`, `eliminar`, `restaurar`, `eliminar_permanente` (reserved) |
| repo-scanner | `repositorios` | `escanear` |
| vault | `secretos` | `ver`, `crear`, `rotar`, `probar`, `revocar` |
| mcp-catalog | `herramientas_mcp` | `ver`, `crear`, `cambiar_estado` |
| audit | `auditoria` | `ver`, `exportar` |
| authz | `plataforma` | `global` (reserved: cross-tenant administrator) |

Seeded roles (local dev only, `prisma/seed.ts`): `admin@agentlab.local` with all permissions + `plataforma:global`; tenant users get explicit `user_customer_scopes`.
