# Feature Specification: Production Storage, Identity, Secrets & Retention Adapters

**Feature Branch**: `006-production-adapters-and-oidc`

**Created**: 2026-12-08

**Status**: Draft

**Input**: User description: "Definir los adaptadores de infraestructura productiva para AgentLab: almacenamiento relacional y búsqueda vectorial productiva con custodia inmutable de documentos originales, ingesta asíncrona con soporte OCR para PDFs escaneados, federación de identidad OIDC/OAuth con rotación de claves y verificación criptográfica de webhooks de mensajería, gestión externa de secretos con rotación sin caída, y políticas automatizadas de retención y borrado de auditoría y memoria."

## Clarifications

### Session 2026-12-08

- Q: ¿Cómo deben estructurarse los adaptadores productivos de almacenamiento de objetos y búsqueda relacional/vectorial respecto a las dependencias obligatorias del repositorio y las pruebas en CI? → A: Puertos estables (`ObjectStoragePort`, `RetrieverPort`, `EmbeddingProviderPort`) con adaptadores productivos activables por configuración (cliente S3 HTTP SigV4 + adaptador PostgreSQL/`pgvector` con driver opcional `psycopg`) y adaptadores locales de referencia sin dependencias externas para CI offline.
- Q: ¿Qué algoritmos de firma y mecanismo de verificación de claves públicas (JWKS) debe soportar de forma nativa la federación OIDC/OAuth en `006`? → A: Verificador OIDC/JWKS nativo con soporte `RS256` en stdlib (PKCS#1 v1.5 + SHA-256 sobre JWKS `n`/`e`) más soporte opcional de `ES256` cuando `cryptography` está instalada, refresco automático con caché y límite de tasa por `kid`, y `HS256` solo habilitado en modo desarrollo local.
- Q: ¿Cómo deben ejecutarse los trabajos asíncronos de ingesta y qué tratamiento aplica a OCR y formatos de manuales en `006`? → A: Los manuales son fuentes de texto estructurado con Markdown (`.md`) como formato primario (extensible a `.txt` / LaTeX vía puerto de parser, sin OCR en `006`); cola de ingesta y reindexación asíncrona persistente en BD (`max_attempts=3`, `processing_lease_seconds=300`, idempotente por SHA-256) con cuarentena contra *prompt injection* y cola de fallidos auditable.
- Q: ¿Qué protocolo(s) de gestor externo de secretos y ventana de caché por defecto debe implementar `006` para soportar rotación sin reiniciar servicios? → A: Puerto `SecretProviderPort` extendido con validación de pertenencia por tenant, adaptador HTTP HashiCorp Vault KV v2 (stdlib HTTPS/TLS), adaptador de entorno/archivo para dev local, caché acotada en memoria con `secret_cache_ttl_seconds=30` e invalidación explícita inmediata al rotar.
- Q: Al ejecutar una baja de cliente (*tenant offboarding*) o borrado de datos de un usuario final, ¿cómo deben tratarse los archivos originales, los índices activos y la evidencia histórica de auditoría? → A: Borrado físico inmediato de documentos, secciones/índices, archivos originales custodiados y memoria de hilo (restringido a rol `operator` con confirmación explícita), conservando únicamente un comprobante redactado de eliminación (*erasure receipt*) sin contenido ni PII durante la ventana de auditoría (`audit_retention_days=90` por defecto).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Custodia inmutable de documentos originales y búsqueda híbrida productiva (Priority: P1)

Como responsable de documentación y plataforma, quiero que los manuales ingeridos se conserven de forma inmutable en almacenamiento de objetos separado de los metadatos e índices de búsqueda, y que la búsqueda híbrida (léxica + semántica) pueda operar sobre un motor transaccional y vectorial productivo detrás de los contratos ya existentes, sin perder compatibilidad con el modo local de desarrollo.

**Why this priority**: En producción los manuales deben sobrevivir reinicios, escalar en volumen sin degradar relevancia y mantener prueba criptográfica e íntegra del archivo original para auditoría y reindexación.

**Independent Test**: Ingerir un conjunto de manuales de prueba mediante el adaptador productivo; verificar que el archivo original queda custodiado con huella verificable, que los metadatos e índices responden búsquedas híbridas respetando filtros de tenant/producto/versión/clasificación, y que una reindexación completa reconstruye las secciones desde el archivo custodiado sin pérdida de trazabilidad.

**Acceptance Scenarios**:

1. **Given** un manual válido subido por un administrador u operador, **When** se completa la ingesta productiva, **Then** el archivo original se almacena de forma inmutable vinculado por huella criptográfica al registro documental y las secciones quedan consultables mediante búsqueda híbrida respetando todos los techos de clasificación.
2. **Given** un cambio en el modelo de representación semántica o una solicitud de reindexación, **When** el operador dispara la reindexación de una versión vigente, **Then** el sistema recupera el archivo original custodiado, regenera las secciones y reemplaza el índice de forma atómica sin dejar ventanas vacías ni exponer fragmentos obsoletos.

---

### User Story 2 - Ingesta y reindexación asíncrona de manuales de texto estructurado (Markdown primero) (Priority: P1)

Como propietario de documentación de producto, quiero poder subir y reindexar lotes de manuales en texto estructurado —priorizando Markdown (`.md`), con soporte extensible para otras fuentes de texto plano o marcado como `.txt` o LaTeX— de forma asíncrona, recibiendo un identificador de trabajo con estado observable (`queued`, `processing`, `published`, `failed_unreadable`, `quarantined_suspicious`), sin bloquear solicitudes interactivas ni indexar contenido vacío o corrupto.

**Why this priority**: Los conjuntos de manuales extensos y las reindexaciones por cambio de versión o modelo de embeddings requieren ejecución asíncrona idempotente con trazabilidad de fallos y protección contra documentos envenenados.

**Independent Test**: Enviar un manual Markdown extenso y un archivo de texto vacío o con codificación corrupta; verificar que ambos generan trabajos asíncronos rastreables en la cola persistente, que el manual Markdown se divide por secciones conservando anclas reproducibles, que pasa por el filtro de cuarentena contra *prompt injection* y que los fallos definitivos terminan en la cola de fallidos (*dead-letter*) sin contaminar el índice activo.

**Acceptance Scenarios**:

1. **Given** un manual Markdown (`.md`) válido o un lote de manuales de texto estructurado, **When** el propietario inicia la ingesta o reindexación asíncrona, **Then** el trabajo transita por `queued` → `processing` → `published`, extrae las secciones preservando jerarquía de títulos/anclas y pasa por la detección de contenido sospechoso antes de publicarse.
2. **Given** un archivo de texto vacío, con codificación UTF-8 corrupta o que excede el tamaño máximo permitido, **When** falla el procesamiento asíncrono tras los reintentos configurados, **Then** el trabajo pasa a estado `failed_unreadable` en la cola de fallidos con motivo claro para el propietario, no publica ningún fragmento parcial y preserva el índice previo intacto.

---

### User Story 3 - Federación de identidad OIDC/OAuth con rotación automática de claves (Priority: P1)

Como responsable de seguridad, quiero que todos los puntos de entrada (Control Plane, Operational MCP, Knowledge MCP y Support Agent) validen credenciales emitidas por un proveedor de identidad corporativo OIDC/OAuth mediante conjuntos públicos de claves rotables, verificando emisor, audiencia específica de cada servicio, expiración y revocación sin requerir reinicios ni compartir secretos simétricos estáticos entre servicios.

**Why this priority**: Los secretos simétricos estáticos no escalan de forma segura en producción ni permiten rotación sin interrupción ni trazabilidad federada con el directorio corporativo.

**Independent Test**: Configurar un emisor OIDC de prueba con dos claves de firma (activa y rotada); autenticar solicitudes contra cada servicio con tokens válidos, tokens con audiencia de otro servicio, tokens firmados por clave desconocida y tokens tras rotar la clave activa; comprobar que la rotación funciona sin caídas y que toda credencial inválida o con audiencia incorrecta es rechazada y auditada.

**Acceptance Scenarios**:

1. **Given** un proveedor de identidad que rota su clave de firma activa publicando el nuevo identificador de clave, **When** un cliente presenta un token firmado con la clave nueva, **Then** el servicio refresca las claves públicas de manera segura (respetando caché y límites de tasa) y autoriza la solicitud sin reiniciar el proceso.
2. **Given** un token válido emitido para la audiencia del servicio A presentado contra el servicio B, o un token expirado/revocado, **When** llega al servicio B, **Then** es rechazado antes de ejecutar cualquier búsqueda o herramienta y se registra un evento de denegación sin exponer el token en texto claro.

---

### User Story 4 - Verificación criptográfica de webhooks de mensajería y protección contra repetición (Priority: P1)

Como responsable de seguridad, quiero que los eventos entrantes del canal de mensajería (como Slack) verifiquen obligatoriamente la firma criptográfica del proveedor y una ventana temporal estricta anti-repetición antes de resolver identidades o invocar al Agente de Soporte.

**Why this priority**: Sin verificación de firma y ventana temporal en webhooks públicos, un atacante podría suplantar eventos de usuarios privilegiados en un hilo conversacional.

**Independent Test**: Enviar al endpoint de eventos de mensajería: (1) un evento con firma válida y marca temporal vigente, (2) un evento con firma alterada, y (3) un evento con firma válida pero marca temporal antigua fuera de ventana; verificar que solo el primero es aceptado y los otros dos se rechazan inmediatamente y quedan registrados en auditoría.

**Acceptance Scenarios**:

1. **Given** un evento entrante con firma criptográfica inválida o cabecera de firma ausente, **When** llega al adaptador del canal, **Then** es rechazado antes de parsear el contenido o resolver identidades, generando un evento auditable de rechazo.
2. **Given** un evento cuya marca temporal excede la ventana máxima permitida (por defecto 5 minutos), **When** se reenvía como intento de repetición (*replay attack*), **Then** es rechazado automáticamente sin invocar al agente ni escribir en memoria de hilo.

---

### User Story 5 - Gestión externa de secretos con rotación sin interrupción (Priority: P1)

Como operador de plataforma, quiero que los secretos de conectores de clientes, claves de firma y credenciales de almacenamiento residan en un gestor externo de secretos con referencias versionadas y caché acotada, permitiendo rotar una credencial comprometida sin redesplegar ni reiniciar servicios y garantizando cero fugas en registros, trazas o artefactos.

**Why this priority**: La Constitución exige que los secretos residan fuera del código fuente, prompts y logs, y que las credenciales de cada cliente estén estrictamente aisladas y puedan rotarse ante incidentes.

**Independent Test**: Configurar un proveedor externo de secretos simulado con credenciales separadas para dos clientes; ejecutar una invocación de conector, rotar la credencial del cliente A en el gestor externo y volver a invocar tras invalidación/expiración de caché; comprobar que el nuevo secreto entra en vigor sin reiniciar el servicio, que un cliente nunca puede resolver referencias de otro y que ningún secreto aparece en logs o respuestas de error.

**Acceptance Scenarios**:

1. **Given** un conector configurado mediante una referencia de secreto por cliente y entorno, **When** se rota el valor del secreto en el gestor externo, **Then** el runtime adopta la nueva versión del secreto dentro de la ventana de actualización configurada sin reiniciar procesos y sin interrumpir a otros clientes.
2. **Given** un fallo de conexión o permiso denegado al consultar el gestor externo de secretos, **When** una herramienta operacional intenta ejecutarse, **Then** la operación falla de forma cerrada con error semántico seguro y sin recurrir a valores por defecto inseguros ni exponer rutas internas del gestor.

---

### User Story 6 - Políticas automatizadas de retención, purga y cumplimiento de auditoría y memoria (Priority: P2)

Como responsable de privacidad y cumplimiento, quiero configurar políticas de retención por tipo de dato (eventos de auditoría, memoria de corto plazo de hilos, previsualizaciones expiradas y documentos retirados) con ejecución periódica verificable y soporte de borrado por solicitud de usuario o baja de cliente (*tenant offboarding*), manteniendo evidencia inmutable de la purga ejecutada.

**Why this priority**: Sin retención y borrado automatizados, los datos personales y registros históricos se acumulan indefinidamente incumpliendo normativas de privacidad y contratos con clientes.

**Independent Test**: Poblar registros con fechas anteriores y posteriores a las ventanas de retención configuradas y ejecutar un ciclo de retención y una solicitud de baja de cliente; comprobar que los registros expirados y los datos del cliente dado de baja se eliminan de los índices activos, memoria y almacenamiento de objetos, mientras se conserva un comprobante auditable y redactado de la operación de purga.

**Acceptance Scenarios**:

1. **Given** políticas de retención configuradas (por ejemplo, memoria de hilo 1 hora, previsualizaciones expiradas 7 días, auditoría operativa 90 días), **When** se ejecuta el proceso de retención, **Then** todos los registros vencidos se purgan de forma idempotente sin afectar registros vigentes y se emite un resumen auditable con conteos purgados por categoría.
2. **Given** una solicitud autorizada de baja completa de un cliente o borrado de datos de un usuario final, **When** un operador ejecuta el flujo de purga por alcance, **Then** se eliminan sus documentos, fragmentos indexados, memoria conversacional y archivos originales custodiados sin afectar a ningún otro cliente, generando un certificado trazable de eliminación.

---

### Edge Cases

- El proveedor OIDC queda temporalmente inaccesible mientras los tokens siguen llegando: el servicio debe seguir validando tokens contra las claves públicas previamente cacheadas y aún vigentes, y rechazar de forma cerrada cualquier clave desconocida hasta restaurar conectividad.
- Una clave firmante de webhook de mensajería está en proceso de rotación (dos secretos válidos simultáneamente durante una ventana de transición): el verificador debe permitir configurar una clave activa y una clave previa transitoria con fecha de expiración.
- Un trabajo de ingesta asíncrona se reinicia a mitad de ejecución por caída del worker: el procesamiento debe ser idempotente por huella del archivo y versión, sin duplicar secciones ni dejar estados huérfanos en `processing` más allá del timeout de recuperación.
- Un documento retirado es solicitado para purga definitiva mientras todavía está referenciado en reportes de auditoría históricos: la purga elimina el contenido del documento y sus fragmentos del índice, conservando únicamente los identificadores no sensibles y metadatos de auditoría exigidos por retención legal.
- Un intento de inyección de rutas o referencias cruzadas en una solicitud de secreto (por ejemplo, cliente A referenciando un secreto etiquetado para cliente B): el proveedor de secretos debe validar la pertenencia al tenant antes de recuperar el valor.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST support durable, immutable custody of original uploaded manual artifacts behind a pluggable `ObjectStoragePort` (providing an S3-compatible HTTP SigV4 adapter for production and a zero-dependency local filesystem/in-memory custodied adapter for offline CI) keyed by tenant, product, document version, and cryptographic SHA-256 digest.
- **FR-002**: System MUST provide a production relational and vector-backed persistence adapter (PostgreSQL/`pgvector` via optional `psycopg` driver alongside the zero-dependency SQLite baseline) conforming to the existing knowledge storage and `RetrieverPort` contracts, enforcing mandatory pre-retrieval tenant, product, version, locale, lifecycle, and role-classification filtering inside the query boundary.
- **FR-003**: System MUST support pluggable semantic representation (embedding) providers with explicit model/version tagging per indexed section so index rebuilds can detect embedding-version mismatches and re-index cleanly without mixing incompatible vector spaces.
- **FR-004**: System MUST support asynchronous manual ingestion and re-indexing jobs backed by a persistent database queue (compatible with SQLite and PostgreSQL) with persisted job lifecycle states (`queued`, `processing`, `published`, `failed_unreadable`, `quarantined_suspicious`, `cancelled`), SHA-256 idempotent retry semantics (defaults: `max_attempts=3` with exponential backoff, `processing_lease_seconds=300` for stale-worker recovery), configurable concurrency limits, and dead-letter visibility for permanent failures.
- **FR-005**: System MUST treat Markdown (`.md`) as the primary structured text manual format behind a pluggable text-document parser port (`DocumentParserPort`) extensible to plain text (`.txt`) and LaTeX (`.tex`) sources while keeping existing optional PDF support non-blocking; every parsed section MUST pass through the prompt-injection sanitizer and quarantine gate (`FR-010` of `005`), and empty or corrupt files MUST fail closed into `failed_unreadable` without polluting the active index.
- **FR-006**: System MUST validate bearer credentials across all services using a native OIDC/OAuth JWKS verifier supporting `RS256` via stdlib PKCS#1 v1.5/SHA-256 verification over JWKS `(n, e)` keys (plus optional `ES256` when `cryptography` is installed, with `HS256` restricted strictly to local dev mode), enforcing issuer allowlisting, per-service audience binding, expiration/not-before checks, key-ID (`kid`) lookup, and rate-limited automatic key refresh on rotation without requiring restarts.
- **FR-007**: System MUST keep token validation strictly isolated per service audience and MUST reject any attempt to replay a caller token across services without an explicit governed exchange or scoped issuance.
- **FR-008**: Inbound messaging webhooks (starting with the Slack-compatible adapter) MUST enforce cryptographic HMAC request-signature verification using constant-time comparison, a configurable anti-replay timestamp window (default 300 seconds), and dual-key transition support for zero-downtime secret rotation.
- **FR-009**: System MUST integrate an external secret-management port (`SecretProviderPort`) providing a HashiCorp Vault KV v2 HTTPS adapter for production and an env/file adapter for local development, enforcing tenant-scoped ownership validation on every lookup, bounded in-memory TTL caching (default `secret_cache_ttl_seconds=30`, never written to disk or logs), explicit immediate cache invalidation upon rotation without service restart, and fail-closed error handling.
- **FR-010**: System MUST enforce configurable automated retention and purge policies per data class (defaults: thread memory 1 hour, expired operation previews 7 days, retired document artifacts 30 days, audit trails 90–365 days configurable per tenant) with idempotent scheduled execution and auditable purge summaries.
- **FR-011**: System MUST support `operator`-only tenant offboarding and user-level data erasure workflows gated by explicit confirmation with mandatory reason, physically deleting associated documents, search indexes, custodied raw files, and conversational memory across all stores while retaining only a redacted, content- and PII-free erasure tombstone receipt correlated by `trace_id` for the configured audit retention window (default `audit_retention_days=90`).
- **FR-012**: System MUST enforce encrypted transport (TLS) for all external storage, identity provider, secret manager, and customer API connections in production deployments and reject insecure plaintext endpoints when production mode is enabled.

### Key Entities

- **Custodied Artifact**: Immutable reference to an original uploaded manual stored in object storage, carrying `tenant_id`, `product_id`, `document_id`, `product_version`, `source_sha256`, byte size, content type, and storage URI.
- **Ingestion Job**: Trackable asynchronous workflow record with `job_id`, `trace_id`, target document metadata, `source_format`, `status`, `attempt_count`, `lease_expires_at`, `error_summary`, `created_at`, and `completed_at`.
- **Identity Provider Key Set (JWKS Cache)**: Bounded, issuer-scoped cache of verified public signing keys with refresh timestamp, expiry, and rate-limited refresh guard.
- **Tenant Secret Reference**: Scoped descriptor binding `(tenant_id, product_id, environment, logical_name, secret_version)` to an external secret store without embedding plaintext material.
- **Retention Policy & Purge Receipt**: Configurable per-tenant retention rules per data category and append-only, redacted execution receipts recording purged counts, scope, actor, timestamp, and `trace_id`.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of manuals ingested via production storage adapters retain verifiable cryptographic integrity against their original custodied artifact and can be fully re-indexed without re-uploading from external sources.
- **SC-002**: 100% of asynchronous Markdown and structured-text ingestion/re-indexing jobs complete idempotently (including simulated worker crashes with lease recovery), 100% of corrupt/empty files are routed to dead-letter `failed_unreadable` with 0 empty documents entering the active index, and 100% of adversarial manuals are quarantined.
- **SC-003**: 100% of identity key rotations complete with 0 authentication downtime and 0% acceptance of expired, tampered, unknown-issuer, or cross-audience tokens.
- **SC-004**: 100% of tampered, unsigned, or out-of-window (> 5 minutes) inbound messaging webhook payloads are rejected prior to identity resolution or agent invocation.
- **SC-005**: Rotating a customer connector credential in the external secret store takes effect within 60 seconds without service restart, with 0% cross-tenant secret resolution and 0 plaintext secret occurrences in logs, audit events, or error responses.
- **SC-006**: Automated retention runs purge 100% of expired records while preserving 100% of unexpired records, and tenant offboarding removes 100% of tenant documents, indexed chunks, and conversational memory within 5 minutes with 0 impact on other tenants.
- **SC-007**: All existing `001`–`005` security and quality invariants (`0%` cross-tenant/classification/retired-doc leakage, `>= 90%` hybrid recall, `0` fabricated citations) remain 100% satisfied when switching from the local baseline to the production adapters.

## Assumptions

- Builds directly on the port interfaces already established in `004-real-mcp-runtime` (`RuntimeTokenVerifierPort`, `SecretProviderPort`) and `005-knowledge-mcp-and-support-agent` (`RetrieverPort`, `EmbeddingProviderPort`, `PdfExtractorPort`, `SupportChannelPort`).
- Local zero-dependency SQLite/stdlib adapters remain supported for offline development and fast CI tests alongside the production adapters.
- Default retention windows (`memory_ttl=3600s`, `expired_previews=7d`, `retired_docs=30d`, `audit_events=90d`) and webhook replay window (`300s`) are configurable per deployment and per tenant contract.
- External services (relational/vector database, object store, OIDC issuer, secret manager) are provisioned by infrastructure operations and supplied via environment/configuration bindings.

## Out of Scope for This Release

- Optical character recognition (OCR) pipelines for scanned image PDFs (manuals are authored and ingested as structured text sources, primarily Markdown `.md`, extensible to `.txt` / LaTeX; scanned PDFs remain fail-closed as `failed_unreadable`).
- Building a custom corporate identity provider or user directory from scratch.
- Multi-region active-active database replication across continents.
- Visual operator web UI for managing jobs or retention (covered in `007-mcp-gateway-and-ops-console`).
- Product-specific business bridge logic or load-testing benchmarks (covered in `008-pilot-product-bridge-and-load-evals`).
