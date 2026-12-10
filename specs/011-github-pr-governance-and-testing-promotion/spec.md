# Feature Specification: GitHub PR Governance, Dev-Server `/gitPull` Verification, `FrontReviewer` & Production Promotion

**Feature Branch**: `011-github-pr-governance-and-testing-promotion`

**Created**: 2026-12-09

**Status**: Draft

**Input**: User description: "Publicación gobernada de ramas de feature en GitHub (nunca push directo a `master` ni `testing`), despliegue directo de la feature en el servidor de desarrollo existente del producto (`demo.<producto>.grupomasconsultores.cl/gitPull`), verificación automática HTTP/API + un agente `FrontReviewer` visual/frontend (cuando el cambio toca interfaz/vistas) sobre ese mismo servidor de desarrollo, apertura/merge de PR `feature → testing`, promoción gobernada `testing → master` con control 4-eyes y protección anti-TOCTOU (`expected_head_sha`), rollback vía `git revert` y auditoría estructurada."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Push gobernado de rama de feature y despliegue directo en el servidor de desarrollo (`demo.<producto>.grupomasconsultores.cl/gitPull`) (Priority: P1)

Como equipo de ingeniería y operaciones, quiero que cuando una `CodeChangeRevision` (`010`) apruebe el Nivel 1 (y Nivel 2 si el producto lo activó), AgentLab haga `git push` exclusivamente a la rama de feature en GitHub (con nombre libre válido, nunca sobre `master`, `main` ni `testing`) usando el token del Vault (`009`), y permita cargar esa misma rama de feature directamente en nuestro servidor de desarrollo existente (`demo.<producto>.grupomasconsultores.cl/gitPull`) —ya sea automáticamente vía adaptador HTTP autenticado (`auto_http`) o entregando el enlace directo y nombre de rama para selección en un clic (`manual_assisted`)— sin necesidad de levantar infraestructura adicional.

**Why this priority**: Se adapta 100% a cómo trabaja hoy el equipo (un servidor de desarrollo real por producto con `/gitPull`), evitando costos y complejidad de levantar entornos paralelos antes de validar en desarrollo.

**Independent Test**: Ejecutar `DevServerDeploymentService` sobre una `CodeChangeRevision` aprobada en `010` usando: (a) `DevServerGitPullAdapter` (`auto_http`) contra un doble HTTP local de `/gitPull` verificando envío de rama + credenciales Vault + allowlist de host (`EgressPolicyGuard`), (b) modo `manual_assisted` devolviendo la URL de `/gitPull` y registrando la confirmación humana del despliegue, y (c) rechazo *fail-closed* si alguien intenta hacer push directo sobre `master`, `main` o `testing`.

**Acceptance Scenarios**:

1. **Given** una `CodeChangeRevision` en estado `ready_for_pr` sobre una rama de feature válida (ej. `feat-reporte-columna-rut`) y un producto configurado con `dev_server_base_url="https://demo.masclientadmin.grupomasconsultores.cl"` y `dev_git_pull_path="/gitPull"`, **When** se ejecuta el push y despliegue a desarrollo, **Then** AgentLab sube solo la rama de feature a GitHub, invoca `/gitPull` en modo `auto_http` (o presenta el enlace directo en modo `manual_assisted`), confirma la rama cargada y registra un `DevServerDeploymentRecord` auditado con `trace_id`.
2. **Given** una revisión fallida en `010` o un intento de push directo a `testing`, `master` o `main`, **When** se solicita publicar, **Then** el sistema rechaza la operación *fail-closed* sin ejecutar push ni invocar `/gitPull`, emitiendo el evento de auditoría correspondiente.

---

### User Story 2 - Verificación funcional en el servidor de desarrollo y Agente `FrontReviewer` visual (cuando aplica) (Priority: P1)

Como desarrollador y responsable de producto, quiero que una vez cargada la rama de feature en `demo.<producto>.grupomasconsultores.cl/`, AgentLab ejecute automáticamente la verificación en vivo sobre ese servidor de desarrollo:
- **Verificación funcional/backend (Nivel 3)**: sondas HTTP/salud no destructivas (cero errores PHP/5xx) y validación de contrato API o `wsfunction` de solo lectura (ej. comprobar que la nueva columna o campo esperado aparece realmente en la respuesta del reporte en desarrollo).
- **Agente `FrontReviewer` (solo cuando el cambio toca frontend/UI o se solicita explícitamente)**: cuando el `git diff` modifica vistas, plantillas o assets visuales (`.tsx`, `.jsx`, `.js`, `.css`, `.html`, `.mustache`, `.ctp`, vistas `.php`), un runner de navegador headless (`FrontendCapturePort`) abre las rutas configuradas en `demo.<producto>.grupomasconsultores.cl/` (viewport escritorio y opcional móvil), captura **errores de consola JS**, **requests HTTP 4xx/5xx**, verificaciones básicas de DOM/overflow y **capturas de pantalla (screenshots)**; luego el agente multimodal **`FrontReviewer`** evalúa visualmente si el cambio solicitado se ve bien, sin solapamientos ni elementos rotos, emitiendo un `FrontReviewReport` (`approved`, `changes_requested`, `failed`) que se adjunta al PR y a la consola web. En cambios solo de backend, `FrontReviewer` se omite limpiamente (`skipped_not_applicable`) sin consumir tiempo ni tokens.

**Why this priority**: Permite validar automáticamente tanto la lógica/API como el aspecto visual real del frontend directamente en el servidor de desarrollo antes de molestar a un humano o hacer merge a `testing`.

**Independent Test**: Ejecutar `DevServerVerifier` + `FrontReviewerAgent` con dobles deterministas offline en tres casos: (1) cambio solo backend PHP (`classes/service.php`) → corre sondas HTTP/API y `FrontReviewer` queda en `skipped_not_applicable`; (2) cambio frontend con tabla rota o error de consola JS (`TypeError`) o HTTP 500 en asset → `FrontReviewer` detecta el defecto, guarda la captura y marca `changes_requested` / `failed` bloqueando el merge a `testing`; (3) cambio frontend sano con la nueva columna renderizada → `FrontReviewer` aprueba (`approved`) adjuntando las capturas redactadas y resumen visual al reporte.

**Acceptance Scenarios**:

1. **Given** una feature cargada en `demo.<producto>.grupomasconsultores.cl/` cuyo `git diff` modifica una vista/componente de frontend (`.tsx`, `.mustache`, `.css`, vista `.php`), **When** corre la verificación en desarrollo, **Then** se ejecutan las sondas HTTP/API y se activa el agente `FrontReviewer`, que captura consola JS, red 4xx/5xx, DOM y screenshots en `demo.<producto>.grupomasconsultores.cl/`, evalúa la calidad visual contra el pedido original y persiste un `FrontReviewReport` inmutable con veredicto y capturas enlazadas al `trace_id`.
2. **Given** una feature que falla una sonda HTTP/API (`500` o campo faltante) o donde `FrontReviewer` detecta errores críticos de consola JS, assets rotos o layout defectuoso, **When** se evalúa la aptitud para mergear a `testing`, **Then** el sistema bloquea el avance automático, muestra las capturas y hallazgos al usuario/desarrollador (o los devuelve al ciclo acotado de corrección de `010`), y registra la evidencia completa en auditoría.
3. **Given** una feature estrictamente de backend que no toca ningún archivo de `frontend_file_globs` ni pide revisión visual explícita, **When** corre la verificación en desarrollo, **Then** se ejecutan las sondas HTTP/API y `FrontReviewer` registra `status="skipped_not_applicable"` sin abrir navegador ni invocar LLM visual.

---

### User Story 3 - Pull Request `feature → testing` y promoción gobernada `testing → master` con 4-eyes y anti-TOCTOU (`expected_head_sha`) (Priority: P1)

Como responsable de producción y seguridad, quiero que una vez validada la feature en el servidor de desarrollo (verificación funcional + `FrontReviewer` si aplica + revisión humana en `demo.*`), AgentLab abra y gestione el Pull Request **`feature → testing`** con todo el manifiesto forense (diff digest, pruebas Nivel 1/2/3, veredicto y capturas de `FrontReviewer`, costo USD), y que el paso final a producción (**`testing → master`**) exija una compuerta estricta (`PromotionGateService`) con: (1) checks de CI/verificación en verde, (2) aprobación humana con regla **4-eyes** (quien aprueba `master` no puede ser el solicitante), y (3) verificación **anti-TOCTOU `expected_head_sha`** (si entra cualquier commit nuevo tras la aprobación, la aprobación se invalida automáticamente).

**Why this priority**: Mantiene la disciplina de sus ramas `feature → testing → master`, asegurando que ningún código llegue a producción sin evidencia real, doble control humano y garantía sobre el commit exacto revisado.

**Independent Test**: Probar 4 escenarios sobre `PromotionGateService`: (1) creación de PR `feature → testing` incluyendo el resumen de `FrontReviewer` y evidencia completa con cero secretos, (2) intento de auto-aprobación en `testing → master` → rechazado `403`, (3) cambio de `head_sha` después de aprobar (`expected_head_sha` mismatch) → bloqueado `409` con invalidación de aprobación, y (4) cumplimiento íntegro de todas las condiciones → merge controlado a `master` con registro de auditoría completo.

**Acceptance Scenarios**:

1. **Given** un PR `testing → master` con verificación en desarrollo y `FrontReviewer` (si aplica) aprobados para el mismo commit, **When** un `approver` distinto al solicitante ejecuta `approve_and_promote(pr_id, expected_head_sha=...)`, **Then** el sistema valida coincidencia exacta de `head_sha` en GitHub, ejecuta el merge controlado hacia `master` y registra la `PromotionDecision` con auditoría completa.
2. **Given** un nuevo commit empujado entre la revisión humana y la ejecución del merge a `master`, **When** se intenta completar la promoción, **Then** el chequeo `expected_head_sha` detecta la divergencia, invalida la aprobación previa y bloquea el merge *fail-closed*.

---

### User Story 4 - Rollback gobernado (`git revert` PR) y notificaciones bidireccionales al canal solicitante (Priority: P2)

Como operador o responsable técnico, quiero poder disparar desde AgentLab un rollback seguro mediante un PR de `git revert <merge_commit_sha>` (sobre `testing` o `master`, nunca `git push --force`) ante cualquier anomalía post-despliegue, y mantener notificado al canal de origen (`mas-ticketera`, Slack o chat web) en cada transición de estado (`dev_deployed`, `front_reviewed`, `pr_opened`, `merged_to_testing`, `promoted_to_master`, `rolled_back`).

**Why this priority**: Garantiza reversibilidad segura sin reescribir historial Git y mantiene trazabilidad de cara al cliente o solicitante interno.

**Independent Test**: Invocar `PullRequestGovernanceService.create_rollback_pr(target_branch="master", merge_commit_sha=...)` y verificar que crea una rama limpia con `git revert --no-edit`, abre el PR etiquetado `rollback` sin `force-push`, y emite notificaciones redactadas al canal solicitante.

**Acceptance Scenarios**:

1. **Given** un PR mergeado en `testing` o `master` con regresión operativa, **When** un operador autorizado dispara rollback con motivo obligatorio, **Then** el sistema crea una rama con `git revert`, abre el `RollbackPullRequest` vinculado al `trace_id` original y notifica al canal operativo sin usar `push --force`.
2. **Given** una transición de estado de una solicitud originada en `mas-ticketera`, Slack o chat web, **When** cambia de estado, **Then** el despachador envía una actualización redactada con enlace al servidor de desarrollo / PR y resumen de verificación (incluyendo veredicto `FrontReviewer` si aplicó).

---

### Edge Cases

- El token de GitHub o la credencial de `/gitPull` en Vault expiran (`401`/`403`): el adaptador falla limpiamente sin exponer secretos en logs ni mensajes y emite alerta de auditoría accionable.
- La ruta de frontend en `demo.<producto>.grupomasconsultores.cl/` requiere login de usuario de prueba para renderizarse: `FrontendCapturePort` usa una cuenta de prueba dedicada almacenada en Vault (`dev_test_user_secret_ref`) sin usar credenciales productivas; si falla el login o hay timeout de carga, `FrontReviewer` marca `capture_error` en lugar de aprobar en silencio.
- El proveedor LLM configurado no tiene capacidad multimodal/visión habilitada: `FrontReviewer` degrada explícitamente a análisis determinista (consola JS, red 4xx/5xx, DOM y presencia de selectores/textos esperados) + adjunta los screenshots para revisión visual humana, marcando `vision_mode="dom_only_fallback"` sin simular una revisión visual inexistente.
- La URL del servidor de desarrollo configurada apunta a una IP privada no autorizada o metadata cloud (`169.254.169.254`): `EgressPolicyGuard` (`007`) bloquea `/gitPull`, las sondas HTTP y el navegador de `FrontReviewer` antes de abrir conexión.
- Existe un conflicto de merge (`mergeable=false`) o intento de reutilizar una aprobación de `testing` para `master`: bloqueado *fail-closed* exigiendo resolución o nueva decisión ligada a `(target_branch="master", expected_head_sha)`.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST provide `GitHubPullRequestAdapter` (behind `GitHostingPort`) using Vault-managed credentials (`009`) to push exclusively feature branches and create/inspect/merge Pull Requests (`feature → testing`, `testing → master`), strictly forbidding direct pushes or `force-push` to protected branches (`master`, `main`, `testing`).
- **FR-002**: System MUST provide `DevServerDeploymentService` behind `DevServerGitPullPort` to load the pushed feature branch directly onto the product's configured development server (`demo.<producto>.grupomasconsultores.cl/gitPull`) supporting both `auto_http` (authenticated request via Vault credentials + allowlisted host) and `manual_assisted` (direct `/gitPull` link + explicit confirmation) without requiring separate ephemeral preview infrastructure.
- **FR-003**: System MUST provide `DevServerVerifier` to execute non-destructive, read-only functional probes (HTTP health, absence of 5xx/PHP errors, API / Moodle `wsfunction` contract assertions) against the development server enforcing `EgressPolicyGuard` (`007`).
- **FR-004**: System MUST implement a conditional **`FrontReviewerAgent`** behind `FrontendCapturePort` that activates automatically whenever a `CodeChangeRevision` touches files matching `frontend_file_globs` (e.g. `.tsx`, `.jsx`, `.js`, `.css`, `.html`, `.mustache`, `.ctp`, view `.php`) or when explicitly requested, and cleanly records `skipped_not_applicable` for backend-only changes. When active, it MUST capture desktop (and optional mobile) screenshots, browser JS console errors, failed HTTP 4xx/5xx requests, and DOM/layout assertions on the development server, evaluate visual fidelity against the original change request via multimodal LLM (with explicit `dom_only_fallback` if vision is unavailable), persist redacted screenshot artifacts correlated by `trace_id`, and fail-closed on critical JS/HTTP/layout defects.
- **FR-005**: Every Pull Request opened by AgentLab MUST include a structured governance manifest in its body containing `request_id`, `trace_id`, `base_commit_sha`, `diff_digest` (SHA-256), Tier 1/2/3 verification summaries, `FrontReviewer` verdict and artifact references (when applicable), security review verdicts, and `total_cost_usd`, with zero raw secrets or PII.
- **FR-006**: System MUST implement `PromotionGateService` enforcing a fail-closed production gate for `testing → master` requiring: (a) green verification/CI checks (including `FrontReviewer` `approved` or `skipped_not_applicable`), (b) explicit human approval with 4-eyes separation (`approver_id != requester_id` and `approver_id != author_id`), and (c) exact anti-TOCTOU `expected_head_sha` validation against the live PR head immediately before merge.
- **FR-007**: System MUST support governed rollbacks exclusively via non-destructive `git revert` Pull Requests (`RollbackPullRequest`) and redacted lifecycle notifications (`ChangeNotificationDispatcher`) to `mas-ticketera`, Slack, or Web Console.
- **FR-008**: Every branch push, `/gitPull` deployment, dev-server probe, `FrontReviewer` capture/verdict, PR creation, approval/rejection, TOCTOU invalidation, `master` merge, and rollback MUST emit immutable, redacted structured JSON audit logs correlated by `trace_id` per Constitution `v1.1.0`.

### Key Entities

- **DevServerDeploymentRecord**: Record of loading a feature branch onto the product's development server (`deployment_id`, `request_id`, `revision_id`, `dev_server_base_url`, `feature_branch`, `mode`, `deployed_commit_sha`, `status`, `executed_at`).
- **FrontReviewReport**: Structured output of `FrontReviewerAgent` (`front_review_id`, `request_id`, `revision_id`, `trace_id`, `status` (`approved` | `changes_requested` | `failed` | `skipped_not_applicable` | `capture_error`), `vision_mode`, `routes_checked[]`, `console_errors[]`, `failed_network_requests[]`, `layout_findings[]`, `screenshot_artifacts[]`, `summary`, `cost_usd`).
- **PullRequestRecord**: Governance tracking record (`pr_record_id`, `request_id`, `revision_id`, `trace_id`, `repository_id`, `source_branch`, `target_branch`, `pr_number`, `pr_url`, `head_sha`, `merge_commit_sha`, `ci_status`, `front_review_id`, `status`).
- **PromotionDecision**: Auditable 4-eyes decision record (`decision_id`, `pr_record_id`, `target_branch`, `approver_id`, `expected_head_sha`, `outcome`, `rationale`, `invalidated_reason`, `decided_at`).
- **RollbackPullRequest**: Non-destructive reversion PR record (`rollback_id`, `original_pr_record_id`, `target_branch`, `reverted_commit_sha`, `pr_number`, `pr_url`, `requested_by`, `reason`).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of direct push or `force-push` attempts against `master`, `main`, or `testing` are blocked fail-closed before any Git network command executes.
- **SC-002**: Feature deployment onto the configured development server (`/gitPull` in `auto_http` or `manual_assisted` mode) and functional HTTP/API verification succeed deterministically while blocking SSRF/unlisted hosts 100% of the time.
- **SC-003**: `FrontReviewerAgent` automatically triggers on 100% of frontend-touching diffs (capturing screenshots, JS console errors, 4xx/5xx assets, and visual findings), cleanly marks `skipped_not_applicable` on 100% of backend-only diffs, and blocks promotion 100% of the time when critical JS errors, broken assets, or visual failures are injected.
- **SC-004**: 100% of `testing → master` promotion attempts that violate 4-eyes separation, lack passing dev-server/`FrontReviewer` verdicts, or suffer a post-approval `head_sha` change (TOCTOU) are rejected fail-closed with structured audit logs.
- **SC-005**: Governed rollback generates a clean `git revert` Pull Request linked to the original `trace_id` (`0` force-pushes) and dispatches redacted lifecycle notifications to the origin channel.

## Assumptions

- Depends on `009-git-repo-registry-and-change-intake` (registered repos with `dev_server_base_url`, `/gitPull`, `frontend_review_config`, and Vault credentials) and `010-governed-code-change-engine-and-sandbox-ci` (`CodeChangeRevision`).
- Uses the product's existing development server (`demo.<producto>.grupomasconsultores.cl/`) directly — no dedicated preview cluster or extra database dumps are required.
- Offline CI validates GitHub API interactions, `/gitPull` HTTP calls, `DevServerVerifier` probes, `FrontReviewerAgent` (via deterministic `FrontendCapturePort` fixture doubles with synthetic screenshots/console logs), TOCTOU races, and rollback PRs without external network calls.

## Out of Scope for This Release

- Visual web interface for viewing `FrontReviewer` screenshots, diffs, and clicking Approve/Rollback buttons (covered in `012-web-application-and-config-console`).
- Provisioning separate ephemeral Kubernetes/Traefik preview clusters per PR (explicitly deferred in favor of the existing development server).
