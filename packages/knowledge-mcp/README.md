# @agentlab/knowledge-mcp

MCP de Conocimiento (Manuales y PRDs) para el Agente de Soporte. Spec 017. Un contenedor por cliente.

## Herramientas (solo lectura)

| Herramienta | Uso |
| --- | --- |
| `knowledge_manual_search` | Búsqueda BM25 con citas `{sourceId, title, sectionHeading, sectionId, versionHash}`; `limit` 1..50 (10 por defecto). |
| `knowledge_section_get` | Texto saneado de una sección citada; `NOT_FOUND` si la cita no existe. |
| `knowledge_source_list` | Documentos indexados paginados con cursor opaco, más el resumen del corpus (`corpusVersionHash`). |

Todo resultado lleva `untrustedReferenceData: true`. Errores: `{code, message, retryable}` con
`INVALID_INPUT`, `NOT_FOUND`, `UPSTREAM_TIMEOUT` o `INTERNAL_ERROR`.

## HTTP

- `GET /healthz` → 200 sin token; no toca el índice.
- `POST /mcp` → JSON-RPC MCP (Streamable HTTP, sin sesión, respuestas JSON). Sin bearer válido → 401.
- `X-Actor-Id` opcional: identifica a quién atiende el agente en la línea de auditoría.

## Configuración

Ver `.env.example`. `MCP_BEARER_TOKEN` (32+ caracteres) viene de SSM/Secrets Manager en staging y prod.
`CORPUS_DIR` es una ruta absoluta montada en solo lectura. El servidor no sigue symlinks fuera de ella.

## Correr local

```bash
pnpm --filter @agentlab/knowledge-mcp build
docker build -f packages/knowledge-mcp/Dockerfile -t agentlab-knowledge-mcp .
```
