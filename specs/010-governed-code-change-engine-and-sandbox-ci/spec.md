# Feature Specification: Governed Code-Change Engine & Multi-Tier Local/CI Verification

**Feature Branch**: `010-governed-code-change-engine-and-sandbox-ci`

**Created**: 2026-12-09

**Status**: Draft

**Input**: User description: "Motor multi-agente gobernado para planificar y generar cambios de código reales y tests sobre un repositorio de producto en una rama de feature aislada, ejecutando validación rápida de sintaxis, guardias de seguridad sobre el `git diff` y pruebas unitarias acotadas (Nivel 1), con soporte opcional de CI/Docker local (Nivel 2) antes de desplegar y validar directamente en el servidor de desarrollo del producto (`011`)."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Planificación y generación acotada de parches reales (`git diff`) + tests en rama de feature (Priority: P1)

Como equipo de ingeniería y operaciones, quiero que a partir de un `ProductChangeRequest` (`009`) y el `ApplicationGraph` del repositorio (por ejemplo agregar una columna nueva a un reporte en `masclientadmin` o un filtro en `mas-ticketera`), el motor multi-agente planifique los archivos exactos a modificar dentro de `allowed_paths`, aplique parches estructurados sobre el workspace efímero en la rama de feature, agregue o actualice pruebas unitarias del producto y respete presupuestos estrictos de archivos, líneas modificadas y gasto USD (`max_cost_usd`).

**Why this priority**: Es el núcleo de valor del Escenario 2: transformar un requerimiento real de cliente en un parche concreto, auditable y con pruebas propias dentro del repositorio del producto.

**Independent Test**: Ejecutar `CodeChangeEngine` sobre un repositorio fixture con código PHP/Python/TS y una solicitud de cambio acotada; verificar que produce un `CodeChangeRevision` con `unified_diff` real aplicable con `git apply --check`, archivos únicamente dentro de `allowed_paths`, tests agregados/actualizados, `diff_digest` SHA-256 y telemetría de costo/latencia por rol LLM.

**Acceptance Scenarios**:

1. **Given** un `ProductChangeRequest` en estado `workspace_ready` con `allowed_paths` definidos y un presupuesto `max_cost_usd`, **When** el motor ejecuta la fase de planificación y generación de parches vía LiteLLM, **Then** aplica cambios exclusivamente sobre archivos permitidos en la rama de feature, genera o actualiza pruebas unitarias y produce un `unified_diff` íntegro con `diff_digest` SHA-256.
2. **Given** un parche propuesto por el modelo que excede el límite máximo de archivos/líneas (`max_changed_files`, `max_changed_lines`), toca una ruta en `forbidden_paths` o supera `max_cost_usd`, **When** el motor evalúa las guardas antes de continuar, **Then** revierte los cambios en el workspace efímero, bloquea la revisión y escala o solicita corrección dentro del presupuesto permitido.

---

### User Story 2 - Verificación rápida previa al servidor de desarrollo (Nivel 1 obligatorio + Nivel 2 CI/Docker opcional) (Priority: P1)

Como arquitecto y desarrollador que operará AgentLab como aplicación web remota validando los cambios directamente en el servidor de desarrollo existente (`demo.<producto>.grupomasconsultores.cl/`), quiero que antes de hacer push de la rama de feature el motor ejecute verificaciones livianas detrás de un puerto uniforme `VerificationRunnerPort`:
- **Nivel 1 — Verificación rápida en sandbox efímero (siempre corre, `< 2 min`)**: lint y chequeo de sintaxis nativo (`php -l`, `tsc --noEmit`, `python -m py_compile`), guardias de seguridad estáticas sobre el `git diff` y pruebas unitarias acotadas del módulo modificado (si existen) sin requerir infraestructura extra, BD productiva ni red externa.
- **Nivel 2 — Integración CI/Docker opcional (`none` por defecto, o `local_docker_compose` / `github_actions_ci`)**: los productos que ya tienen pruebas de integración automatizadas (ej. `mas-ticketera` en GitHub Actions o Docker local) pueden activarlas como compuerta adicional; los productos que validan directamente en su servidor de desarrollo (`masclientadmin`, `SgdEmin`) dejan `tier2_runner="none"` y pasan directo al despliegue y verificación en vivo (`011`) sin requerir infraestructura adicional.

**Why this priority**: Evita errores obvios de sintaxis o seguridad antes de tocar el servidor de desarrollo y mantiene cero sobrecosto de infraestructura para proyectos que prueban directamente en `demo.<producto>.grupomasconsultores.cl/`.

**Independent Test**: Ejecutar `VerificationOrchestrator` sobre una revisión de cambio usando (a) un runner Nivel 1 de sintaxis + tests unitarios en subproceso aislado (sin red, con timeout), (b) configuración `tier2_runner="none"` (paso limpio directo a `ready_for_pr`), y (c) adaptadores opcionales `DockerComposeRunner` y `GitHubActionsVerificationAdapter` (con dobles offline en CI); verificar que cualquier fallo en Nivel 1 o en un Nivel 2 habilitado impide avanzar y registra el reporte completo con logs redactados.

**Acceptance Scenarios**:

1. **Given** un parche válido en rama de feature con perfil `php_unit_and_lint` o `python_pytest` y `tier2_runner="none"`, **When** corre el Nivel 1 de verificación en sandbox aislado sin red ni secretos productivos, **Then** ejecuta el chequeo de sintaxis y los tests unitarios acotados dentro del timeout configurado y devuelve un `VerificationReport` estructurado (`passed`, `failed_tests`, `duration_ms`, `redacted_log_excerpt`) habilitando el push hacia el servidor de desarrollo (`011`).
2. **Given** un producto que opcionalmente habilita `tier2_runner="github_actions_ci"` o `tier2_runner="local_docker_compose"`, **When** Nivel 1 pasa, **Then** el orquestador delega Nivel 2 al adaptador configurado bloqueando el avance si Nivel 2 falla o expira.

---

### User Story 3 - Guardias deterministas de `git diff`, revisores LLM de seguridad/optimización y bucle acotado de autorreparación (Priority: P1)

Como responsable de seguridad y líder técnico, quiero que cada revisión de parche pase primero por guardias deterministas obligatorias (`DiffScopeGuard`) y luego por revisores LLM (`SecurityReviewer`, `OptimizationReviewer`), permitiendo un máximo acotado de iteraciones de autorreparación (`max_iterations`, por defecto `2`) si falla un test unitario o un hallazgo corregible, y escalando limpiamente a un humano si el fallo persiste o es de severidad crítica no remediada.

**Why this priority**: Garantiza que un parche generado nunca llegue a Pull Request con secretos hardcodeados, inyección SQL, ejecución de shell (`exec`/`shell_exec`/`eval`), modificaciones fuera de alcance ni eliminación silenciosa de pruebas existentes.

**Independent Test**: Inyectar cuatro defectos deliberados en parches de prueba: (1) archivo fuera de `allowed_paths`, (2) consulta SQL concatenada o `shell_exec(...)` en PHP, (3) secreto hardcodeado (`sk-...`), y (4) borrado de un archivo de test existente; comprobar que `DiffScopeGuard` bloquea el 100% de los casos *fail-closed* antes de la revisión LLM o del PR, y probar un test unitario inicialmente fallido que el bucle acotado corrige en la iteración 2 llegando a `ready_for_pr`.

**Acceptance Scenarios**:

1. **Given** un parche con una vulnerabilidad estática (`shell_exec`, SQL sin parametrizar, secreto literal) o que modifica un archivo en `forbidden_paths` o borra tests existentes, **When** se ejecuta `DiffScopeGuard`, **Then** bloquea la revisión con hallazgos `critical` trazables a archivo y línea, impidiendo avanzar a PR.
2. **Given** un parche cuya iteración 1 falla un test unitario no crítico en Nivel 1, **When** el motor ejecuta la iteración 2 pasando el resumen redactado del error al generador dentro del presupuesto `max_cost_usd`, **Then** corrige el parche, vuelve a correr Nivel 1 + revisores y solo transiciona a `ready_for_pr` cuando todas las compuertas obligatorias aprueban.

---

### Edge Cases

- El LLM genera un parche con contexto desactualizado que no aplica limpiamente (`git apply` falla): el motor captura el error sin corromper el workspace, intenta una regeneración acotada con el archivo actual exacto y escala a `needs_human_intervention` si falla de nuevo.
- Un test del producto se queda colgado en un bucle infinito o intenta abrir conexiones salientes a producción/internet: el sandbox aplica timeout estricto (`timeout_seconds`) y aislamiento de red/entorno, terminando el proceso limpiamente y marcando la verificación como `timed_out`.
- Un cambio requerido involucra migraciones destructivas de base de datos (`DROP TABLE`, `TRUNCATE`, `DELETE` sin `WHERE`): `DiffScopeGuard` clasifica el cambio como `high_risk_migration` bloqueando la automatización y exigiendo revisión manual de DBA/arquitecto antes de cualquier PR.
- La corrida se acerca a `max_cost_usd` durante una iteración de autorreparación: el motor detiene nuevas llamadas LLM antes de superar el techo, conserva los artefactos parciales y transiciona a `budget_exhausted`.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST implement a `CodeChangeEngine` extending the governed multi-agent Control Plane (`003`) to plan and apply bounded patches (`unified_diff`) plus unit tests inside an isolated feature-branch workspace (`009`), strictly enforcing `max_changed_files`, `max_changed_lines`, and `max_cost_usd`.
- **FR-002**: System MUST enforce `DiffScopeGuard` deterministically on every generated `git diff`, blocking fail-closed: (a) edits outside `allowed_paths` or matching `forbidden_paths`, (b) hardcoded secrets/credentials, (c) unsafe sinks (`eval`, `exec`, `shell_exec`, `system`, `passthru`, `subprocess(..., shell=True)`, raw interpolated SQL), (d) destructive DDL (`DROP TABLE`, `TRUNCATE`), and (e) deletion of existing test files without explicit policy override.
- **FR-003**: System MUST define a transport-neutral `VerificationRunnerPort` supporting declarative per-product `VerificationProfile`s: mandatory Tier 1 (fast syntax/lint + isolated targeted unit tests with strict timeout and zero production secrets) and optional Tier 2 (`none` by default for products verified directly on the development server in `011`, or `local_docker_compose` / `github_actions_ci` when configured).
- **FR-004**: System MUST run mandatory `SecurityReviewer` and `OptimizationReviewer` evaluations over the real `git diff` and `VerificationReport` results, allowing at most `max_iterations` bounded self-repair loops before escalating cleanly to `needs_human_intervention` or `budget_exhausted`.
- **FR-005**: System MUST persist immutable `CodeChangeRevision` records containing `revision_number`, `base_commit_sha`, `diff_digest` (SHA-256), `unified_diff`, `changed_files`, `verification_reports` (Tier 1 & Tier 2), `review_reports`, `llm_telemetry`, and `total_cost_usd`.
- **FR-006**: Every generation step, sandbox execution, security/optimization review, self-repair iteration, and escalation MUST emit structured, redacted JSON audit logs correlated by `trace_id` per Constitution `v1.1.0`.

### Key Entities

- **VerificationProfile**: Declarative test execution specification per product defining Tier 1 commands (syntax/lint/unit), Tier 2 mode (`none`, `local_docker_compose`, `github_actions_ci`), container image or compose files, timeouts, and required pass criteria.
- **CodeChangeRevision**: Immutable candidate patch bundle (`revision_id`, `request_id`, `base_commit_sha`, `diff_digest`, `unified_diff`, `changed_files`, `diff_guard`, `tier1_report`, `tier2_report`, `review_reports`, `llm_telemetry`, `total_cost_usd`, `status`).
- **VerificationReport**: Structured output of Tier 1 or Tier 2 execution (`tier`, `runner_kind`, `status`, `exit_code`, `passed_count`, `failed_count`, `duration_ms`, `redacted_log_excerpt`).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of deliberately injected out-of-scope edits, hardcoded secrets, unsafe PHP/Python/JS sinks, destructive DDL, and unauthorized test deletions are blocked deterministically by `DiffScopeGuard` before PR readiness.
- **SC-002**: Tier 1 syntax + isolated unit verification executes cleanly within configured timeouts (`<= 120s`) with zero network/production-secret exposure, and Tier 2 delegation (`local_docker_compose` and `github_actions_ci` adapters) blocks `ready_for_pr` 100% of the time on integration failure or timeout.
- **SC-003**: Bounded self-repair recovers from a controlled unit-test failure within `<= max_iterations` without exceeding `max_cost_usd`, while unresolvable defects escalate deterministically with complete redacted diagnostics.
- **SC-004**: 100% of generated revisions carry verifiable SHA-256 `diff_digest`, `base_commit_sha`, per-role LLM cost/latency telemetry, and structured `trace_id` audit logs.

## Assumptions

- Depends on `009-git-repo-registry-and-change-intake` for registered repositories, Vault credentials, ephemeral feature-branch workspaces, and `ProductChangeRequest` records.
- Uses existing `ResilientLLMClient` and LiteLLM gateway configured in `003`/`008`.
- Offline CI runs deterministic verification doubles and real local subprocess Tier 1 checks (`python -m unittest` / `php -l` when available) without requiring external GitHub API calls or live MySQL instances.

## Out of Scope for This Release

- Pushing branches to GitHub, opening Pull Requests, deploying to `testing`, running live post-deploy checks on `testing`, and promoting `testing → master` (covered in `011-github-pr-governance-and-testing-promotion`).
- Browser-based visual diff viewer and configuration SPA (covered in `012-web-application-and-config-console`).
