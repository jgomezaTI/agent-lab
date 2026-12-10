# Feature Specification: Git Repository Registry, Encrypted App Vault & Change Intake Routing

**Feature Branch**: `009-git-repo-registry-and-change-intake`

**Created**: 2026-12-09

**Status**: Draft

**Input**: User description: "Registrar repositorios Git reales de cada producto/cliente con ramas protegidas `master` y `testing` (ramas de feature con nombre libre), almacenar y rotar credenciales de acceso de forma segura mediante un Vault integrado/externo sin secretos en claro, clonar en espacios aislados para mapear con `repository-mapper`, y clasificar solicitudes de usuarios distinguiendo consultas documentales, operaciones MCP existentes y solicitudes de cambio de código del producto con auditoría estructurada."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Registro declarativo de repositorios Git por `(tenant_id, product_id)` con protección de ramas `master` y `testing` (Priority: P1)

Como operador o arquitecto de plataforma, quiero registrar cada repositorio Git de producto (por ejemplo `MAS-Consultores/masclientadmin`, `mas-ticketera` o `SgdEmin`) especificando su URL remota, su rama de producción (`master`), su rama de desarrollo/pruebas (`testing`), sus rutas permitidas (`allowed_paths`), sus rutas prohibidas (`forbidden_paths`), su referencia de credencial en Vault y su perfil de pruebas, para que AgentLab solo pueda operar dentro de los límites explícitamente aprobados de cada repositorio.

**Why this priority**: Sin un inventario gobernado de repositorios, ramas protegidas y fronteras de rutas, ningún agente de cambio de código puede operar de forma segura ni multi-producto.

**Independent Test**: Registrar dos repositorios distintos (`masclientadmin` y `mas-ticketera`) con ramas protegidas `master` y `testing` y `allowed_paths`/`forbidden_paths` diferenciados; verificar que el registro rechaza URLs inseguras en `production_mode`, rechaza secretos literales (exigiendo referencias `secret://...`), emite eventos de auditoría estructurados con `before_digest`/`after_digest` y protege contra escritura directa sobre `master` o `testing`.

**Acceptance Scenarios**:

1. **Given** un operador autenticado con rol `operator`, **When** registra un repositorio de producto con `repo_url`, `production_branch="master"`, `testing_branch="testing"`, `allowed_paths`, `forbidden_paths` y `vault_token_ref="secret://enaex_brasil/github_pat"`, **Then** el registro persiste la configuración keyed por `(tenant_id, product_id, repo_id)`, valida que `production_branch` y `testing_branch` queden bloqueadas como ramas protegidas y emite un log de auditoría estructurado con `trace_id`.
2. **Given** un intento de registro que incluye un token literal (`ghp_...`, `github_pat_...`, `https://user:pass@...`) o que intenta marcar `master`/`testing` como rama escribible directa por el agente, **When** el servicio valida la solicitud, **Then** la rechaza en modo *fail-closed* (`400 validation_error`) sin almacenar el secreto ni registrar el valor en logs.

---

### User Story 2 - Almacén de secretos (Vault externo o Vault cifrado de aplicación) para API keys y tokens Git (Priority: P1)

Como responsable de seguridad y operador, quiero administrar API keys y tokens (GitHub PAT/App, Moodle `wstoken`, LiteLLM virtual key) a través de una interfaz uniforme de secretos que use HashiCorp Vault / AWS Secrets Manager en staging/producción o un almacén cifrado por sobres (*envelope encryption* con clave maestra externa) en despliegues autocontenidos, para configurar repositorios y conectores sin guardar nunca secretos en texto plano en la base de datos ni mostrarlos tras su escritura.

**Why this priority**: Para pasar hacia una aplicación web configurable (`012`) y conectar múltiples repositorios Git sin editar archivos `.env` a mano, las credenciales deben gestionarse de forma segura, rotables y auditables desde el primer día.

**Independent Test**: Guardar y rotar un secreto vía `SecretVaultService` con `EncryptedSqliteVaultBackend` (alias `EncryptedLocalVaultBackend`, y validar compatibilidad con `VaultSecretProvider`); verificar que en disco/SQLite solo existe texto cifrado (nunca el valor original), que la lectura administrativa devuelve únicamente metadatos (`secret_ref`, `version`, `updated_at`, `rotated_by`) sin exponer el valor crudo, y que toda operación de alta/rotación/revocación emite auditoría estructurada redactada.

**Acceptance Scenarios**:

1. **Given** un operador autorizado que registra o rota un secreto `secret://enaex_brasil/github_token`, **When** se persiste el secreto en el Vault configurado, **Then** el valor queda cifrado en reposo, el servicio devuelve únicamente metadatos de versión sin devolver el secreto en claro, e invalida cachés previas de forma inmediata.
2. **Given** un usuario con rol `end_user` o un administrador de otro tenant (`cust_beta`), **When** intenta leer, listar o rotar una referencia de secreto perteneciente a `enaex_brasil`, **Then** el sistema deniega la operación (`403 permission_denied`) y registra una alerta de auditoría/SIEM sin confirmar la existencia del secreto.

---

### User Story 3 - Checkout efímero autenticado, creación de rama de feature y mapeo automático con `repository-mapper` (Priority: P1)

Como sistema de provisión de cambios, quiero preparar un workspace Git efímero y aislado para un repositorio registrado —autenticando el clone/fetch con el token resuelto desde Vault en memoria sin escribirlo en `.git/config`—, crear una rama de feature con nombre descriptivo (sin restringir el formato salvo evitar colisión con `master`/`testing`), ejecutar `repository-mapper` en modo solo lectura sobre el `commit_sha` base y limpiar el workspace tras su uso.

**Why this priority**: Permite pasar de clones manuales en `/tmp` a workspaces reproducibles, seguros y con evidencia de `commit_sha` automática en cada solicitud.

**Independent Test**: Ejecutar `GitWorkspaceManager.prepare_workspace(...)` sobre un repositorio Git local de prueba (sin red externa en CI) con ramas `master` y `testing`; verificar que crea una rama de feature distinta de `master` y `testing`, genera un `ApplicationGraph` válido con el `commit_sha` real del repo, no deja credenciales en `.git/config` ni en logs, y elimina el directorio temporal al ejecutar `cleanup()`.

**Acceptance Scenarios**:

1. **Given** un repositorio registrado con rama base `testing` y una solicitud aprobada para análisis, **When** `GitWorkspaceManager` prepara el workspace con nombre de rama feature (ej. `feat/reporte-columna-jefatura` o `fix/progreso-filtro`), **Then** clona en un directorio efímero aislado, posiciona la rama de feature sobre el `HEAD` de `testing`, ejecuta `repository-mapper` sin ejecutar código del repo y devuelve `workspace_path`, `base_commit_sha`, `feature_branch` y `graph_id`.
2. **Given** una solicitud que intenta crear o hacer checkout de escritura directamente sobre `master`, `main` o `testing`, **When** `GitWorkspaceManager` valida la rama destino, **Then** rechaza la operación en modo *fail-closed* antes de invocar `git`.

---

### User Story 4 - Enrutador de solicitudes (`ChangeIntakeRouter`) y cola gobernada de `ProductChangeRequest` (Priority: P2)

Como contraparte o usuario de soporte, quiero que cuando formule una petición en el chat o desde `mas-ticketera` (por ejemplo *"necesito agregar una columna nueva Centro de Costo al reporte de avance"*), AgentLab clasifique explícitamente si corresponde a (1) una consulta documental, (2) una capacidad/configuración MCP ya soportada por API (como `save_custom_report`), o (3) una **solicitud de cambio de código de producto (`ProductChangeRequest`)** que quede registrada, trazada con `trace_id`, vinculada al repositorio/producto correspondiente y lista para el motor de cambios (`010`).

**Why this priority**: Evita tanto respuestas frustrantes cuando la función no existe como mutaciones inseguras al vuelo desde el chat, convirtiendo pedidos reales de clientes en trabajo estructurado y medible.

**Independent Test**: Enviar al `ChangeIntakeRouter` tres solicitudes representativas: una pregunta de manual (`knowledge_query`), un pedido de reporte con columnas ya existentes en el catálogo MCP (`mcp_operation`) y un pedido de columna/regla nueva inexistente en PHP (`product_code_change`); verificar la clasificación correcta, la creación persistente del `ProductChangeRequest` en estado `intake_queued` con referencia al `repo_id` y `external_ticket_ref` opcional, y su registro completo en auditoría estructurada.

**Acceptance Scenarios**:

1. **Given** un usuario autenticado de `enaex_brasil` solicitando una funcionalidad o columna nueva no cubierta por las herramientas MCP actuales de `masclientadmin`, **When** `ChangeIntakeRouter` evalúa la solicitud, **Then** responde de forma transparente al usuario que el cambio requiere modificación del producto y crea un `ProductChangeRequest` persistente en estado `intake_queued` vinculado a `(tenant_id, product_id, repo_id, trace_id)` sin ejecutar cambios de código en línea.
2. **Given** una solicitud que sí puede resolverse mediante una herramienta MCP existente o mediante documentación vigente, **When** `ChangeIntakeRouter` la evalúa, **Then** la enruta al flujo correspondiente (`knowledge_query` o `mcp_operation`) sin abrir solicitudes de cambio de código innecesarias.

---

### Edge Cases

- Un repositorio Git remoto falla por timeout, DNS o token revocado durante `git clone`/`fetch`: el error devuelto y los logs deben redactar cualquier credencial/header HTTP y dejar el `ProductChangeRequest` en estado recuperable (`workspace_error`) limpiando directorios parciales.
- Un usuario nombra su rama de feature como `testing`, `master`, `main` o con caracteres inválidos / path traversal (`../master`, `; rm -rf`): el validador de nombres de rama rechaza la solicitud *fail-closed* antes de invocar `git`.
- Un archivo `scope` intenta incluir rutas que también están en `forbidden_paths` (por ejemplo `.github/workflows/**`, `config.php`, `db/install.xml`): `forbidden_paths` siempre tiene precedencia absoluta sobre `allowed_paths`.
- La clave maestra del Vault cifrado local (`AGENTLAB_VAULT_MASTER_KEY`) no está configurada al arrancar en `production_mode=True`: el servicio debe fallar al inicio (*fail-closed*) en lugar de caer a almacenamiento en texto plano.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST maintain a versioned `ProductRepositoryRegistration` store keyed by `(tenant_id, product_id, repo_id)` defining `repo_url`, `production_branch` (default `"master"`), `testing_branch` (default `"testing"`), `protected_branches` (always including `production_branch`, `testing_branch`, `"master"`, `"main"`), `allowed_paths`, `forbidden_paths`, `vault_token_ref`, `languages`, `verification_profile`, and optional development-server metadata (`dev_server_base_url` e.g. `https://demo.<producto>.grupomasconsultores.cl`, `dev_git_pull_path` default `"/gitPull"`, `dev_git_pull_mode` `"auto_http" | "manual_assisted"`, `dev_auth_secret_ref`, and `frontend_review_config` with `frontend_file_globs` and `review_routes`).
- **FR-002**: System MUST enforce `forbidden_paths` precedence over `allowed_paths` and reject plaintext credentials inside repository URLs or registration payloads fail-closed.
- **FR-003**: System MUST provide a unified `SecretVaultService` supporting both external Vault backends (`VaultSecretProvider` / AWS Secrets Manager interface) and a stdlib/encrypted-at-rest local Vault backend (`EncryptedSqliteVaultBackend`, exported with alias `EncryptedLocalVaultBackend`, requiring external master key), never persisting plaintext secrets in application databases and never returning raw secret values in API read/list responses or audit logs.
- **FR-004**: System MUST implement `GitWorkspaceManager` to clone/fetch registered repositories into ephemeral isolated workspaces using in-memory credential injection (never persisting tokens to `.git/config`), create feature branches with flexible user/run-chosen names (strictly blocking protected branches and unsafe ref characters), run `repository-mapper` statically without executing target repo code, and guarantee workspace cleanup.
- **FR-005**: System MUST implement `ChangeIntakeRouter` classifying inbound requests into `knowledge_query`, `mcp_operation`, or `product_code_change` and persisting `ProductChangeRequest` records with `request_id`, `trace_id`, `tenant_id`, `product_id`, `repo_id`, `requested_by`, `summary`, `target_branch_base` (default `testing`), optional `external_ticket_ref` (e.g., `mas-ticketera` / Jira key), and lifecycle state (`intake_queued`, `workspace_ready`, `workspace_error`, `in_progress`, `awaiting_pr_review`, `in_testing`, `promoted`, `rejected`, `cancelled`).
- **FR-006**: Every repository registration, policy/path edit, secret write/rotation/revocation, workspace creation, and change-intake event MUST emit an immutable, redacted, structured JSON audit log entry conforming to Constitution Principle VI (`v1.1.0`) with `trace_id`, `actor_id`, `role`, `tenant_id`, `product_id`, `action`, `resource_id`, `before_digest`/`after_digest`, `outcome`, and UTC timestamp.
- **FR-007**: System MUST isolate repository registrations, secret references, workspaces, and `ProductChangeRequest` queues strictly by `(tenant_id, product_id)` and RBAC (`operator` / `customer_admin` scoped to own tenant; `end_user` denied administrative mutations).

### Key Entities

- **ProductRepositoryRegistration**: Governed binding of a product/tenant to its Git repository, protected branches (`master`, `testing`), path boundaries (`allowed_paths` / `forbidden_paths`), Vault secret references, verification profile, and development server metadata (`demo.<producto>.grupomasconsultores.cl` + `/gitPull` + optional frontend review routes).
- **VaultSecretMetadata**: Non-sensitive metadata record (`secret_ref`, `tenant_id`, `product_id`, `provider`, `version`, `value_digest`, `status`, `rotated_by`, `created_at`, `updated_at`) representing an encrypted secret without exposing its plaintext value.
- **EphemeralGitWorkspace**: Isolated checkout descriptor binding `workspace_id`, `repo_id`, `base_branch`, `base_commit_sha`, `feature_branch`, `graph_id`, and lifecycle cleanup state.
- **ProductChangeRequest**: Structured, auditable customer/operator code-change intake record linking business intent, optional external ticket reference, repository scope, and lifecycle state.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of repository registrations reject plaintext secrets, insecure HTTP URLs in `production_mode`, and protected-branch (`master`, `main`, `testing`) write overrides fail-closed.
- **SC-002**: 100% of secrets written through `SecretVaultService` are stored encrypted at rest with 0 plaintext occurrences in SQLite/disk files, API responses, or audit logs, and cross-tenant access attempts are blocked 100% of the time.
- **SC-003**: `GitWorkspaceManager` prepares isolated feature-branch checkouts and produces valid `repository-mapper` `ApplicationGraph` artifacts with exact `base_commit_sha` provenance, 0 tokens persisted in `.git/config`, and 100% workspace cleanup upon completion or error.
- **SC-004**: `ChangeIntakeRouter` achieves `>= 95%` routing accuracy on the representative intake evaluation dataset (distinguishing `knowledge_query`, `mcp_operation`, and `product_code_change`) and emits complete structured audit logs correlated by `trace_id` for 100% of state transitions.

## Assumptions

- Builds directly on `001`–`008` (`repository-mapper`, `VaultSecretProvider`, `McpGatewayService`, `AuditEvent` redaction, and `Constitution v1.1.0`).
- MAS-Consultores repositories use `master` as production branch, `testing` as isolated development/testing branch, and arbitrary valid Git names for feature branches.
- Automated offline CI tests use local bare Git repositories and deterministic test doubles so the test suite remains 100% offline and zero-flakiness while production/staging connects to real GitHub repositories over HTTPS.

## Out of Scope for This Release

- Generating or applying actual code patches and running product test suites (covered in `010-governed-code-change-engine-and-sandbox-ci`).
- Opening GitHub Pull Requests, checking remote CI checks, and promoting `testing → master` (covered in `011-github-pr-governance-and-testing-promotion`).
- Full browser-based SPA configuration console (covered in `012-web-application-and-config-console`).
