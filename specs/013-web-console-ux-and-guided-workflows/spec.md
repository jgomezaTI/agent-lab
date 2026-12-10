# Feature Specification: Web Console UX, Contextual Guidance & Guided Relational Workflows

**Feature Branch**: `013-web-console-ux-and-guided-workflows`

**Created**: 2026-12-10

**Status**: Draft

**Input**: User description: "Mejorar la experiencia de usuario y el contexto en toda la plataforma Web de AgentLab (Overview, Productos & Repos, Vault Secretos, Manuales & MCP, Cambios & PR 4-Eyes, Auditoría v1.1.0 y Chat Playground) agregando etiquetas claras, textos de ayuda contextuales con ejemplos, enlaces relacionales explícitos mediante selectores (Producto ↔ Vault ↔ Repositorio ↔ Manuales ↔ MCP ↔ Cambios ↔ Chat), guía paso a paso de configuración inicial, indicador de progreso por etapas en cambios de código y validaciones preventivas con estados vacíos orientativos, preservando al 100% las invariantes de seguridad de la Constitución v1.1.0."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Configuración Inicial Guiada y Enlaces Relacionales Explícitos (Overview, Vault, Productos & Repos) (Priority: P1)

Como administrador técnico o de operaciones que entra por primera vez a la consola web de AgentLab, quiero ver una **guía paso a paso de configuración inicial** en el Panel General y **selectores relacionales explícitos** en los formularios de Vault, Productos y Repositorios Git para entender sin ambigüedad cómo se conecta cada recurso (Tenant → Secreto en Vault → Producto → Repositorio Git) sin tener que adivinar referencias ni compartir campos implícitos entre formularios.

**Why this priority**: Elimina la principal fricción detectada al usar la plataforma real: no saber en qué orden configurar las piezas, cómo se enlaza un producto con su repositorio Git ni qué significa cada campo técnico al registrar un repositorio.

**Independent Test**: Abrir la consola web con un espacio vacío; verificar que: (a) el Panel General muestra el checklist de configuración inicial (`1. Secretos en Vault → 2. Producto → 3. Repositorio Git → 4. Manual de Conocimiento → 5. Probar Chat o Cambio`) con enlaces directos a cada vista y actualiza automáticamente cada paso a `Completado` conforme se crean recursos; (b) en **Productos & Repos**, el formulario de Repositorio Git exige elegir explícitamente un **Producto** desde un selector desplegable y ofrece un selector de **Secretos de Vault** existentes (con acceso rápido para crear uno si falta); y (c) el formulario de Vault permite elegir el Producto (o alcance global `*`) y sugiere automáticamente una referencia válida `secret://<tenant>/<clave>`.

**Acceptance Scenarios**:

1. **Given** un administrador que entra a la consola sin productos ni secretos creados, **When** observa el Panel General, **Then** visualiza un asistente de configuración de 5 pasos en estado `Pendiente`, con descripción breve y botón de acción directa hacia cada pestaña, y cada paso cambia a `Completado` en cuanto el recurso correspondiente existe.
2. **Given** un administrador que registró el producto `masclientadmin` y el secreto `secret://enaex_brasil/github_token` en Vault, **When** abre el formulario **Registrar Repositorio Git**, **Then** selecciona `masclientadmin` en el selector de Producto y `secret://enaex_brasil/github_token` en el selector de Credencial GitHub de Vault sin escribir identificadores a ciegas, viendo además campos explícitos y explicados para ramas protegidas (`master`, `testing`), `allowed_paths`, `forbidden_paths`, lenguajes, servidor de desarrollo (`/gitPull`) y rutas de `FrontReviewer`.
3. **Given** un administrador que intenta registrar un repositorio Git cuando aún no existe ningún producto o secreto GitHub en Vault, **When** abre la sección **Productos & Repos**, **Then** la interfaz le indica claramente qué prerrequisito falta y le ofrece un botón directo para crearlo antes de continuar.

---

### User Story 2 - Etiquetas Claras, Ayuda Contextual, Ejemplos y Validación Preventiva en Toda la Plataforma (Priority: P1)

Como usuario de cualquier rol en la consola web, quiero que **cada campo de formulario y acción gobernada** en todas las pantallas cuente con etiqueta visible en español claro, explicación concisa de su propósito, ejemplo práctico, validación preventiva antes de enviar y estados vacíos orientativos, de modo que pueda operar la plataforma con autonomía y sin recibir errores crípticos del servidor.

**Why this priority**: Convierte formularios mínimos pensados para desarrolladores en una aplicación corporativa autoexplicativa para todo el equipo (operaciones, aprobadores, auditores y administradores).

**Independent Test**: Recorrer las 7 vistas autenticadas y el login verificando que: (a) 100% de los controles de entrada poseen etiqueta accesible asociada y texto de ayuda/ejemplo; (b) al intentar enviar un campo con formato inválido (ej. `product_id` con mayúsculas/espacios, URL Git sin `https://`, o `secret_ref` mal formado) aparece un mensaje de validación preventiva claro junto al campo antes de disparar la llamada de red; y (c) cada tabla/lista vacía muestra un mensaje orientativo explicando qué aparecerá allí y cómo crear el primer elemento.

**Acceptance Scenarios**:

1. **Given** un operador completando cualquier formulario en Productos, Repositorios, Vault, Manuales, MCP o Cambios, **When** inspecciona los campos, **Then** cada campo muestra su etiqueta legible, marca de obligatoriedad, ayuda contextual (explicando conceptos como `allowed_paths`, modo `/gitPull`, `FrontReviewer`, `kill-switch`, `4-eyes` y `before_digest`/`after_digest`) y un ejemplo concreto.
2. **Given** un usuario que escribe un identificador inválido (`Mi Producto!`) o deja vacío un campo obligatorio, **When** intenta enviar el formulario, **Then** la consola bloquea el envío y resalta en lenguaje natural qué corregir antes de llamar al servidor.

---

### User Story 3 - Flujos Guiados en Manuales & MCP, Bandeja de Cambios por Etapas y Chat Playground Dinámico (Priority: P1)

Como operador, líder técnico o equipo de producto, quiero que las pantallas de **Manuales & MCP**, **Cambios & PR 4-Eyes** y **Chat Playground** usen los productos y repositorios reales registrados en la consola (sin valores fijos quemados), me muestren claramente en qué etapa del ciclo se encuentra cada cambio de código y cuál es la siguiente acción recomendada, y me permitan cargar manuales desde archivo local además de texto pegado.

**Why this priority**: Asegura coherencia total en las vistas operativas diarias donde el equipo carga conocimiento, revisa parches generados por IA y prueba el asistente de soporte.

**Independent Test**: Crear un segundo producto distinto a `masclientadmin` (por ejemplo `mas-ticketera`); verificar que: (a) **Manuales & MCP**, **Cambios & PR 4-Eyes** y **Chat Playground** ofrecen el nuevo producto automáticamente en sus selectores; (b) en **Manuales** se puede cargar un archivo `.md`/`.txt`/`.tex` desde disco o pegar contenido y elegir su clasificación de acceso (`public`/`internal`/`confidential`/`restricted`); (c) en **Cambios & PR 4-Eyes** se visualiza un indicador secuencial de 6 etapas que resalta el paso actual y deshabilita con explicación los pasos que aún no corresponden, mostrando además el banner del modo operativo del servidor (`Modo Sandbox Offline` vs `Modo Live: GitHub + LiteLLM`); y (d) en **Chat Playground** aparece una guía plegable con la estructura de cabeceras para conectar el widget de `masclientadmin`.

**Acceptance Scenarios**:

1. **Given** un operador que registró el producto `mas-ticketera`, **When** navega a **Manuales & MCP**, **Cambios & PR 4-Eyes** o **Chat Playground**, **Then** puede seleccionar `mas-ticketera` en el selector de Producto sin depender de valores predeterminados fijos, y en Manuales puede adjuntar directamente un archivo `.md`/`.txt`/`.tex` desde su equipo eligiendo versión y clasificación.
2. **Given** un líder técnico revisando una solicitud de cambio recién creada (sin revisión generada todavía), **When** inspecciona el detalle en **Cambios & PR 4-Eyes**, **Then** ve una línea de etapas clara (`1. Solicitud → 2. Parche & Pruebas → 3. Despliegue Dev /gitPull → 4. Verificación & FrontReviewer → 5. PR testing → 6. Aprobación 4-Eyes master`) donde el paso siguiente recomendado está destacado y los pasos dependientes muestran por qué están deshabilitados hasta completar el anterior.
3. **Given** un equipo probando un producto que todavía no tiene manuales cargados en **Chat Playground**, **When** selecciona ese producto, **Then** la interfaz muestra un aviso informativo sugiriendo subir un manual o vincular un repositorio para obtener citas verificadas o encolar cambios de código.

---

### User Story 4 - Claridad Forense en Auditoría, Estados de Carga Consistentes y Accesibilidad (Priority: P2)

Como auditor o usuario frecuente de la consola, quiero filtros rápidos de fecha y acción de copiar `trace_id` en **Auditoría v1.1.0**, estados visuales de carga en todos los botones de acción (evitando envíos duplicados por doble clic), y notificaciones claras de resultado que nunca comprometan las reglas de seguridad de la Constitución `v1.1.0`.

**Why this priority**: Pule la calidad operativa cotidiana, evita acciones duplicadas y hace más ágil la investigación de incidentes en auditoría forense.

**Independent Test**: En **Auditoría v1.1.0**, aplicar un preset rápido de rango temporal (`Última hora` / `Hoy` / `Últimos 7 días`), verificar que rellena los filtros UTC `from_ts`/`to_ts` y actualiza la tabla, copiar un `trace_id` con un clic y abrir el drawer de línea de tiempo con explicación de `before_digest`/`after_digest`. En cualquier acción de escritura, verificar que el botón muestra estado de carga deshabilitado mientras dura la petición.

**Acceptance Scenarios**:

1. **Given** un auditor investigando eventos recientes en **Auditoría v1.1.0**, **When** pulsa el filtro rápido `Hoy` o `Última hora`, **Then** los campos `from_ts` y `to_ts` se completan automáticamente en formato ISO-8601 UTC y filtran la vista y los enlaces de exportación JSONL/CSV.
2. **Given** cualquier usuario ejecutando una mutación (guardar secreto, registrar repo, ejecutar motor de cambio, promover PR), **When** la petición está en curso, **Then** el botón pasa a estado ocupado (`Procesando...`) evitando envíos duplicados y al finalizar muestra un banner claro de confirmación o error accionable.

---

### Edge Cases

- Un usuario abre **Productos & Repos** sin permisos de escritura (por ejemplo rol `auditor` o `end_user`): los formularios de creación/edición muestran un aviso de modo solo lectura en lugar de fallar sorpresivamente con `403` tras llenar todos los campos.
- Un usuario selecciona un archivo binario no permitido (ej. `.exe` o `.png`) o demasiado grande (> 5 MB) en el selector de archivos de **Manuales**: la interfaz lo rechaza preventivamente con un mensaje claro antes de leer o enviar el archivo.
- El usuario está creando un repositorio Git y tiene secretos de Vault en estado `revoked`: el selector de credenciales de Vault filtra o advierte visualmente que solo deben seleccionarse secretos activos (`configured`), evitando enlazar credenciales revocadas.
- Un texto de ayuda, nombre de producto o descripción contiene caracteres HTML especiales (`<script>`, `<img onerror=...>`): toda la interfaz sigue renderizando exclusivamente texto escapado bajo CSP estricto, manteniendo `0` usos de `dangerouslySetInnerHTML` y `0` escrituras en `localStorage`/`sessionStorage`.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST display an interactive **Initial Setup Checklist** on the Overview dashboard reflecting real-time completion of the core onboarding flow (`Vault secrets`, `Product`, `Git repository`, `Knowledge manual`, `Change request / Chat readiness`), with direct navigation actions to each incomplete step and a clear badge showing the active server execution mode (`offline_deterministic` vs `live`).
- **FR-002**: System MUST replace implicit cross-form inputs and hardcoded product identifiers across all console views (`ReposAndProducts`, `Vault`, `ManualsAndMcp`, `ChangesWorkspace`, `ChatPlayground`) with explicit relational selectors populated from persisted tenant resources (Products, active Vault secrets, and linked Repositories), showing actionable guidance links when prerequisite entities do not yet exist.
- **FR-003**: System MUST provide visible accessible labels (`<label>`), concise Spanish helper text with concrete examples, and contextual explanations for domain concepts (`allowed_paths`, `forbidden_paths`, `master`/`testing` protection, `/gitPull` modes, `FrontReviewer`, write-only Vault, MCP `kill-switch`, `4-eyes` promotion, and `before_digest`/`after_digest`) across 100% of form controls in the Web Console.
- **FR-004**: System MUST perform preventive client-side validation with field-level feedback before submitting forms (enforcing valid identifier patterns, HTTPS URLs, `secret://` reference format, non-empty required inputs, and manual file extension/size checks) and render helpful empty states and role-aware read-only notices across all views.
- **FR-005**: System MUST upgrade **Manuals & MCP** to support local file upload (`.md`, `.txt`, `.tex` up to 5 MB) plus version and security classification selection (`public`, `internal`, `confidential`, `restricted`) linked to the chosen Product, and provide clear confirmation/explanation copy for emergency MCP kill-switch actions.
- **FR-006**: System MUST upgrade **Changes & PR 4-Eyes Workspace** with a visual 6-stage progress stepper (`Request → Patch & Tier 1 → Dev /gitPull → Verification & FrontReviewer → Testing PR → Master 4-Eyes`) highlighting the next eligible step and disabling out-of-order steps with clear explanations, and upgrade **Chat Playground** with dynamic product selection, missing-manual notices, and a collapsible `masclientadmin` widget integration guide.
- **FR-007**: System MUST upgrade **Audit Explorer** with quick UTC time-range presets (`Última hora`, `Hoy`, `Últimos 7 días`), one-click `trace_id` copy, and human-readable digest explanations in the correlated timeline drawer, while preserving all Constitution `v1.1.0` security invariants (`0` raw Vault secrets exposed, `0` `dangerouslySetInnerHTML`, `0` `localStorage`/`sessionStorage` writes, strict CSP, and full backward compatibility with all existing `/api/v1/*` contracts).

### Key Entities

- **OnboardingChecklistStep**: Derived UI projection tracking completion of each prerequisite setup stage (`step_id`, `title`, `description`, `completed`, `target_tab`, `cta_label`).
- **FieldValidationState**: Per-field preventive validation error map surfaced inline prior to network requests.
- **ChangeLifecycleStage**: Ordered 6-stage state projection derived from a `ProductChangeRequest`'s latest revision, dev deployment, verification report, `FrontReviewReport`, and `PullRequestRecord`s.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of form controls across all Web Console views have an explicit accessible label and contextual helper guidance, allowing an operator to register a Product, save a Vault credential, and link a Git Repository end-to-end without external documentation or guessing field formats.
- **SC-002**: 0 views rely on hardcoded product IDs or implicit cross-form inputs; creating a new product makes it immediately selectable in Vault, Repositories, Manuals, MCP, Changes, and Chat Playground.
- **SC-003**: 100% of invalid client-side inputs (malformed `product_id`, non-HTTPS repo URL, invalid `secret_ref`, unsupported manual file extension) are caught preventively with clear inline Spanish messages before issuing failed network requests.
- **SC-004**: 100% of stage transitions in the Code-Change Workspace clearly indicate the current stage, next recommended action, and reason for any disabled step (including 4-eyes self-approval blocks).
- **SC-005**: 0 regressions across all security and functional invariants (`0` `dangerouslySetInnerHTML`, `0` `localStorage`/`sessionStorage` usage in production frontend code, `0` raw secret leaks, `100%` of frontend typecheck/Vitest/build checks and `100%` of backend `001`–`012` suites passing).

## Assumptions

- This feature operates primarily in the `frontend/` SPA consuming the existing `/api/v1/*` contract established in `012` (including `adapter_mode` already exposed by `/api/v1/connectors/health` and `/readyz`), avoiding breaking changes to backend REST schemas.
- All copy and guidance in the Web Console is presented in clear, natural Spanish consistent with the existing AgentLab UI.
- Existing local dev accounts and OIDC/cookie/CSRF flows remain unchanged.

## Out of Scope for This Release

- Multi-language internationalization (i18n engine / English-Portuguese switcher) — clear Spanish copy is the target for this release.
- Custom drag-and-drop dashboard layout builders or user-customizable dark/light theme engines.
- New backend domain services or changes to `001`–`011` hexagonal contracts.
