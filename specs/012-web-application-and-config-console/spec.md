# Feature Specification: Unified Web Application & Configuration Console

**Feature Branch**: `012-web-application-and-config-console`

**Created**: 2026-12-09

**Status**: Draft

**Input**: User description: "Aplicación Web completa de AgentLab (Backend HTTP/FastAPI sobre los servicios hexagonales existentes + Frontend SPA en React/TypeScript/Vite/Tailwind) para configurar sin CLI ni archivos locales los productos, repositorios Git, secretos en Vault (API keys sin exponer valores en claro), manuales, servidores MCP, revisión visual de diffs/PRs con aprobación 4-eyes, pruebas en vivo del chatbot (incluyendo compatibilidad con el widget de `masclientadmin`) y explorador/exportador obligatorio de logs de auditoría estructurados según Constitution v1.1.0."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Backend Web Unificado (FastAPI) con Autenticación OIDC/SSO y RBAC Estricto (Priority: P1)

Como administrador y arquitecto de AgentLab, quiero una capa API HTTP unificada (FastAPI + Uvicorn) que envuelva directamente los servicios de dominio existentes (`005`–`011`, construidos sobre los contratos/base `001`–`004`) sin duplicar lógica de negocio, autenticando a cada usuario web mediante OIDC/SSO (`006`, con soporte de modo local protegido para desarrollo), protegiendo sesiones contra CSRF/XSS y aplicando autorización RBAC estricta (`end_user`, `customer_admin`, `operator`, `approver`, `auditor`, `platform_admin`) y aislamiento `(tenant_id, product_id)` en cada endpoint.

**Why this priority**: Convierte a AgentLab de un conjunto de servicios Python/CLI en una verdadera aplicación web multiusuario lista para despliegue corporativo, reutilizando todo el núcleo probado de `001`–`011`.

**Independent Test**: Levantar la aplicación FastAPI en pruebas automatizadas (`TestClient`), probar llamadas autenticadas y no autenticadas a cada grupo de endpoints (`/api/v1/products`, `/api/v1/repositories`, `/api/v1/vault/secrets`, `/api/v1/changes`, `/api/v1/audit`, `/api/v1/chat`), y verificar: (a) `401` sin sesión/token válido, (b) `403` para roles insuficientes o acceso cross-tenant, (c) cabeceras de seguridad HTTP estrictas (`Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`), y (d) cero fugas de secretos en respuestas o tracebacks.

**Acceptance Scenarios**:

1. **Given** un usuario autenticado con rol `customer_admin` del tenant `enaex_brasil` intentando acceder a repositorios o logs de otro tenant `tenant_beta`, **When** invoca la API web, **Then** el backend rechaza la solicitud con `403 Forbidden` antes de consultar cualquier almacén de datos y registra el intento en el log de auditoría estructurado.
2. **Given** cualquier mutación de configuración vía API web (`POST`/`PUT`/`PATCH`/`DELETE`), **When** falta el token anti-CSRF válido (en sesiones por cookie) o el `version_token` de concurrencia optimista está desactualizado, **Then** el backend rechaza la operación con `403` o `409 Conflict` sin alterar el estado persistido.

---

### User Story 2 - Consola Web de Configuración sin CLI: Productos, Repositorios, Vault de Secretos, Manuales y MCP (Priority: P1)

Como administrador técnico o de operaciones, quiero gestionar toda la configuración de AgentLab desde una interfaz web moderna (SPA en React + TypeScript + Vite + Tailwind CSS, alineada al stack de `mas-ticketera`) sin editar archivos `.env` ni ejecutar comandos CLI:
- **Productos y Repositorios Git (`009`/`010`/`011`)**: registrar productos, URL del repositorio, ramas protegidas (`master`, `testing`), `allowed_paths`/`forbidden_paths`, URL del servidor de desarrollo (`demo.<producto>.grupomasconsultores.cl/`), modo `/gitPull` (`auto_http` o `manual_assisted`), rutas/globs para `FrontReviewer` y probar la conexión/escaneo AST en vivo.
- **Gestor de Secretos en Vault (`009`)**: cargar, rotar y probar conectividad de API keys y tokens (GitHub PAT/App, Moodle `wstoken`, LiteLLM API key, Slack signing secret, SIEM webhook) en modo **solo escritura** — la UI **nunca** vuelve a mostrar el valor en claro tras guardarlo (solo `secret_ref`, estado `configured`, fecha de rotación y resultado de *Test Connection*).
- **Manuales y Conocimiento (`005`/`006`/`007`)**: subir archivos `.md`/`.txt`/`.tex`, inspeccionar versiones, remediar documentos en cuarentena (`quarantined_suspicious`) y retirar versiones obsoletas.
- **MCP Gateway y Cuotas (`007`)**: habilitar/deshabilitar servidores MCP registrados, ajustar cuotas de invocación y activar el *kill-switch* de emergencia de un servidor.

**Why this priority**: Cumple el objetivo del Escenario 3 ("pasarlo a una aplicación web y que todas las configuraciones funcionen mediante Vault/API keys sin depender de editor local ni CLI"), haciendo operable la plataforma por el equipo completo.

**Independent Test**: Probar el flujo completo en backend + pruebas de interfaz/integración: registrar un producto, guardar un `wstoken` y un token GitHub en Vault (verificando que ningún GET subsiguiente retorna el secreto en claro), subir un manual Markdown, actualizar `allowed_paths` de un repositorio, alternar un servidor MCP y verificar que cada mutación produce un registro de auditoría estructurado con `before_digest` y `after_digest`.

**Acceptance Scenarios**:

1. **Given** un administrador que ingresa un `wstoken` de Moodle o una API key de LiteLLM en el formulario de Vault de la consola web, **When** guarda el secreto y recarga la pantalla, **Then** el secreto se cifra y almacena en el `SecretVaultPort` (`009`), la UI muestra únicamente metadatos (`secret_ref`, `last_rotated_at`, `connection_status`) y ninguna respuesta de red, DOM ni `localStorage` contiene el secreto en claro.
2. **Given** un operador que actualiza `allowed_paths` de un repositorio o activa el *kill-switch* de un servidor MCP desde la consola web, **When** confirma el cambio, **Then** el cambio se valida contra los esquemas estrictos del dominio, aplica concurrencia optimista (`version_token`) y emite un evento de auditoría estructurado con actor, `before_digest`, `after_digest` y `trace_id`.

---

### User Story 3 - Bandeja Visual de Cambios de Código, Diffs, `FrontReviewer` y Aprobaciones 4-Eyes (Priority: P1)

Como líder técnico o aprobador (`approver`), quiero un espacio de trabajo visual en la aplicación web para gestionar el ciclo completo de `ProductChangeRequest` (`009`–`011`): crear nuevas solicitudes de cambio, seguir en tiempo real el progreso del motor multi-agente (planificación → parche → Nivel 1 → `/gitPull` en `demo.<producto>.grupomasconsultores.cl/` → verificación funcional + **`FrontReviewer` visual** → PR `testing` → promoción `master`), inspeccionar el `git diff` resaltado por archivo junto a los logs redactados de pruebas, **galería de capturas de pantalla y hallazgos visuales del `FrontReviewer`** (cuando aplica), enlace directo al servidor de desarrollo y costo USD, y ejecutar con un clic las acciones gobernadas (**Cargar en desarrollo `/gitPull`**, **Aprobar PR a `testing`**, **Aprobar promoción a `master`** con validación `expected_head_sha`, o **Disparar Rollback `git revert`**).

**Why this priority**: Hace tangible, seguro y auditable el Escenario 2 para desarrolladores y responsables de negocio sin tener que ensamblar llamadas API o leer JSON crudos en consola.

**Independent Test**: Renderizar una `CodeChangeRevision` y su `PullRequestRecord` en la consola web; verificar que: (a) el botón de aprobación a `master` está deshabilitado y rechazado por servidor si el usuario autenticado es el mismo solicitante (4-eyes), (b) el visor de diff escapa completamente el HTML del código fuente del repositorio (cero XSS), y (c) al aprobar enviando `expected_head_sha`, se refleja el estado actualizado y se registra la `PromotionDecision`.

**Acceptance Scenarios**:

1. **Given** un `approver` distinto al solicitante inspeccionando un cambio con Nivel 1, Nivel 2 y Nivel 3 (`testing`) en estado `passed`, **When** revisa el diff y presiona **Promover a `master`** con justificación obligatoria, **Then** la UI envía el `expected_head_sha` exacto al backend, `PromotionGateService` ejecuta el merge gobernado y la vista actualiza el estado a `promoted_to_master` mostrando el enlace al PR y el `trace_id`.
2. **Given** el propio solicitante intentando aprobar su propio cambio desde la UI (o forzando la llamada directamente al API), **When** ejecuta la acción de aprobación, **Then** tanto la UI (estado deshabilitado explicativo) como el backend (`403 Forbidden`) impiden la auto-aprobación.

---

### User Story 4 - Explorador y Exportador Obligatorio de Logs de Auditoría Estructurados (Constitution `v1.1.0`) (Priority: P1)

Como auditor (`auditor`), oficial de seguridad o administrador, quiero una vista dedicada de **Auditoría y Trazabilidad Forense** en la aplicación web que muestre en tiempo casi real los eventos JSON estructurados e inmutables de todos los planos de AgentLab (inicios de sesión, cambios de roles, altas/ediciones de repositorios y `allowed_paths`, rotaciones en Vault, llamadas MCP, consultas del chatbot, revisiones de código, PRs, aprobaciones 4-eyes, promociones a `master` y rollbacks), permitiendo filtrar por `trace_id`, `actor_id`, `tenant_id`, `product_id`, `action`, `outcome` y rango de fechas, ver la línea de tiempo correlacionada de un `trace_id` y exportar evidencia redactada en formato JSONL o CSV.

**Why this priority**: Cumple el mandato explícito de la Constitución `v1.1.0` de incorporar auditoría y observabilidad estructurada desde el nacimiento de la aplicación web.

**Independent Test**: Generar una secuencia transversal de acciones (login → escritura de secreto en Vault → consulta de chat → creación de solicitud de cambio → aprobación/rechazo), consultar `/api/v1/audit/events` y `/api/v1/audit/export?format=jsonl` con filtros por `trace_id` y `actor_id`, y verificar que: (a) el 100% de las acciones aparecen en orden cronológico con campos obligatorios (`timestamp`, `trace_id`, `actor_id`, `tenant_id`, `product_id`, `action`, `resource_type`, `resource_id`, `outcome`, `before_digest`, `after_digest`), (b) ningún secreto ni PII no autorizada aparece en el export, y (c) ningún endpoint permite editar ni borrar registros de auditoría (`append-only`).

**Acceptance Scenarios**:

1. **Given** múltiples acciones administrativas y de agentes ejecutadas a través de la aplicación web, **When** un `auditor` filtra por `trace_id` o rango de fechas en la consola de auditoría, **Then** visualiza la línea de tiempo correlacionada completa con metadatos de actor, digests antes/después y resultado, y puede descargar un paquete JSONL/CSV redactado.
2. **Given** un intento vía API de modificar o eliminar registros de auditoría (`PUT`/`PATCH`/`DELETE` sobre `/api/v1/audit/*`), **When** se envía la petición incluso con rol administrador, **Then** el sistema rechaza la operación (`405 Method Not Allowed` / `403`) preservando la inmutabilidad *append-only* del registro.

---

### User Story 5 - Playground de Chat en Vivo y Compatibilidad con el Widget de `masclientadmin` (Priority: P2)

Como equipo de producto y soporte, quiero un **Chat Playground** dentro de la aplicación web para probar consultas documentales (`Knowledge MCP`), acciones operacionales (`Pilot Bridge`) y solicitudes de cambio de código (`ProductChangeRequest`) eligiendo producto, tenant y rol simulado permitido, además de un endpoint HTTP gobernado compatible con el proxy del widget embebido de `masclientadmin` (`/local/masclientadmin/chat/host/proxy/chat.php`), devolviendo respuestas con citas verificadas, botones de confirmación para operaciones asistidas y `trace_id` visible para inspección inmediata en el explorador de auditoría.

**Why this priority**: Permite validar de extremo a extremo la experiencia del usuario final y conectar el widget existente de `masclientadmin` directamente contra la aplicación web de AgentLab.

**Independent Test**: Enviar una consulta autenticada al endpoint `POST /api/v1/chat` con contexto `(tenant_id, product_id, role)` tanto desde la SPA como emulando el payload del proxy de `masclientadmin`; verificar que devuelve respuesta fundamentada con citas verificadas (o `insufficient_evidence` cuando corresponde), `trace_id` clicable hacia la auditoría, y que respeta estrictamente el aislamiento del tenant y los `role_ceilings`.

**Acceptance Scenarios**:

1. **Given** un usuario autorizado probando el producto `masclientadmin` en el Chat Playground de la aplicación web, **When** pregunta por una regla de un manual cargado o consulta el estado de un curso autorizado, **Then** el chat responde con citas verificadas y/o datos en vivo del bridge, mostrando el `trace_id` y el costo estimado del turno.
2. **Given** una solicitud proveniente del widget embebido de `masclientadmin` autenticada con token/firma configurada en Vault, **When** llega a `POST /api/v1/chat`, **Then** el backend valida identidad, tenant y permisos server-side sin confiar en parámetros de rol manipulables desde el navegador y devuelve el formato esperado por el widget.

---

### Edge Cases

- Un archivo de código fuente o un manual contiene etiquetas `<script>` o payload XSS dentro de un `git diff` o una cita: la SPA renderiza todo contenido no confiable como texto escapado y el backend entrega una cabecera `Content-Security-Policy` estricta que impide ejecución de scripts inline no autorizados.
- Dos administradores editan simultáneamente la configuración del mismo repositorio o servidor MCP: el segundo guardado recibe `409 Conflict` por `version_token` desactualizado y la UI le pide recargar antes de sobrescribir.
- El backend recibe una solicitud con el navegador offline o con un servicio downstream (Moodle staging / LiteLLM / GitHub) degradado: la consola muestra un banner de estado degradado por conector sin caer la interfaz completa ni exponer trazas internas del servidor.
- La sesión OIDC expira mientras el aprobador tiene abierto un modal de promoción a `master`: el backend responde `401 Unauthorized`, la acción no se ejecuta y la UI redirige a reautenticación conservando el contexto de navegación de forma segura (sin guardar secretos en `localStorage`).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST provide a unified FastAPI backend application (`backend/app/web_api/`) exposing versioned JSON REST endpoints (`/api/v1/*`) as a thin transport layer over existing hexagonal services (`005`–`011`, built on `001`–`004` contracts) with strict schema validation, OIDC/SSO authentication (`006`), RBAC authorization (`end_user`, `customer_admin`, `operator`, `approver`, `auditor`, `platform_admin`), `(tenant_id, product_id)` isolation, CSRF protection, optimistic concurrency (`version_token` → `409`), and strict HTTP security headers (`CSP`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`).
- **FR-002**: System MUST provide a Single-Page Web Application (`frontend/`) built with React, TypeScript, Vite, and Tailwind CSS offering zero-CLI administration for: Products & Git Repositories (`009`/`010`), Write-Only Vault Secret Manager (`009`), Knowledge Manuals & Quarantine Remediation (`005`–`007`), and MCP Gateway Servers/Quotas/Kill-Switch (`007`).
- **FR-003**: Vault secret endpoints and UI MUST enforce strict write-only handling: raw secret values MUST NEVER be returned in any `GET` response, error message, HTML/DOM attribute, browser storage (`localStorage`/`sessionStorage`), or log line; UI may only display metadata (`secret_ref`, `provider`, `configured`, `last_rotated_at`, `connection_test_status`).
- **FR-004**: System MUST provide a Visual Code-Change & PR Governance Workspace in the SPA displaying the `ProductChangeRequest` queue, syntax-highlighted/XSS-safe `git diff`, dev-server `/gitPull` action/link (`demo.<producto>.grupomasconsultores.cl/`), functional verification logs, **`FrontReviewer` screenshot gallery + console/network/visual findings** (when applicable), LLM cost/latency breakdown, and role-gated actions for PR approval (`testing`), 4-eyes `master` promotion (`expected_head_sha`), and `git revert` rollback (`011`).
- **FR-005**: System MUST provide an immutable, append-only Structured Audit Log Explorer & Exporter (`/api/v1/audit/*` + SPA view) complying with Constitution `v1.1.0`: every web login, RBAC denial, configuration mutation, Vault write/rotation, chat turn, MCP invocation, code-change step, PR action, approval, promotion, and rollback MUST emit a structured JSON audit record (`event_id`, `timestamp`, `trace_id`, `actor_id`, `role`, `tenant_id`, `product_id`, `action`, `resource_type`, `resource_id`, `outcome`, `before_digest`, `after_digest`, `redacted_metadata`) searchable by filters and exportable in redacted JSONL/CSV.
- **FR-006**: System MUST provide a Live Chat Playground in the SPA and a governed `POST /api/v1/chat` endpoint supporting verified-citation answers, assisted-operation preview/confirmation, code-change request handoff (`009`), and compatibility with `masclientadmin`'s embedded chat widget proxy.
- **FR-007**: System MUST preserve offline determinism and containerized deployability: the Web Application (FastAPI backend + built static SPA assets) MUST integrate cleanly into `deploy/docker-compose.staging.yml` with health endpoints (`/healthz`, `/readyz`) and pass automated backend API, security/RBAC, audit-completeness, and frontend build/component test suites without requiring live external SaaS credentials.

### Key Entities

- **WebSessionContext**: Authenticated user context derived from OIDC/SSO JWT or signed session cookie (`actor_id`, `email`, `roles`, `tenant_ids`, `product_ids`, `csrf_token`, `expires_at`).
- **StructuredAuditRecord**: Immutable append-only audit record (`event_id`, `timestamp`, `trace_id`, `actor_id`, `role`, `tenant_id`, `product_id`, `action`, `resource_type`, `resource_id`, `outcome`, `before_digest`, `after_digest`, `redacted_metadata`).
- **VaultSecretMetadata**: Non-sensitive write-only projection exposed to the Web UI (`secret_ref`, `tenant_id`, `product_id`, `provider`, `configured`, `version`, `value_digest`, `status`, `last_rotated_at`, `last_rotated_by`, `last_health_check`).
- **WebConfigMutationReceipt**: Response envelope for configuration changes (`resource_id`, `version_token`, `audit_event_id`, `trace_id`, `updated_at`).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of administrative configuration workflows (product onboarding, Git repo + `allowed_paths`, Vault API keys, manual upload/quarantine/retire, MCP server allowlist/quotas/kill-switch) can be completed end-to-end through the Web UI with zero CLI commands or manual `.env` edits.
- **SC-002**: 0 raw secrets from Vault appear in any HTTP API response, frontend state, `localStorage`, or exported audit bundle across automated security regression tests.
- **SC-003**: 100% of web logins, RBAC denials, configuration mutations, Vault rotations, PR approvals, `master` promotions, and rollbacks produce immutable structured JSON audit records correlated by `trace_id`, searchable in the Audit Explorer and exportable in JSONL/CSV.
- **SC-004**: 100% of unauthorized role actions, cross-tenant API requests, self-approvals (4-eyes), stale `version_token` writes (`409`), and stale `expected_head_sha` promotions (`409`) are blocked server-side even when invoked directly bypassing the UI.
- **SC-005**: The SPA renders arbitrary repository diffs and manual content with `0` XSS execution under strict CSP headers, and the production Vite bundle + FastAPI backend start cleanly in Docker Compose passing `/healthz` and `/readyz` checks.
- **SC-006**: The Live Chat Playground and `POST /api/v1/chat` endpoint successfully execute grounded support queries and `masclientadmin` widget requests returning verified citations and clickable `trace_id` audit links.

## Assumptions

- Builds on top of all backend domain services from `003`–`011`, keeping core business logic transport-neutral so existing CLI/test suites remain green.
- Introduces FastAPI + Uvicorn as the dedicated web-layer dependency (`backend/app/web_api/`) and React + TypeScript + Vite + Tailwind CSS in `frontend/`, keeping the AST repository-mapper boundary (`packages/repository-mapper/`) 100% isolated and dependency-free.
- Production deployments run behind TLS termination (reverse proxy / load balancer) with `Secure`, `HttpOnly`, `SameSite=Lax` cookies or OIDC bearer tokens.

## Out of Scope for This Release

- Native mobile applications (iOS/Android) — responsive desktop/tablet web layout is sufficient for this release.
- Multi-region active-active database replication and custom white-label theme builders per customer.
