# Tareas: Errores claros, QR de TOTP y acciones directas en tablas (spec 026)

**Rama**: `026-ux-errors-actions` (base `origin/master` `a744f07`)
**Plan**: `specs/026-ux-errors-actions/plan.md`
**Spec**: `specs/026-ux-errors-actions/spec.md`
**Fecha**: 2026-12-23

## Registro de decisiones

- **2026-12-23 (Javier Gómez vía Haru)**: Aprobó `spec.md` con todos los defaults `D-1(a)..D-13(a)`, desviaciones `DV-1..DV-4` y alcance de baselines visuales (5 existentes + 4 nuevas; regeneración final en el PC de Javier).
- **Orden de dependencias**: `packages/contracts` → `apps/api` → `deploy/web-server.mjs` → `packages/ui` y compartidos → `apps/web` features → tests unitarios/integración/E2E/E2E CSP → baselines visuales (PC de Javier) → cierre y gates.

## Reglas de trabajo (todas las tareas)

- **Workspace**: todo desarrollo y pruebas corren en `/workspace/agentlab-026-ux-errors-actions`; las baselines visuales finales, commits, pushes, PRs y merges se hacen en el PC de Javier.
- **0 dependencias nuevas**: no agregar paquetes en `package.json` ni `pnpm-lock.yaml` (`check-new-deps` en verde).
- **CSP estricta (023)**: cero atributos de estilo inline en JSX/HTML, cero `<style>` propios sin nonce, cero `'unsafe-inline'`; posicionamiento dinámico solo vía CSSOM (`element.style.setProperty`).
- **Seguridad**: `.specify/memory/security-guidelines.md` manda ante conflictos; nunca devolver ni loguear tokens, secretos, salida de git, rutas internas, `Origin`, `Host` ni `CORS_ORIGIN`. Prohibido leer o tocar `.env*` o `.agentlab/`.
- **Calidad y trazabilidad**: respetar `no-magic-numbers`, prohibido `console.*` en `apps/api/src` y `apps/web/src`, citar cada criterio como `026 AC-XX` en el nombre del test o con `// covers: 026 AC-XX`, y marcar al menos el flujo principal con `@critical` en Playwright.
- **Commits**: NO hacer commit/push/PR en la box; al cerrar en el PC de Javier, agrupar toda la feature en **1 commit por feature completa**.

---

## Fase 0: Preparación

- [x] **T001** Verificar estado inicial en `/workspace/agentlab-026-ux-errors-actions` (rama `026-ux-errors-actions` basada en `a744f07`, `pnpm lint:fast` y `pnpm typecheck` en verde) y confirmar que no se modifican `.env*` ni `.agentlab/`.
  - **Cubre**: base limpia para FR-052 / 026 AC-29.
  - **Verificación**: `git branch --show-current && pnpm lint:fast && pnpm typecheck`.

---

## Fase 1: Contratos compartidos (`packages/contracts`)

- [x] **T010** Agregar `PROBLEM_CODES = ["origin_rejected", "csrf_rejected"] as const`, tipo `ProblemCode` y campo opcional `code` en `problemResponseSchema` dentro de `packages/contracts/src/problem/index.ts` (D-8(a)).
  - **Cubre**: FR-026, 026 AC-15.
  - **Verificación**: `pnpm --filter @agentlab/contracts build && pnpm typecheck`.

- [x] **T011** Ampliar `SCAN_DIAGNOSTIC_CODES` en `packages/contracts/src/scanner/index.ts` con `repo_auth_required`, `git_auth_failed`, `branch_not_found`, `repository_not_found`, `git_host_unreachable`, `clone_timeout` y `git_host_not_allowed`, manteniendo intacta la estructura de `ScanSnapshotView` y `diagnostics`.
  - **Cubre**: FR-017, FR-020, 026 AC-11.
  - **Verificación**: `pnpm --filter @agentlab/contracts build && pnpm typecheck`.

- [x] **T012** Regenerar y validar los artefactos de contrato OpenAPI / `api-snapshots` afectados por T010 y T011.
  - **Cubre**: FR-020, FR-026, FR-052, 026 AC-11, 026 AC-15, 026 AC-29.
  - **Verificación**: `node scripts/generate-openapi.mjs && pnpm openapi:check && node scripts/check-api-contract.mjs`.

---

## Fase 2: API (`apps/api`)

- [x] **T020** Propagar `code` (`origin_rejected` / `csrf_rejected`) en `apps/api/src/http/problem.ts` y `apps/api/src/http/problem.filter.ts` cuando `CsrfGuard` rechaza un 403 con `reason: "origin"` o `reason: "csrf"`, sin incluir `Origin`, `Host` ni `CORS_ORIGIN` y dejando intactos los 403 de permisos CASL y la auditoría `authz.access_denied`.
  - **Depende de**: T010.
  - **Cubre**: FR-026, 026 AC-15.
  - **Verificación**: `pnpm --filter @agentlab/api test -- http.spec.ts guards.spec.ts`.

- [x] **T021** Definir `GitCheckoutError` y la función pura `classifyGitCloneFailure` en `apps/api/src/modules/repo-scanner/repo-scanner.token.ts` (timeout, `branch_not_found`, `repo_auth_required`, `git_auth_failed`, `repository_not_found`, `git_host_unreachable`, `clone_failed` sobre salida `LC_ALL=C`, sin incluir stderr/tokens/rutas).
  - **Depende de**: T011.
  - **Cubre**: FR-017, FR-018, FR-020, 026 AC-11.
  - **Verificación**: `pnpm --filter @agentlab/api typecheck`.

- [x] **T022** Actualizar `assertPublicGitHost` en `apps/api/src/modules/repo-scanner/git-host-dns.token.ts` para lanzar `GitCheckoutError("git_host_not_allowed")` ante URL insegura, host privado o IP privada resuelta (preservando SSRF sin revelar existencia de hosts internos) y `GitCheckoutError("git_host_unreachable")` ante fallo DNS de host público permitido.
  - **Depende de**: T021.
  - **Cubre**: FR-017, FR-018, FR-024, 026 AC-11.
  - **Verificación**: `pnpm --filter @agentlab/api test -- git-host-dns.spec.ts`.

- [x] **T023** Actualizar `SystemGitCheckout` (`apps/api/src/modules/repo-scanner/git-checkout.service.ts`) y `RepoScannerService` (`apps/api/src/modules/repo-scanner/repo-scanner.service.ts`) para clasificar fallos de clonado con `classifyGitCloneFailure`, devolver `git_host_not_allowed` cuando `normalizedGitUrl` es `null`, y propagar `GitCheckoutError.code` sin registrar ni devolver salida de git, tokens ni rutas.
  - **Depende de**: T021, T022.
  - **Cubre**: FR-017, FR-018, FR-019, FR-020, FR-024, 026 AC-11.
  - **Verificación**: `pnpm --filter @agentlab/api test -- repo-scanner.spec.ts`.

- [x] **T024** Agregar/actualizar pruebas unitarias de API en `apps/api/src/modules/repo-scanner/repo-scanner.spec.ts`, `git-host-dns.spec.ts`, `apps/api/src/http/http.spec.ts` y `apps/api/src/modules/auth/guards.spec.ts` cubriendo todos los códigos de escaneo (incluidos `secret_unavailable` y `secret_host_mismatch`), ausencia de filtración de git/tokens/rutas y 403 `origin_rejected`/`csrf_rejected` sin `Origin`/`Host`.
  - **Depende de**: T020, T023.
  - **Cubre**: FR-017, FR-018, FR-019, FR-020, FR-024, FR-026, 026 AC-11, 026 AC-15.
  - **Verificación**: `pnpm --filter @agentlab/api test`.

---

## Fase 3: Servidor web y documentación (`deploy/web-server.mjs`, `README.md`)

- [x] **T030** Actualizar `deploy/web-server.mjs` para reenviar la cabecera `Host` original del navegador en `forwardedHeaders(req)` (D-7(a), sin alterar `X-Forwarded-For`, `TRUST_UPSTREAM_PROXY` ni la CSP estricta de 023).
  - **Cubre**: FR-025, 026 AC-14.
  - **Verificación**: `pnpm --filter @agentlab/web test -- web-server-csp.spec.ts`.

- [x] **T031** Agregar en `deploy/web-server.mjs` el registro de arranque con el `API_UPSTREAM` y una advertencia segura en `stderr` (sin valores sensibles de `Origin`, `Host` ni `CORS_ORIGIN`) cuando la API responda `403` `application/problem+json` con `code === "origin_rejected"`.
  - **Depende de**: T010, T030.
  - **Cubre**: FR-029, 026 AC-14, 026 AC-17.
  - **Verificación**: `pnpm --filter @agentlab/web test -- web-server-csp.spec.ts`.

- [x] **T032** Documentar en `README.md` la sección **"Servir la web con `deploy/web-server.mjs` en local"** (comando, `API_UPSTREAM`, diferencia con el proxy de Vite y cuándo hace falta `CORS_ORIGIN`).
  - **Depende de**: T030, T031.
  - **Cubre**: FR-029, 026 AC-17.
  - **Verificación**: revisión de `README.md` y test de 026 AC-17.

- [x] **T033** Ampliar pruebas del servidor web (`apps/web/src/web-server-csp.spec.ts` y/o `apps/web/e2e/proxy.spec.ts`) para verificar el reenvío de `Host` (login same-origin en `:8080` sin `CORS_ORIGIN` no devuelve 403), el log de arranque y la advertencia sin secretos ante 403 `origin_rejected`.
  - **Depende de**: T030, T031.
  - **Cubre**: FR-025, FR-029, 026 AC-14, 026 AC-17.
  - **Verificación**: `pnpm --filter @agentlab/web test -- web-server-csp.spec.ts`.

---

## Fase 4: Primitivos UI y componentes compartidos (`packages/ui`, `apps/web/src/icons`, `apps/web/src/shared`)

- [x] **T040** Agregar estilos de error por atributo `aria-[invalid=true]:border-danger aria-[invalid=true]:focus-visible:ring-danger` en `packages/ui/src/components/{input,textarea,native-select}.tsx` y verificar soporte de `role="alertdialog"` y ancho `confirm` en `packages/ui/src/components/dialog.tsx` (sin estilos inline ni dependencias nuevas).
  - **Cubre**: FR-008, FR-042, FR-052, 026 AC-05, 026 AC-23, 026 AC-29.
  - **Verificación**: `pnpm typecheck && node scripts/check-colors.mjs && node scripts/check-design-policy.mjs`.

- [x] **T041** Agregar al módulo central `apps/web/src/icons/index.ts` los íconos `rotate-cw`, `plug-zap`, `ban`, `trash-2`, `package-plus`, `scan-search`, `pencil`, `refresh-cw`, `eye` y `copy` desde `lucide-react/icons/*` y documentar la excepción DV-1 solo para acciones de fila.
  - **Cubre**: FR-033, FR-040, DV-1, 026 AC-18, 026 AC-19.
  - **Verificación**: `pnpm lint:fast && pnpm typecheck`.

- [x] **T042** Implementar el codificador QR propio en TypeScript (`apps/web/src/shared/lib/qr-encoder.ts`: modo byte UTF-8, nivel M, versiones 1–10, 8 máscaras ISO/IEC 18004, 0 dependencias) y el componente `apps/web/src/shared/components/totp-qr-code.tsx` (176×176 px, zona de silencio de 4 módulos, fondo blanco en claro y oscuro, `<svg role="img">` con `<rect>` + `<path>` sin estilos inline y fallback si excede capacidad).
  - **Cubre**: FR-001, FR-002, FR-006, FR-007, D-1(a), 026 AC-01, 026 AC-04, 026 AC-28.
  - **Verificación**: `pnpm --filter @agentlab/web test -- qr-encoder.spec.ts`.

- [x] **T043** Implementar `apps/web/src/shared/components/field-shell.tsx` (`FieldShell`, `FieldError`, enlace automático de `aria-describedby` con ayuda + error) y actualizar `apps/web/src/shared/hooks/use-modal-submit.ts` para mapear `problem.errors[]` de respuestas 422 a `form.setError(path)` con foco al primer campo inválido, enviar los `path` sin campo visible a `root`, y soportar mapeo opcional de 409 a campo identificador (D-3(a), D-13(a)).
  - **Depende de**: T040.
  - **Cubre**: FR-008, FR-011, FR-012, FR-013, FR-014, FR-015, FR-016, DV-4, 026 AC-05..AC-10.
  - **Verificación**: `pnpm --filter @agentlab/web test -- use-modal-submit.test.tsx`.

- [x] **T044** Actualizar `apps/web/src/shared/components/problem-message.tsx` para que `problemKey(error)` traduzca 403 con `code === "origin_rejected" | "csrf_rejected"` a `auth.originRejected` en todas las mutaciones, y exportar el botón copiable de `correlationId` (`CopyCode`) para reutilizarlo en el aviso de configuración del login.
  - **Depende de**: T010.
  - **Cubre**: FR-028, FR-030, D-8(a), 026 AC-16.
  - **Verificación**: `pnpm --filter @agentlab/web test -- problem-message.test.tsx`.

- [x] **T045** Implementar `apps/web/src/shared/components/tooltip.tsx` (D-5(a)): portal a `document.body`, `role="tooltip"`, posicionamiento `fixed` calculado y aplicado únicamente por CSSOM (`element.style.setProperty`, 0 atributos de estilo inline), separación 4 px, clamping al viewport, retardo ~400 ms con mouse, inmediato con foco de teclado y cierre con Escape sin mover el foco (WCAG 1.4.13).
  - **Cubre**: FR-034, FR-035, FR-051, D-5(a), 026 AC-20, 026 AC-28.
  - **Verificación**: `pnpm --filter @agentlab/web test -- tooltip.test.tsx`.

- [x] **T046** Reescribir `apps/web/src/shared/components/row-actions.tsx` eliminando el menú `...` y `DropdownMenu` (DV-2): `role="group"` ("Acciones para {name}"), botones `size-8` con `gap-1`, ícono 16 px, `aria-label` "{Acción} {name}", `Tooltip`, destructivas al final neutras en reposo y rojo suave en hover/foco (D-10(a)), estado `isPending` con `loader` girando (`motion-reduce:animate-none`), `aria-disabled="true"`, `aria-busy="true"` y bloqueo de doble clic, orden Tab natural, retorno de foco al botón de ícono exacto (DV-3) y `null` si no hay acciones permitidas.
  - **Depende de**: T041, T045.
  - **Cubre**: FR-031..FR-041, D-4(a), D-9(a), D-10(a), DV-1, DV-2, DV-3, 026 AC-18..AC-22.
  - **Verificación**: `pnpm --filter @agentlab/web test -- row-actions.test.tsx`.

- [x] **T047** Implementar `apps/web/src/shared/components/action-result-dialog.tsx` basado en `Dialog` de `packages/ui` (`role="alertdialog"`, `max-w-[400px]`, `max-sm:w-[calc(100vw-32px)]`, pastilla `size-8 rounded-lg bg-muted` con ícono 16 px, título, descripción, bloque "Detalle técnico" `font-mono text-xs`, acción contextual opcional y "Cerrar", trampa de foco y retorno de foco al botón de ícono que disparó la acción).
  - **Depende de**: T040, T041.
  - **Cubre**: FR-042, FR-043, FR-044, 026 AC-23, 026 AC-24, 026 AC-26, 026 AC-28.
  - **Verificación**: `pnpm --filter @agentlab/web test -- action-result-dialog.test.tsx`.

---

## Fase 5: Features de aplicación web (`apps/web/src/features` y `locales/es-CL.json`)

- [x] **T050** Agregar todas las claves nuevas de la tabla de textos de la spec en `apps/web/src/locales/es-CL.json` (MFA, login 403/429/red, ayudas de formato, mensajes de validación específicos por campo/regla, columna/selector/edición de secreto en repositorios, diagnósticos de escaneo, `ActionResultDialog` y `rowActions`) y validar con `pnpm i18n:check`.
  - **Cubre**: FR-050, 026 AC-02, 026 AC-05, 026 AC-06, 026 AC-16, 026 AC-23.
  - **Verificación**: `pnpm i18n:check`.

- [x] **T051** Actualizar `apps/web/src/features/auth/components/mfa-enrollment-page.tsx` para mostrar la guía numerada de 3 pasos, `TotpQrCode`, clave Base32 agrupada de a 4 con botón "Copiar clave" (copia sin espacios + `role="status"` con manejo de portapapeles rechazado), y `<details>` "¿No puedes escanear? Configuración manual" (D-2(a)) con parámetros TOTP, `<code>` no clicable y "Copiar enlace", sin persistencia ni logs y sin desborde a 375 px.
  - **Depende de**: T041, T042, T050.
  - **Cubre**: FR-001..FR-007, D-1(a), D-2(a), 026 AC-01..AC-04.
  - **Verificación**: `pnpm --filter @agentlab/web test -- mfa-enrollment-page.test.tsx`.

- [x] **T052** Actualizar `apps/web/src/features/auth/components/login-page.tsx` para distinguir `401` (credenciales), `403` `origin_rejected`/`csrf_rejected` (bloque `role="alert"` sobre el formulario con ícono `alert` 16 px, `bg-muted`, `text-foreground` y `correlationId` copiable, sin `aria-invalid` en campos), `429` y red/`5xx`.
  - **Depende de**: T044, T050.
  - **Cubre**: FR-027, FR-028, 026 AC-16.
  - **Verificación**: `pnpm --filter @agentlab/web test -- login-page.test.tsx`.

- [x] **T053** Migrar F1–F5 (`customer-form.tsx`, `product-form.tsx`, `repository-form.tsx`, `secret-form.tsx`, `rotate-secret-form.tsx`) al componente común `FieldShell`/`FieldError`, con ayudas permanentes de formato (D-13(a)), mensajes específicos por campo/regla sin "Revisa los campos marcados." (D-3(a)), foco al primer inválido, mapeo de 422 y limpieza al corregir; eliminar `apps/web/src/features/clients/components/field-error.tsx`.
  - **Depende de**: T043, T050.
  - **Cubre**: FR-008..FR-016, D-3(a), D-13(a), DV-4, 026 AC-05..AC-10.
  - **Verificación**: `pnpm --filter @agentlab/web test -- secret-form.test.tsx`.

- [x] **T054** Migrar F6–F9 y X1 (`knowledge-server-form.tsx`, `integrations/components/form-parts.tsx` y formularios de conexión/regla, `proposal-form.tsx`, `pr-governance/components/decision-panel.tsx`) al componente común `FieldShell`/`FieldError` con ayudas permanentes, foco al primer inválido, mapeo de 422 y limpieza al corregir; retirar los bloques `FormAlerts`.
  - **Depende de**: T043, T050.
  - **Cubre**: FR-008..FR-016, D-3(a), D-13(a), DV-4, 026 AC-06, 026 AC-07, 026 AC-09, 026 AC-10.
  - **Verificación**: `pnpm --filter @agentlab/web test`.

- [x] **T055** Agregar `useUpdateRepository` (`PATCH /api/v1/repositories/:id`) en `apps/web/src/features/clients/api/clients.ts`, agregar el selector "Secreto para clonar (opcional)" en `repository-form.tsx` (secretos activos del cliente elegido + "Sin secreto (repositorio público)"), y crear `edit-repository-form.tsx` en `FormDialog` (visible solo con `repositorios:editar`, D-6(a)).
  - **Depende de**: T050, T053.
  - **Cubre**: FR-022, FR-023, D-6(a), 026 AC-12, 026 AC-13.
  - **Verificación**: `pnpm --filter @agentlab/web test -- clients-page.test.tsx`.

- [x] **T056** Actualizar `apps/web/src/features/clients/components/clients-page.tsx` para: mostrar columna "Secreto" ("Asignado" / "Sin secreto"), pasar acciones de Clientes (Nuevo producto) y Repositorios (Escanear con `isPending` + Editar repositorio) a `RowActions` por ícono (D-4(a)), sacar el resultado/error de escaneo de la celda, mostrar éxito de escaneo por toast (D-11(a)) y abrir `ActionResultDialog` en fallos con causa específica `scan.error.<code>` y acción contextual ("Asignar secreto" encadenando al modal de edición, o "Reintentar", según FR-048).
  - **Depende de**: T046, T047, T055.
  - **Cubre**: FR-019, FR-021, FR-023, FR-031..FR-048, D-4(a), D-6(a), D-11(a), 026 AC-12, 026 AC-13, 026 AC-18..AC-26.
  - **Verificación**: `pnpm --filter @agentlab/web test -- clients-page.test.tsx`.

- [x] **T057** Actualizar `apps/web/src/features/vault/components/vault-page.tsx` y `apps/web/src/features/integrations/components/integration-tables.tsx` para usar `RowActions` por ícono (Rotar, Probar conexión con `isPending`, Revocar; Eliminar conexión y Eliminar regla), quitar mensajes de resultado/error de las celdas (filas siempre 40 px), mostrar éxito de "Probar conexión" por toast (D-11(a)) y abrir `ActionResultDialog` para fallo de prueba, `vault.revokeBlocked`, `integrations.connections.deleteBlocked` y fallo al eliminar regla.
  - **Depende de**: T046, T047, T050.
  - **Cubre**: FR-031..FR-039, FR-041..FR-047, FR-049, D-10(a), D-11(a), 026 AC-18..AC-25, 026 AC-27.
  - **Verificación**: `pnpm --filter @agentlab/web test -- vault-page.test.tsx integration-tables.test.tsx`.

- [x] **T058** Actualizar `apps/web/src/features/mcp-catalog/components/knowledge-servers.tsx` ("Sincronizar" con `refresh-cw` + `isPending`) y `apps/web/src/features/mcp-factory/components/proposal-list.tsx` ("Ver" con `eye`) a botones de ícono con tooltip (D-4(a)), dejando intacto el menú de exportar de Actividad (`activity-filters.tsx`).
  - **Depende de**: T046, T050.
  - **Cubre**: FR-032, FR-033, FR-034, FR-035, FR-038, FR-039, FR-040, D-4(a), 026 AC-19, 026 AC-20, 026 AC-22.
  - **Verificación**: `pnpm --filter @agentlab/web test`.

---

## Fase 6: Pruebas unitarias, integración, E2E y E2E CSP

- [x] **T060** Completar y actualizar pruebas de componentes en `apps/web/src/`: `qr-encoder.spec.ts`, `mfa-enrollment-page.test.tsx`, `login-page.test.tsx`, `secret-form.test.tsx`, `use-modal-submit.test.tsx`, `tooltip.test.tsx`, `row-actions.test.tsx`, `action-result-dialog.test.tsx`, `confirm-action.test.tsx`, `vault-page.test.tsx`, `clients-page.test.tsx`, `integration-tables.test.tsx`, citando explícitamente sus `026 AC-XX`.
  - **Depende de**: T051..T058.
  - **Cubre**: 026 AC-01..AC-10, 026 AC-12, 026 AC-13, 026 AC-16, 026 AC-18..AC-27.
  - **Verificación**: `pnpm --filter @agentlab/web test`.

- [x] **T061** Reescribir las pruebas E2E existentes que abrían el menú `...` (`patterns-tables.spec.ts`, `patterns-forms.spec.ts`, `form-dialog-fixtures.ts`, `form-dialog.spec.ts`, `form-dialog-lifecycle.spec.ts`, `toast.spec.ts`, `depth-surfaces.spec.ts`) pasando de `getByRole("menuitem")` a `getByRole("button", { name: "{Acción} {nombre}" })` y actualizando el retorno de foco (DV-2, DV-3).
  - **Depende de**: T056..T058.
  - **Cubre**: DV-2, DV-3, 026 AC-18, 026 AC-21.
  - **Verificación**: `nice -n 10 ionice -c 3 pnpm --filter @agentlab/web exec playwright test patterns-tables.spec.ts patterns-forms.spec.ts form-dialog.spec.ts form-dialog-lifecycle.spec.ts toast.spec.ts depth-surfaces.spec.ts`.

- [x] **T062** Crear pruebas E2E dedicadas de spec 026 en `apps/web/e2e/` (incluyendo flujo principal marcado con `@critical`) cubriendo:
  - QR TOTP decodificado en Chromium igual a `otpauthUri`, 176×176 px, 0 atributos de estilo inline, 3 pasos, copiar Base32 sin espacios, `<details>` sin `<a>`, y sin desborde a 375×812 (026 AC-01..AC-04);
  - Validación por campo F1–F9 y X1, ayudas permanentes, foco al primer error, 422 por campo, limpieza al corregir y ausencia de "Revisa los campos marcados." (026 AC-05..AC-10);
  - Columna Secreto, selector en "Nuevo repositorio" y "Editar repositorio" con/sin `repositorios:editar` (026 AC-12, AC-13);
  - Login 401 vs 403 `origin_rejected` vs 429 vs 5xx/red (026 AC-16);
  - Íconos directos a 1280/1440/375 px (≥ 32×32 px, gap 4 px, fila 40 px, sin desborde), tooltip no recortado por mouse/teclado + Escape, Tab natural, `aria-busy` con doble clic bloqueado, `ActionResultDialog` (fallo escaneo, prueba conexión, revocar/eliminar bloqueado, "Asignar secreto", foco y Escape), éxito por toast y `ProblemMessage` en carga de lista (026 AC-18..AC-27).
  - **Depende de**: T061.
  - **Cubre**: 026 AC-01..AC-10, 026 AC-12, 026 AC-13, 026 AC-16, 026 AC-18..AC-27.
  - **Verificación**: `nice -n 10 ionice -c 3 pnpm --filter @agentlab/web exec playwright test`.

- [x] **T063** Ampliar la suite E2E CSP (`apps/web/e2e/csp/csp-nonce.spec.ts` y `csp-views.spec.ts`) corriendo contra `deploy/web-server.mjs` para actualizar selectores de `RowActions` y recorrer enrolamiento TOTP con QR, modal con errores por campo, tooltip visible por mouse y teclado, y `ActionResultDialog`, verificando 0 eventos `securitypolicyviolation` y reenvío de `Host` same-origin sin `CORS_ORIGIN`.
  - **Depende de**: T030, T051..T058.
  - **Cubre**: FR-025, FR-051, 026 AC-14, 026 AC-28.
  - **Verificación**: `nice -n 10 ionice -c 3 pnpm --filter @agentlab/web exec playwright test --config playwright.csp.config.ts`.

- [x] **T064** Ejecutar y ampliar pruebas de accesibilidad `axe` (`wcag2a`, `wcag2aa`, `wcag22aa`) en claro y oscuro a 1440 px y 375 px sobre cada pantalla tocada (MFA con QR, login con aviso 403, modales con errores por campo, tablas con íconos/tooltip y `ActionResultDialog`) con 0 violaciones.
  - **Depende de**: T062.
  - **Cubre**: 026 AC-30.
  - **Verificación**: `nice -n 10 ionice -c 3 pnpm --filter @agentlab/web exec playwright test depth-a11y.spec.ts form-dialog-a11y.spec.ts`.

---

## Fase 7: Baselines visuales (EJECUCIÓN Y APROBACIÓN EN EL PC DE JAVIER)

- [x] **T070** Agregar en `apps/web/e2e/visual/` los 4 casos de captura nuevos aprobados en alcance (D-12(a): `row-actions-icons-dark-linux.png`, `action-result-dialog-light-linux.png`, `mfa-qr-light-linux.png`, `form-field-error-light-linux.png`) y actualizar selectores de las pruebas visuales existentes si abrían menú `...`, **SIN ejecutar `--update-snapshots` en la box**.
  - **Depende de**: T062.
  - **Cubre**: D-12(a), 026 AC-31.
  - **Verificación en box**: revisar que sin `--update-snapshots` solo difieren las 5 baselines listadas en `spec.md` y las 4 nuevas aún no generadas.

- [x] **T071** **[SOLO PC DE JAVIER — APROBACIÓN VISUAL OBLIGATORIA]** Correr la suite visual en el PC de Javier, regenerar únicamente las 5 baselines existentes afectadas (`table-light-linux.png`, `toast-light-linux.png`, `form-dialog-light-linux.png`, `form-dialog-scroll-dark-linux.png`, `form-dialog-mobile-light-linux.png`) y las 4 nuevas, mostrar las capturas a Javier y confirmar su aprobación explícita antes del commit final.
  - **Depende de**: T070.
  - **Cubre**: D-12(a), 026 AC-31.
  - **Verificación (PC de Javier)**: `pnpm --filter @agentlab/web exec playwright test --config playwright.visual.config.ts`.
  - **Aprobación (PC de Javier, 23-12-2026)**: Javier aprobó explícitamente los baselines visuales de esta spec. Regenerados en su PC solo los 3 baselines existentes que diferían: `form-dialog-light-linux.png` (2 %), `form-dialog-scroll-dark-linux.png` (3 %) y `form-dialog-mobile-light-linux.png` (14 %). Generados los 4 nuevos: `row-actions-icons-dark-linux.png`, `action-result-dialog-light-linux.png`, `mfa-qr-light-linux.png` y `form-field-error-light-linux.png`. `table-light-linux.png` y `toast-light-linux.png` pasaron bajo el umbral de 1 % y no se regeneraron. La suite visual completa sin `--update-snapshots` pasó 19/19. La spec se renumeró de `024-ux-errors-actions` a `026-ux-errors-actions` porque `024-org-mcp-repo-settings` ya usa el número 024.

---

## Fase 8: Cierre y gates

- [x] **T080** Registrar `node scripts/check-spec-traceability.mjs --spec specs/026-ux-errors-actions` en el script `verify` de `package.json` y validar que todos los criterios `026 AC-01..AC-31` tienen trazabilidad completa.
  - **Depende de**: T024, T033, T060..T064, T070.
  - **Cubre**: FR-052, 026 AC-29, trazabilidad 026 AC-01..AC-31.
  - **Verificación**: `node scripts/check-spec-traceability.mjs --spec specs/026-ux-errors-actions`.

- [x] **T081** Ejecutar gates completos en la box (`pnpm verify` con `nice -n 10 ionice -c 3`, `node scripts/check-gate-gaming.mjs --base origin/master`, `node scripts/check-new-deps.mjs`, `pnpm i18n:check`) y confirmar 0 dependencias nuevas, 0 cambios de umbrales y 0 violaciones CSP.
  - **Depende de**: T080.
  - **Cubre**: FR-050, FR-051, FR-052, 026 AC-28, 026 AC-29.
  - **Verificación**: `nice -n 10 ionice -c 3 pnpm verify && node scripts/check-gate-gaming.mjs --base origin/master && node scripts/check-new-deps.mjs`.

- [x] **T082** **[SOLO PC DE JAVIER]** Tras aprobar T071 y verificar `pnpm verify` en verde, crear **1 único commit por la feature 026 completa** (Conventional Commits 1.0.0) en el PC de Javier y continuar con push/PR/merge (`git merge --no-ff` cuando corresponda).
  - **Depende de**: T071, T081.
  - **Cubre**: regla operativa de 1 commit por feature completa en el PC de Javier.
  - **Cierre (PC de Javier, 23-12-2026)**: commit único de la feature 026 completa en la rama `026-ux-errors-actions` y merge `--no-ff` a `master` local, sin push a `origin`.

---

## Cobertura

### Requisitos funcionales

| FR | Tareas |
| --- | --- |
| FR-001, FR-002 | T042, T051, T060, T062 |
| FR-003, FR-004, FR-005 | T050, T051, T060, T062 |
| FR-006, FR-007 | T042, T051, T062 |
| FR-008 | T040, T043, T053, T054, T060, T062 |
| FR-009 | T053, T054, T060, T062 |
| FR-010 | T050, T053, T054, T060, T062 |
| FR-011, FR-012, FR-013, FR-014, FR-015, FR-016 | T043, T053, T054, T060, T062 |
| FR-017, FR-018 | T011, T021, T022, T023, T024 |
| FR-019 | T023, T024, T050, T056 |
| FR-020 | T011, T012, T021, T023, T024 |
| FR-021 | T050, T056, T060, T062 |
| FR-022 | T050, T055, T060, T062 |
| FR-023 | T050, T055, T056, T060, T062 |
| FR-024 | T022, T023, T024 |
| FR-025 | T030, T033, T063 |
| FR-026 | T010, T012, T020, T024 |
| FR-027, FR-028 | T044, T050, T052, T060, T062 |
| FR-029 | T031, T032, T033 |
| FR-030 | T044, T050, T060 |
| FR-031, FR-032 | T046, T056, T057, T058, T060, T062 |
| FR-033 | T041, T046, T056, T057, T058 |
| FR-034, FR-035 | T045, T046, T056, T057, T058, T060, T062, T063 |
| FR-036, FR-037 | T046, T056, T057, T060, T061, T062 |
| FR-038 | T046, T056, T057, T058, T060, T062 |
| FR-039, FR-040, FR-041 | T041, T046, T056, T057, T058, T060, T062 |
| FR-042, FR-043, FR-044 | T040, T047, T050, T060, T062, T063 |
| FR-045, FR-046, FR-047 | T056, T057, T060, T062 |
| FR-048 | T056, T060, T062 |
| FR-049 | T057, T060, T062 |
| FR-050 | T050, T081 |
| FR-051 | T045, T063, T081 |
| FR-052 | T001, T012, T040, T080, T081 |

### Criterios de aceptación

| Criterio | Tareas | Tipo de verificación |
| --- | --- | --- |
| **026 AC-01** | T042, T051, T060, T062 | Unitaria QR + E2E decodificación en Chromium + 0 atributos de estilo inline |
| **026 AC-02** | T050, T051, T060, T062 | Componente + E2E (3 pasos, Base32 agrupada, portapapeles sin espacios) |
| **026 AC-03** | T051, T060, T062 | Componente + E2E (sin `<a>` `otpauth:`, URI solo en `<details>`) |
| **026 AC-04** | T042, T051, T062 | E2E 375×812 (`scrollWidth <= clientWidth`) |
| **026 AC-05** | T040, T043, T050, T053, T060, T062 | Componente + E2E ("Nuevo secreto" con Nombre inválido, foco y `aria-describedby`) |
| **026 AC-06** | T050, T053, T054, T060, T062 | Componente + E2E (ayudas permanentes F1–F9 antes de enviar) |
| **026 AC-07** | T043, T053, T054, T060, T062 | Componente + E2E (F1–F9 y X1 con 2 campos inválidos, foco al primero) |
| **026 AC-08** | T043, T053, T060, T062 | Componente + E2E (422 con `errors[]` en "Nuevo secreto") |
| **026 AC-09** | T043, T053, T054, T060, T062 | Componente + E2E (sin "Revisa los campos marcados.") |
| **026 AC-10** | T043, T053, T054, T060, T062 | Componente + E2E (limpieza de error al corregir sin reenviar) |
| **026 AC-11** | T011, T012, T021, T022, T023, T024 | Unitarias/API (todos los códigos de diagnóstico, 0 filtración de git/tokens/rutas) |
| **026 AC-12** | T055, T056, T060, T062 | Componente + E2E (columna Secreto y selector en "Nuevo repositorio") |
| **026 AC-13** | T055, T056, T060, T062 | Componente + E2E ("Editar repositorio" con/sin `repositorios:editar`) |
| **026 AC-14** | T030, T031, T033, T063 | Unitaria servidor + E2E contra `deploy/web-server.mjs` sin `CORS_ORIGIN` |
| **026 AC-15** | T010, T012, T020, T024 | Unitaria/API (`403` `origin_rejected`/`csrf_rejected` sin `Origin`/`Host`) |
| **026 AC-16** | T044, T050, T052, T060, T062 | Componente + E2E (login 401 vs 403 `origin_rejected` vs 429 vs 5xx/red) |
| **026 AC-17** | T031, T032, T033 | Revisión/test sobre `README.md` y log de `deploy/web-server.mjs` |
| **026 AC-18** | T041, T046, T056, T057, T060, T061, T062 | Componente + E2E (sin `...`, solo acciones permitidas, `null` si 0 acciones) |
| **026 AC-19** | T041, T046, T056, T057, T058, T062 | E2E 1280/1440/375 px (≥ 32×32 px, gap 4 px, fila 40 px, sin desborde) |
| **026 AC-20** | T045, T046, T056, T057, T058, T060, T062 | Componente + E2E (tooltip por mouse/teclado sin recorte, Escape, `aria-label`) |
| **026 AC-21** | T046, T056, T057, T060, T061, T062 | Componente + E2E (Tab natural, retorno de foco desde ConfirmDialog/FormDialog) |
| **026 AC-22** | T046, T056, T057, T058, T060, T062 | Componente + E2E (`aria-busy="true"`, `loader`, 1 sola petición en doble clic) |
| **026 AC-23** | T040, T047, T050, T056, T057, T060, T062 | Componente + E2E (`alertdialog` ≤ 400 px, fila 40 px, celda sin texto de error) |
| **026 AC-24** | T047, T056, T057, T060, T062 | Componente + E2E (foco interno, Escape cierra y devuelve foco al ícono) |
| **026 AC-25** | T056, T057, T060, T062 | Componente + E2E (éxito de escaneo/prueba por toast, fila 40 px) |
| **026 AC-26** | T047, T056, T060, T062 | Componente + E2E ("Asignar secreto" en `repo_auth_required` abre "Editar repositorio") |
| **026 AC-27** | T057, T060, T062 | Componente + E2E (error de carga de lista sigue en `ProblemMessage`) |
| **026 AC-28** | T042, T045, T047, T063, T081 | E2E CSP contra `deploy/web-server.mjs` (0 `securitypolicyviolation`) |
| **026 AC-29** | T001, T012, T040, T080, T081 | Gates completos (`pnpm verify`, `check-gate-gaming`, `check-new-deps`) |
| **026 AC-30** | T064 | Playwright + axe (`wcag2a`, `wcag2aa`, `wcag22aa`) claro/oscuro a 1440 y 375 px |
| **026 AC-31** | T070, T071 | Suite visual (solo difieren 5+4 previstas; regeneración aprobada en PC de Javier) |

### Decisiones y desviaciones

| Id | Tareas |
| --- | --- |
| D-1(a) QR propio TS | T042, T051, T060, T062, T081 |
| D-2(a) URI en `<details>` | T051, T060, T062 |
| D-3(a) Eliminar resumen "Revisa los campos marcados." | T043, T053, T054, T060, T062 |
| D-4(a) Escanear/Sincronizar/Ver a ícono | T041, T046, T056, T058, T062 |
| D-5(a) Tooltip propio portal + CSSOM | T045, T046, T060, T062, T063 |
| D-6(a) Selector de secreto + "Editar repositorio" | T055, T056, T060, T062 |
| D-7(a) Reenviar `Host` en `web-server.mjs` | T030, T031, T032, T033, T063 |
| D-8(a) Campo opcional `code` en problem details | T010, T012, T020, T024, T044, T052 |
| D-9(a) Íconos también a 375 px | T046, T056, T057, T058, T062 |
| D-10(a) Destructivas neutras en reposo, rojo en hover/foco | T046, T057, T060 |
| D-11(a) Éxito de escaneo/prueba por toast | T056, T057, T060, T062 |
| D-12(a) 4 baselines nuevas + 5 actualizadas | T070, T071 |
| D-13(a) Ayuda de formato permanente | T043, T050, T053, T054, T060, T062 |
| DV-1..DV-4 | T041, T043, T046, T053, T054, T061 |

### Criterios de éxito

- Administrador activa TOTP escaneando QR sin leer la URI → T042, T051, T062.
- Error de formulario siempre señala el campo y explica cómo corregirlo → T040, T043, T053, T054, T062.
- Escaneo fallido indica la causa y ofrece cómo resolverla fuera de la tabla → T011, T021..T023, T047, T055, T056, T062.
- 403 por origen en login no se confunde con contraseña incorrecta y local same-origin funciona sin `CORS_ORIGIN` → T010, T020, T030..T033, T044, T052, T063.
- Acciones de fila visibles y usables en un clic con nombre accesible y tooltip, sin superar 40 px de fila → T041, T045..T047, T056..T058, T062, T063.
