# knowledge-mcp — MCP de Conocimiento (Manuales y PRDs)

Tercer desplegable de AgentLab (spec `specs/017-dropin-knowledge-mcp-server/spec.md`).
Un contenedor por cliente sirve manuales y PRDs Markdown por Streamable HTTP.
Sigue el contrato MAS de las slides 9 y 10: Node 26 + TypeScript, `@modelcontextprotocol/sdk`, zod y pino.
No usa NestJS ni importa `apps/` ni `packages/contracts`; lo corta la regla `knowledge-mcp-standalone` de `.dependency-cruiser.cjs`.

Estructura:

- `src/server.ts`: HTTP, `/healthz` sin token y `POST /mcp` con bearer.
- `src/audit.ts` y `src/pii.ts`: una línea pino por llamada, con PII enmascarada.
- `src/corpus/`: carga acotada del corpus, cuarentena anti-inyección, chunker y BM25.
- `src/tools/core/`: las tres herramientas de solo lectura.
- `src/tools/custom/index.ts`: punto de extensión para herramientas generadas por la fábrica de la spec 015.

Reglas:

- `process.env` se lee solo en `src/config.ts` (las seis variables de `packages/knowledge-mcp/.env.example`).
- Toda herramienta usa `defineKnowledgeTool` de `src/tool-contract.ts`: input estricto, máximo 50 registros y errores normalizados.
- Nombres `plataforma_recurso_accion`; el registro rechaza duplicados.
- El texto del corpus es dato no confiable: se sanea en `src/corpus/quarantine.ts` antes de indexar y nunca se ejecuta.
- La consulta del usuario nunca va al log.
- Los tests son deterministas: fixtures en `packages/knowledge-mcp/test/fixtures/`, sin red externa.

Comandos:

- `pnpm --filter @agentlab/knowledge-mcp test` (unit) y `test:e2e` (servidor real en 127.0.0.1).
- Imagen: `docker build -f packages/knowledge-mcp/Dockerfile .` desde la raíz.
- Despliegue: `deploy/docker-compose.knowledge-mcp.yml`, red interna sin puertos publicados.
