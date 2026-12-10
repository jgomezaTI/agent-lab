# Roadmap de AgentLab

> **Estado de ejecución (actualizado 2026-12-10)**:
> Las **12 especificaciones de ingeniería (`001`–`012`)** están implementadas, convergidas y verificadas en `main` (`262` pruebas backend + `5` Vitest en verde, `0` dependencias externas obligatorias en el núcleo, frontera AST aislada y Constitución `v1.1.0` cumplida al 100%):
> - **Fases 1–8 (Escenario 1 — `001`–`008`)**: Base contractual, Knowledge MCP, OIDC/JWKS, Vault, MCP Gateway, Ops Console, Pilot Product Bridge (`masclientadmin` validado en vivo contra Moodle 5 staging y LiteLLM), pruebas de carga y compliance.
> - **Fase 9 (Escenario 2 — `009`–`011`)**: Cambios de código gobernados sobre repositorios de producto, despliegue directo en desarrollo (`demo.<producto>.grupomasconsultores.cl/gitPull`), verificación funcional + agente visual **`FrontReviewer`** y promoción 4-eyes `feature → testing → master` + rollback `git revert`.
> - **Fase 10 (Escenario 3 — `012`)**: Aplicación Web unificada (FastAPI + React/TypeScript/Vite/Tailwind + `deploy/Dockerfile.web`) con gestión de configuración y Vault solo escritura sin CLI, revisión visual de diffs/PRs, Chat Playground + widget `masclientadmin`, y explorador/exportador inmutable de auditoría estructurada.
>
> - `[x]` = Capacidad de ingeniería o hito de staging implementado y verificado (`001`–`012`).
> - `[ ]` = Hito operativo pendiente de contenido real, benchmark final sobre preguntas reales o firmas de salida a producción (ver [staging-rollout-guide.md](./production-readiness/staging-rollout-guide.md)).

## Objetivo

Convertir AgentLab en una plataforma segura y escalable para centralizar el conocimiento de múltiples productos y permitir consultas, autogestión y operaciones controladas mediante MCP, REST y herramientas internas.

El roadmap prioriza un piloto sobre un producto representativo de la empresa. El piloto comenzará con soporte documental y evolucionará hacia acciones operacionales acotadas, sin habilitar automatizaciones de alto riesgo. Otros productos se abordarán posteriormente mediante adaptadores específicos, de acuerdo con su nivel de personalización y sus límites de seguridad.

## Principios de ejecución

- Empezar con un solo producto y un caso de uso medible.
- Separar conocimiento de acciones operacionales.
- Mantener el conocimiento versionado y con referencias.
- Centralizar identidad, políticas y auditoría.
- Usar MCP como contrato de integración, no como sustituto del gobierno de seguridad.
- Mantener REST y MCP detrás de una abstracción común.
- Usar Python para la orquestación y Rust para integraciones operacionales que requieran un servicio independiente.
- Introducir acciones operacionales de forma gradual: consulta, autogestión, operación asistida y automatización supervisada.
- Validar calidad y seguridad antes de ampliar el número de productos.

## Fase 0 — Descubrimiento, alcance y riesgo

### Objetivo

Definir el primer caso de uso, las fuentes documentales y el modelo de acceso.

### Trabajo

- [x] Confirmar un producto piloto real de la empresa y su responsable técnico (`masclientadmin` sobre Moodle 5 / Enaex Brasil confirmado junto al modelo de referencia `portal_edu`).
- [x] Seleccionar un flujo de soporte y una operación controlada para evaluar (`005` soporte documental + operación asistida con preview/confirmación; `008` bridge operacional con rollback).
- [x] Distinguir necesidades del usuario final, del cliente o administrador y del operador (`end_user`, `customer_admin`, `operator` en `005`–`008`).
- [x] Inventariar las entidades y estados principales del producto piloto (contratos `EntityStateResponse`, `MilestoneDatesResponse`, `PendingItemsResponse` en `008`).
- [x] Definir los criterios de finalización o estado para el flujo elegido (`SC-001`–`SC-006` en `008`, `BatchWriteReceipt`).
- [x] Confirmar los tipos de datos y operaciones requeridos por el caso de uso (`005`, `008`).
- [x] Definir Slack como canal inicial del bot (`005` adaptador Slack + `006` verificación HMAC-SHA256 y anti-replay `300s`).
- [x] Excluir la convalidación automática del MVP inicial (explícitamente fuera de alcance en `005` y `008`).
- [ ] Inventariar los manuales y fuentes reales vigentes del producto piloto de la empresa.
- [x] Inventariar las APIs/endpoints reales del entorno staging del producto piloto y completar `deploy/staging.env` (web services `local_masclientadmin_get_progress_state`, `get_enrollment_batches`, `set_supervisor_designation` + token configurado en Moodle 5 staging).
- [x] Confirmar formatos soportados: Markdown (principal), texto plano y LaTeX (`005`/`006`; OCR descartado del alcance).
- [ ] Asignar propietarios reales de cada manual del producto piloto.
- [x] Clasificar información pública, interna, confidencial y restringida (`public`, `internal`, `confidential`, `restricted` en `005`–`008` y `docs/production-readiness/compliance-matrix.md`).
- [x] Definir usuarios, equipos, tenants y roles (`tenant_id`, `product_id`, `role_ceilings` en `005`–`008`).
- [x] Elaborar un threat model formal (`docs/production-readiness/threat-model.md`, `008`).
- [x] Identificar países, sectores y requisitos contractuales aplicables (`docs/production-readiness/compliance-matrix.md`: CL Ley 21.719, EU GDPR, US FERPA/CCPA; pendiente firma legal externa).

### Resultado esperado

Una especificación del piloto con fuentes, usuarios autorizados, riesgos, criterios de éxito y límites explícitos.

## Fase 1 — Contrato documental y gobierno de conocimiento

### Objetivo

Crear un modelo común que no dependa del formato original de los manuales.

### Trabajo

- [x] Definir `Document`, `DocumentVersion`, `Section` y `Citation` (`005`, `contracts/knowledge-mcp-contract.json`).
- [x] Definir `product_id`, `product_version`, `tenant_id` y `locale` (`005`, aislamiento compuesto `008`).
- [x] Definir estados de publicación y retirada (`draft`, `published`, `retired`, `quarantined_suspicious`, `failed_unreadable` en `005`/`006`).
- [x] Definir clasificación y políticas de retención (`006` `RetentionPolicyConfig` y `ErasureService`; `008` `compliance-matrix.md`).
- [x] Definir reglas de ownership y revisión (`005`, `007` Ops Console remediación con concurrencia optimista `409`).
- [x] Definir cómo se propagan las actualizaciones y eliminaciones (`005`/`006` `retire_version`, `reindex_version` y borrado físico `ErasureReceipt`).

### Criterio de salida

Un documento Markdown, texto o LaTeX (y PDF de texto extraíble) puede representarse con el mismo contrato, conservar su origen y producir referencias reproducibles. *(Cumplido en `005`/`006`.)*

## Fase 2 — Ingestion e indexación

### Objetivo

Transformar las fuentes en conocimiento consultable y versionado.

### Trabajo

- [x] Implementar adaptador para Markdown (`005` `MarkdownDocumentParser`).
- [x] Implementar adaptador para PDF de texto extraíble + texto/LaTeX (`005`/`006` `ParserRegistry`, `StdlibPdfExtractor` fail-closed).
- [ ] *(Descartado del alcance actual)* Añadir OCR para PDF escaneado — los manuales se gestionan en texto estructurado (`.md`, `.txt`, `.tex`).
- [x] Guardar el original en object storage (`006` `ObjectStoragePort`, `S3CompatibleObjectStore`, `InMemoryObjectStore`).
- [x] Registrar metadatos en PostgreSQL / SQLite (`005` `SqliteKnowledgeStore` + `006` `PgVectorKnowledgeStore`).
- [x] Dividir el contenido por títulos y secciones (`005` chunking determinista por encabezados).
- [x] Crear índice de texto completo (`005` `HybridKnowledgeRetriever`).
- [x] Añadir búsqueda semántica con `pgvector` u otra tecnología aprobada (`006` `PgVectorKnowledgeStore` + `EmbeddingProviderPort`).
- [x] Implementar reindexación incremental y cola asíncrona (`006` `AsyncIngestionQueue` + `reindex_version`).
- [x] Probar eliminación y actualización de documentos (`005`/`006`/`008` incl. `retire_version` en vivo bajo carga de 50 usuarios).

### Criterio de salida

El sistema puede ingerir, versionar, buscar y retirar documentación sin perder el vínculo con el documento original. *(Cumplido en `005`/`006`.)*

## Fase 3 — Knowledge Service y Knowledge MCP

### Objetivo

Exponer el conocimiento mediante una interfaz segura y estable.

### Trabajo

- [x] Implementar `search_product_knowledge` (`005`).
- [x] Implementar `get_document_section` (`005`).
- [x] Implementar `list_supported_products` (`005`).
- [x] Implementar `get_product_versions` (`005`).
- [x] Exigir filtros explícitos de producto y versión (`005`, `006`, `008`).
- [x] Aplicar permisos antes de devolver resultados (filtrado SQL pre-recuperación + `role_ceilings` por `(tenant_id, product_id)` en `005`/`008`).
- [x] Devolver citas, páginas, secciones y versiones (`005` + `CitationVerifier` con `0` citas fabricadas).
- [x] Deshabilitar herramientas de escritura en el primer MVP (`005` Knowledge MCP estrictamente read-only).
- [x] Documentar el contrato MCP (`contracts/knowledge-mcp-contract.json`, `005`).
- [x] Añadir pruebas de compatibilidad MCP (`005`, `006`, `007`, `008`).

### Criterio de salida

Un cliente MCP autorizado puede consultar únicamente la información que le corresponde y recibe resultados trazables. *(Cumplido en `005`.)*

## Fase 4 — MCP Gateway y Tool Registry de AgentLab

### Objetivo

Hacer que los agentes consuman capacidades sin conocer la implementación concreta.

### Trabajo

- [x] Añadir cliente MCP al Tool Registry (`007` `McpHttpTransportAdapter` y `McpGatewayService`).
- [x] Añadir descubrimiento controlado de servidores (`007` `discover_capabilities`).
- [x] Mantener una allowlist de servidores y herramientas (`007` bloqueo `403` pre-conexión de shadow servers).
- [x] Añadir adaptadores REST, MCP y Python bajo la misma interfaz (`007` `UpstreamTransportAdapterPort`).
- [x] Validar esquemas de entrada y salida de forma estricta (`additionalProperties: false` en contratos JSON Schema 2020-12 y OpenAPI 3.1 en `004`–`008`, sin dependencias externas obligatorias).
- [x] Definir el contrato entre AgentLab y los bridges operacionales (`008` `contracts/pilot-bridge-contract.openapi.json`).
- [x] Aplicar timeouts y circuit breakers (`004`, `007` `ConnectorCircuitBreaker` independiente por servidor).
- [x] Añadir cuotas y límites por agente, usuario y tenant (`007` `GatewayQuotaManager` con rechazo `429`).
- [x] Registrar cada invocación con `trace_id` (`004`–`008` + `ForensicTraceCorrelator` cross-plane en `007`).

### Criterio de salida

El mismo agente puede consumir una capacidad mediante MCP, REST o Python sin modificar su lógica de negocio. *(Cumplido en `007`/`008`.)*

Los adaptadores operacionales podrán implementarse como servicios independientes cuando existan razones de aislamiento, propiedad o escalabilidad. Cada adaptador será consumido por AgentLab mediante REST o MCP bajo un contrato común.

## Fase 5 — Identidad, políticas y seguridad

### Objetivo

Convertir el acceso a conocimiento y herramientas en una decisión explícita y auditable.

### Trabajo

- [x] Integrar un proveedor OIDC/OAuth (`006` `OidcJwksTokenVerifier` con verificación `RS256` y rotación JWKS).
- [x] Propagar la identidad del usuario hasta la recuperación (`005`–`008`).
- [x] Definir scopes y políticas por producto y versión (`005`–`008`).
- [x] Resolver permisos mediante las identidades, roles y políticas del producto en su contexto (`005`, `008` `set_product_role_ceilings`).
- [x] Implementar denegación por defecto (`001`–`008`).
- [x] Validar audiencias de tokens MCP (`004`, `006`, `007`, `008`).
- [x] Evitar token passthrough no controlado (`007` `DownstreamTokenIssuerPort` con intercambio de tokens por audiencia).
- [x] Añadir almacenamiento seguro de secretos (`006` `VaultSecretProvider` KV v2 + caché con invalidación inmediata).
- [x] Redactar secretos y datos personales en logs y pre-LLM (`004`–`007` `redact_value`; `008` `PreLlmComplianceGuard`).
- [x] Añadir límites de egress y dominios permitidos (`004` `EgressPolicyGuard`; `007` protección SSRF RFC1918/metadata/DNS-rebinding).
- [x] Definir política de retención de auditoría (`006` `RetentionService` + `008` `compliance-matrix.md`).
- [x] Revisar seguridad de dependencias y servidores MCP (`0` dependencias externas obligatorias, frontera AST en `test_runtime_boundary.py` y `ProductionReadinessGate`).

### Criterio de salida

Una consulta no autorizada es rechazada antes de recuperar datos y existe evidencia suficiente para reconstruir una ejecución. *(Cumplido en `006`/`007`/`008`.)*

## Fase 6 — Piloto AgentLab + producto seleccionado

### Objetivo

Validar el valor de negocio con un flujo limitado y verificable sobre el producto seleccionado.

### Trabajo

- [x] Crear el agente de soporte en Python dentro de AgentLab (`005` `AutonomousSupportAgent`).
- [x] Implementar el adaptador del producto piloto (`008` `PilotProductBridgeService`, `HttpPilotStagingBackend` y `PilotBridgeHTTPApp`).
- [x] Permitir consultas sobre un único producto y sus manuales asociados (`005`).
- [x] Consultar el estado de una entidad autorizada (`008` `get_entity_state`).
- [x] Consultar fechas, estados y relaciones relevantes del producto (`008` `get_milestone_dates`).
- [x] Consultar los datos de negocio permitidos por el caso de uso (`008` DTOs estrictos con rechazo de *schema drift*).
- [x] Identificar registros o tareas pendientes según las reglas documentadas (`008` `list_pending_items`).
- [x] Probar la interacción del bot mediante Slack (simulación HMAC + anti-replay en `005`/`006`; pendiente prueba en workspace Slack real de staging).
- [x] Permitir que un usuario consulte y edite únicamente la información autorizada por su contexto (`005`, `008`).
- [x] Permitir la consulta de datos de terceros solo cuando el rol y las políticas del producto lo autoricen (`005`, `008`).
- [x] Recuperar información usando Knowledge MCP (`005`, `007`).
- [x] Exigir respuesta con citas (`005` `CitationVerifier`).
- [x] Responder explícitamente cuando no exista evidencia suficiente (`005` `insufficient_evidence`).
- [x] Añadir una capacidad de autogestión de bajo riesgo para usuarios o clientes (`005`/`008`).
- [x] Añadir una operación controlada para el cliente o el operador, como validar y actualizar registros (`005`/`008`).
- [x] Permitir solicitudes masivas mediante un archivo solo después de validar su estructura y contenido (`005` `AssistedOperationService`).
- [x] Mostrar una previsualización y solicitar confirmación antes de modificar datos del producto (`005` + `008` `preview_digest` SHA-256 + `rollback_all`/`itemized_reconcile`).
- [x] Mantener fuera del MVP la aplicación automática de reglas de convalidación (`005`, `008`).
- [x] Registrar permisos, validaciones, cambios, errores y excepciones (`004`–`008`).
- [x] Registrar las fuentes usadas (`005`, `007` línea de tiempo forense).
- [x] Añadir interfaz API y una UI mínima de operación (`003`–`008` APIs HTTP + `007` `/ops` Ops Console con CSP estricto).
- [x] Prohibir operaciones arbitrarias o acciones irreversibles (`004`, `005`, `008`).
- [x] Conectar el stack desplegado contra el entorno staging real del producto piloto y ejecutar el smoke test en vivo (validado contra `update.desarrollolmsenaexbrasil.grupomasconsultores.cl` y LiteLLM; listo para re-validación continua desde la Web App `012`).

### Criterio de salida

El agente resuelve un conjunto de preguntas reales con respuestas fundamentadas y ejecuta una operación acotada sobre el producto con permisos, confirmación y auditoría. *(Verificado en offline/staging simulado en `008`; listo para ejecución en staging real mediante `deploy/staging_preflight.py`.)*

## Fase 7 — Evaluación y seguridad adversarial

### Objetivo

Medir si el sistema es útil, seguro y reproducible antes de escalarlo.

### Trabajo

- [x] Crear dataset de preguntas representativas y adversariales (`evals/datasets/pilot_live_benchmark.json`, `008`; extensible con preguntas reales anonimizadas del piloto).
- [x] Medir precisión de recuperación (`005`, `008` `100%` recall).
- [x] Medir corrección de citas (`005`, `008` `100%` citas verificadas, `0` fabricadas).
- [x] Medir respuestas sin evidencia (`005`, `008` `100%` abstención).
- [x] Probar documentos y consultas con prompt injection (`005`, `007`, `008` `100%` bloqueo).
- [x] Probar acceso cruzado entre productos y tenants (`004`–`008` `0%` fugas).
- [x] Probar documentos retirados y versiones antiguas (`005`, `006`, `008` `retire_version` en vivo `< 60s`).
- [x] Medir latencia, coste y número de llamadas (`008` `008-multi-model-benchmark.md`).
- [x] Ejecutar pruebas de carga sobre Knowledge MCP, Gateway y Support Agent (`008` `MultiTenantLoadRunner`, 50 usuarios concurrentes, `p95 <= 8s`).
- [x] Probar validación de archivos y operaciones masivas controladas (`005`, `008` compensación `rollback_all` / `itemized_reconcile`).
- [x] Medir tasa de operaciones exitosas, rechazadas y derivadas a un operador (`008`).
- [x] Medir reducción del trabajo operativo en el flujo piloto (`008` `estimated_minutes_saved`).
- [x] Registrar resultados por modelo y configuración (`008` `economic_v1` vs. `advanced_v1` + soporte live `openai`/`gemini`/`anthropic`).
- [ ] Ejecutar una corrida live con API keys reales de proveedores LLM sobre preguntas reales anonimizadas del producto piloto y registrar la decisión final de modelo (`deploy/staging_preflight.py --run-benchmark --live-llm`).

### Criterio de salida

Existe un informe reproducible de calidad, seguridad, coste y rendimiento, con riesgos conocidos y decisiones de aceptación. *(Cumplido en CI determinista en `evals/reports/008-*.md`; listo para corrida live en staging.)*

## Fase 8 — Escalado y extensión a productos personalizados

### Objetivo

Ampliar la plataforma sin perder aislamiento ni control.

### Trabajo

- [x] Incorporar más productos mediante conectores y configuración declarativa (`008` `DeclarativeProductOnboarder` + `configs/products/campus_finance.manifest.json`, `0` cambios al agente).
- [x] Definir cuándo un producto requiere un MCP independiente (`008` `docs/production-readiness/mcp-separation-decision-matrix.md`).
- [x] Separar Knowledge MCP de Product Operations MCP / Pilot Bridge (`005`, `007`, `008`).
- [x] Añadir herramientas operacionales de solo lectura (`004`, `008`).
- [x] Incorporar acciones con aprobación humana (`003`, `005`, `007`, `008`).
- [x] Extender el enfoque a otros productos mediante adaptadores específicos (`008` `campus_finance` junto a `portal_edu` con `0%` colisión).
- [x] Documentar diferencias de permisos, datos y workflows entre el producto piloto y cada nueva integración (`008` `ProductOnboardingManifest` + `mcp-separation-decision-matrix.md`).
- [x] Añadir workflows multiagente (`002`, `003` Control Plane multi-agente de provisión).
- [x] Añadir despliegue horizontal e ingestion asíncrona (`006` `AsyncIngestionQueue`, `007` multi-plane `deploy/` + `NetworkPolicy`).
- [x] Integrar alertas y SIEM (`007` `AsyncBoundedSiemDispatcher` + `HttpWebhookSiemExporter`).
- [x] Crear reportes de cumplimiento, auditoría y compuerta de salida productiva (`008` `docs/production-readiness/` + `ProductionReadinessGate`).
- [ ] Obtener firmas formales (Seguridad, Operaciones, Dueño de Producto y Legal/Privacidad) sobre `configs/readiness/pilot-staging.readiness.json` antes de promover a producción.

### Criterio de salida

Los nuevos productos pueden integrarse mediante configuración y conectores sin duplicar agentes, políticas ni mecanismos de auditoría. *(Cumplido en `008` `SC-006`.)*

## Fase 9 — Cambios de código gobernados sobre repositorios de producto (`009`–`011`)

### Objetivo

Habilitar el **Escenario 2**: permitir que solicitudes de negocio/clientes (ej. agregar una columna a un reporte en `masclientadmin` o un nuevo filtro en `mas-ticketera`) se conviertan en parches reales (`git diff`), probados y revisados con trazabilidad forense, respetando el flujo real del equipo (`feature branch` → `testing` aislado → promoción aprobada a `master`).

### Trabajo

- [x] **009 — Registro de Repositorios Git, Vault de Credenciales e Intake de Cambios** ([spec.md](../specs/009-git-repo-registry-and-change-intake/spec.md)): registrar repositorios por producto con ramas protegidas (`master`, `testing`), `allowed_paths`/`forbidden_paths`, URL del servidor de desarrollo (`demo.<producto>.grupomasconsultores.cl` + `/gitPull`), configuración de rutas para revisión visual, abstracción `SecretVaultPort` para API keys/tokens (nunca en claro en DB ni logs), workspaces efímeros sobre ramas de feature de nombre libre válido, escaneo AST automático (`repository-mapper`) y creación de `ProductChangeRequest` desde chat, `mas-ticketera` o API. *(Implementado y verificado: `25/25` tareas, `100%` SC-004 en `evals/reports/009-git-repo-registry-and-change-intake.md`.)*
- [x] **010 — Motor de Cambios de Código Gobernado y Verificación Rápida Pre-Desarrollo** ([spec.md](../specs/010-governed-code-change-engine-and-sandbox-ci/spec.md)): planificación y aplicación acotada de `unified_diff` + tests unitarios dentro de `allowed_paths`, guardias deterministas `DiffScopeGuard` (cero secretos, cero sinks inseguros, cero DDL destructivo ni borrado de tests), revisores LLM de seguridad/optimización, bucle acotado de autorreparación y `VerificationRunnerPort` (Nivel 1 rápido obligatorio + Nivel 2 CI/Docker opcional). *(Implementado y verificado: `18/18` tareas, `SC-001`–`SC-004` PASS en `evals/reports/010-governed-code-change-engine.md`.)*
- [x] **011 — Gobierno de PRs, Despliegue Directo en Desarrollo (`/gitPull`), Agente `FrontReviewer` y Promoción a `master`** ([spec.md](../specs/011-github-pr-governance-and-testing-promotion/spec.md)): push exclusivo a ramas de feature (nunca push directo ni `force-push` a `master`/`testing`), despliegue directo en el servidor de desarrollo existente (`demo.<producto>.grupomasconsultores.cl/gitPull` en modo automático o asistido), verificación HTTP/API en vivo + agente visual **`FrontReviewer`** (capturas de pantalla, errores de consola JS, red 4xx/5xx y evaluación visual automática cuando el cambio toca frontend/UI), PR `feature → testing`, compuerta 4-eyes `testing → master` con protección anti-TOCTOU (`expected_head_sha`), rollback seguro vía PR `git revert` y notificaciones redactadas al canal solicitante. *(Implementado y verificado: `20/20` tareas, `SC-001`–`SC-005` PASS en `evals/reports/011-pr-governance-and-front-reviewer.md`.)*

### Criterio de salida

Una solicitud acotada de cambio de código atraviesa de extremo a extremo el ciclo `intake → parche + tests → Nivel 1/2 → PR testing → Nivel 3 testing → aprobación 4-eyes → master` (y rollback `git revert`) con `0` fugas de secretos, `0` escrituras directas en ramas protegidas y 100% de trazabilidad por `trace_id`.

## Fase 10 — Aplicación Web y Consola de Configuración Integral (`012`)

### Objetivo

Habilitar el **Escenario 3**: pasar AgentLab de operación CLI/archivos locales a una **Aplicación Web completa** (FastAPI + React/TypeScript/Vite/Tailwind) donde equipos técnicos, administradores y auditores configuren todo vía navegador y Vault de API keys, revisen visualmente diffs/PRs y consulten logs de auditoría estructurados.

### Trabajo

- [x] **012 — Backend Web Unificado (FastAPI) con OIDC/SSO y RBAC** ([spec.md](../specs/012-web-application-and-config-console/spec.md)): capa REST `/api/v1/*` sobre los servicios hexagonales (`005`–`011`), sesiones seguras con CSRF/CSP estricto, concurrencia optimista (`409`) y aislamiento `(tenant_id, product_id)`.
- [x] **012 — Consola Web SPA sin CLI**: gestión visual de productos, repositorios Git y `allowed_paths`, gestor de secretos en Vault **solo escritura** (nunca muestra valores en claro tras guardar + *Test Connection*), administración de manuales/cuarentena y control de servidores MCP/cuotas/kill-switch.
- [x] **012 — Bandeja Visual de Cambios, Diffs, `FrontReviewer` y Aprobaciones 4-Eyes**: visor XSS-safe de `git diff`, botón/enlace a `/gitPull` en desarrollo, galería de capturas y hallazgos visuales de `FrontReviewer`, logs redactados, costos LLM y botones gobernados de aprobación (`testing`, `master` con `expected_head_sha`) y rollback.
- [x] **012 — Explorador y Exportador Obligatorio de Auditoría Estructurada (Constitución `v1.1.0`)**: búsqueda inmutable *append-only* por `trace_id`, actor, tenant, producto y acción, línea de tiempo correlacionada y exportación redactada en JSONL/CSV.
- [x] **012 — Chat Playground en Vivo y Compatibilidad con Widget `masclientadmin`**: pruebas en vivo de soporte/bridge/solicitudes de cambio desde la SPA y endpoint `POST /api/v1/chat` compatible con `/local/masclientadmin/chat/host/proxy/chat.php`. *(Implementado y convergido: `27/27` tareas, `262 passed` backend + `5 passed` Vitest + `SC-001`–`SC-006` PASS en `evals/reports/012-web-application-and-console.md`.)*

### Criterio de salida

El 100% de la configuración (productos, repos, Vault, manuales, MCP), la revisión/aprobación de cambios de código y la auditoría forense operan desde la Aplicación Web desplegada en Docker Compose sin editar archivos `.env` ni ejecutar comandos CLI.

## Vertical slice recomendado

El primer entregable debería ser pequeño pero completo:

```text
1 producto piloto
1 conjunto de manuales del producto
1 Knowledge MCP
1 agente de soporte en Python
1 adaptador operacional del producto
1 API HTTP gobernada
1 modelo de permisos
1 sistema de citas
Consultas de estados, fechas, datos autorizados y pendientes
1 operación controlada con confirmación y compensación
1 conjunto de evaluaciones
```

No se deberían añadir todavía acciones arbitrarias, operaciones irreversibles ni integraciones altamente personalizadas.

## Métricas de éxito

- Precisión de recuperación.
- Porcentaje de respuestas con citas correctas.
- Tasa de respuestas sin evidencia.
- Tasa de filtrado correcto por permisos.
- Tasa de fuga entre productos o tenants.
- Latencia de recuperación y de respuesta total.
- Coste estimado por interacción.
- Número de llamadas a herramientas por tarea.
- Porcentaje de ejecuciones auditables.
- Tiempo necesario para incorporar un nuevo producto.
- Porcentaje de operaciones ejecutadas correctamente.
- Porcentaje de solicitudes derivadas a un operador.
- Tiempo operativo ahorrado en el flujo piloto.

## Riesgos principales

| Riesgo | Mitigación |
|---|---|
| Documentación desactualizada | Versionado, ownership y fecha de vigencia |
| Fuga entre productos | Filtrado por identidad y políticas server-side (`(tenant_id, product_id)`) |
| Prompt injection en manuales | Tratar documentos como datos no confiables, cuarentena en ingesta y pruebas adversariales |
| Exceso de servidores MCP | Gateway, catálogo, allowlist y matriz de criterios de separación |
| Herramientas demasiado poderosas | Contratos estrechos (`additionalProperties: false`), allowlist y solo lectura inicial |
| Costes impredecibles | Límites de tokens, pasos, tiempo, cuotas `429` y techo de presupuesto |
| Falta de evidencia | Auditoría, trazas forenses `trace_id` y citas obligatorias verificadas |
| Operaciones incorrectas sobre un producto | Adaptador con contratos estrechos, validación, previsualización, confirmación y compensación `rollback_all` |
| Integraciones demasiado personalizadas | Adaptadores específicos declarativos y MCP dedicado detrás del Gateway |
| Incumplimiento normativo | Matriz legal por país/sector/clase de dato + guardia pre-LLM (`PreLlmComplianceGuard`) |

## Definición de listo para producción

La plataforma no debería considerarse lista para producción hasta contar, como mínimo, con:

- [x] Modelo de identidad y autorización probado (`006` OIDC/JWKS + `005`/`008` RBAC y `role_ceilings`).
- [x] Aislamiento verificado entre productos y tenants (`005`–`008`, `0%` fugas bajo 50 usuarios concurrentes).
- [x] Gestión de documentos retirados y versiones antiguas (`005`/`006`/`008`).
- [x] Auditoría completa y redacción de datos sensibles (`004`–`008`).
- [x] Evaluaciones de calidad y seguridad automatizadas (`evals/reports/004`–`008`).
- [x] Límites de ejecución y control de costes (`007` cuotas/CB + `008` `max_eval_budget_usd`).
- [x] Gestión de secretos y dependencias (`006` Vault KV v2 + `0` deps obligatorias).
- [x] Procedimiento de incidentes y recuperación probado (`008` runbook + simulacro `< 5m`).
- [ ] Revisión y firma formal de seguridad, privacidad y cumplimiento sobre el entorno real del piloto (`configs/readiness/pilot-staging.readiness.json`).
- [x] Documentación operativa y de soporte (`docs/production-readiness/`).
