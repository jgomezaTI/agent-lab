# Permissions: 016

Manifest `apps/api/src/modules/jira-intake/jira-intake.permissions.ts`, category `integraciones` (CASL subject `JiraRoutingRule`, tenant field `customerId`):

| Code | Description (es-CL) | Endpoints |
| --- | --- | --- |
| `integraciones:ver` | "Ver conexiones, reglas e historial de Jira y el estado del almacén de secretos." | GET connections, routing-rules, deliveries, vault-status |
| `integraciones:configurar` | "Configurar conexiones y reglas de enrutamiento de Jira." | POST/DELETE connections and routing-rules |

`pnpm permissions:sync` adds both codes; the seeded admin receives them.
