# Permissions (015)

Manifest `apps/api/src/modules/mcp-factory/mcp-factory.permissions.ts`, category `mcp_factory`, CASL subject `ChangeProposal` (tenant field `customerId`):

| Code | Description (es-CL, stored in the permission catalog) |
| --- | --- |
| `mcp_factory:ver` | "Ver propuestas de cambio y sus reportes de control." |
| `mcp_factory:crear` | "Solicitar la generación de una herramienta MCP o un cambio de producto." |
| `mcp_factory:aprobar` | "Aprobar o rechazar propuestas generadas (cuatro ojos)." |
| `mcp_factory:publicar` | "Abrir el Pull Request hacia testing de una propuesta aprobada." |

`pnpm permissions:sync` upserts them; `pnpm casl` checks every `@Can()` against the manifests.
