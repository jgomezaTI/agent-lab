# Plan de implementación: Errores claros, QR de TOTP y acciones directas en tablas (spec 026)

**Rama**: `026-ux-errors-actions` (base `origin/master` `a744f07`, con spec 023 CSP ya integrada)
**Spec**: `specs/026-ux-errors-actions/spec.md`
**Fecha**: 2026-12-23
**Estado**: Plan listo para implementación (aprobación de spec y defaults registrada el 2026-12-23)

## Registro de decisiones

- **2026-12-23 (Javier Gómez vía Haru)**: Aprobó `specs/026-ux-errors-actions/spec.md` con **todos los defaults recomendados**: `D-1(a)..D-13(a)`, las cuatro desviaciones `DV-1..DV-4` y el alcance de baselines visuales (5 existentes que cambian + 4 nuevas; la regeneración final de PNGs se correrá y mostrará a Javier en su PC para aprobación final).
- **Reglas operativas vigentes**:
  - Todo desarrollo, planificación y pruebas corren en la box de agentes (`/workspace/agentlab-026-ux-errors-actions`); los commits, pushes, merges (`git merge --no-ff`), PRs y la regeneración/aprobación final de baselines visuales se ejecutan en el PC de Javier.
  - **1 commit por feature completa** (agrupar los cambios de la feature en un único commit limpio en el PC de Javier, sin commits por iteración chica).
  - **0 dependencias nuevas** (`pnpm-lock.yaml` y `package.json` no agregan paquetes; `check-new-deps` en verde).
  - **CSP estricta de spec 023**: sin atributos de estilo inline en JSX/HTML, sin `<style>` propio sin nonce, sin `'unsafe-inline'`. Los estilos dinámicos de posicionamiento (tooltip) se aplican exclusivamente vía CSSOM (`element.style.setProperty`) y los SVG (QR) usan atributos de presentación (`fill`, `shape-rendering`).
  - `.specify/memory/security-guidelines.md` prevalece ante cualquier conflicto.
  - Prohibido leer o modificar `.env`, `.env.local`, `deploy/staging.env` o `.agentlab/`.

## 1. Resumen

Esta spec resuelve seis hallazgos reales levantados por Javier en `http://localhost:8080` (`master` `a744f07`):

1. **H1 — QR escaneable en enrolamiento TOTP**: renderizar `enrollment.otpauthUri` como QR SVG propio en TypeScript (0 dependencias), con guía de 3 pasos, clave Base32 agrupada y copiable, y URI `otpauth://` replegada en `<details>`.
2. **H2 — Validación por campo y ayudas permanentes (cierra B2 de 022)**: componente común `FieldShell`/`FieldError` en `apps/web/src/shared/components/`, ayudas de formato permanentes, foco al primer campo inválido, mapeo de 422 `errors[]` en `useModalSubmit`, limpieza al corregir y eliminación del resumen "Revisa los campos marcados.".
3. **H3 — Diagnóstico real de escaneo y asignación de secreto a repositorios**: ampliar `SCAN_DIAGNOSTIC_CODES`, clasificar causas de fallo en `apps/api/src/modules/repo-scanner/` sin exponer salida de git ni debilitar SSRF, mostrar columna Secreto, agregar selector de secreto en "Nuevo repositorio" y crear la acción "Editar repositorio" (`PATCH /api/v1/repositories/:id`).
4. **H4 — 403 por origen/CSRF distinguible y proxy `Host` en `deploy/web-server.mjs`**: reenviar `Host` en `deploy/web-server.mjs`, agregar campo opcional `code` (`origin_rejected` / `csrf_rejected`) en `problemResponseSchema` y `ProblemFilter`, mostrar aviso de configuración en login y mutaciones, registrar advertencia segura en el servidor web y documentar en `README.md`.
5. **H5 — Acciones de fila como íconos directos con tooltip propio**: reemplazar el menú `...` de `RowActions` por botones de ícono `size-8` en todas las tablas (incluyendo Escanear, Sincronizar y Ver), con `Tooltip` propio vía portal + CSSOM, orden Tab natural, estado ocupado con `loader`, énfasis destructivo en hover/foco y soporte a 375 px.
6. **H6 — `ActionResultDialog` fuera de la tabla**: mover todos los errores y resultados de acciones de fila fuera de las celdas (filas siempre de 40 px), con detalle técnico, acciones contextuales ("Asignar secreto", "Reintentar") y éxitos por toast.

### 1.1 Decisiones aprobadas (`D-1(a)..D-13(a)` y `DV-1..DV-4`)

| Id | Decisión aprobada | Impacto técnico |
| --- | --- | --- |
| **D-1(a)** | Codificador QR propio en TypeScript (modo byte, nivel M, versiones 1–10), render `<svg>` con `<path>`, 0 dependencias | Nuevo módulo puro `apps/web/src/shared/lib/qr-encoder.ts` + `TotpQrCode`; verificado decodificando en prueba (026 AC-01) |
| **D-2(a)** | URI `otpauth://` dentro de `<details>` "¿No puedes escanear? Configuración manual", no clicable y copiable | Sin `<a href="otpauth:...">`; parámetros TOTP (tiempo, 6 dígitos, 30 s) visibles al desplegar |
| **D-3(a)** | Eliminar el resumen "Revisa los campos marcados." | Cada campo muestra su error específico; el foco lleva al primer campo inválido |
| **D-4(a)** | Pasar `Escanear`, `Sincronizar` y `Ver` a botones de ícono con tooltip | Todas las acciones de fila usan `RowActions` o el mismo botón de ícono `size-8` |
| **D-5(a)** | `Tooltip` propio: portal a `document.body`, posición `fixed` por CSSOM, sin atributo de estilo inline, 0 dependencias | Nuevo `apps/web/src/shared/components/tooltip.tsx`; 0 violaciones en E2E CSP |
| **D-6(a)** | Selector de secreto en "Nuevo repositorio" + acción "Editar repositorio" | Nuevo hook `useUpdateRepository` (`PATCH /api/v1/repositories/:id`) + `EditRepositoryForm` en `FormDialog` |
| **D-7(a)** | Reenviar cabecera `Host` original en `deploy/web-server.mjs` + documentación en `README.md` | Sacar `"host"` del filtrado saliente de `forwardedHeaders` en `deploy/web-server.mjs` |
| **D-8(a)** | Campo opcional `code` en problem details (`origin_rejected`, `csrf_rejected`) | Cambio aditivo en `packages/contracts/src/problem/index.ts` + `ProblemFilter`; actualizar snapshot OpenAPI/contrato si aplica |
| **D-9(a)** | Íconos directos también a 375 px (sin volver a `...`) | Columna Acciones fija a la derecha sin desborde horizontal |
| **D-10(a)** | Acciones destructivas neutras en reposo (`text-muted-foreground`), rojo suave en hover/foco | `hover:bg-danger/10 hover:text-danger focus-visible:text-danger` |
| **D-11(a)** | Éxito de escaneo y de "Probar conexión" mediante toast | Sin modal bloqueante para éxitos; filas siguen en 40 px |
| **D-12(a)** | Agregar las 4 baselines visuales nuevas + actualizar las 5 afectadas | Regeneración y aprobación exclusivamente en el PC de Javier |
| **D-13(a)** | Ayuda de formato permanente bajo campos con formato | Visible antes del primer envío en F1–F9 (`text-xs text-muted-foreground`) |
| **DV-1..DV-4** | Excepción de ícono sin texto visible solo en acciones de fila; reemplazo de menú `...` (019 AC-05); retorno de foco a botón de ícono (022 AC-05/AC-17); mejora de presentación de validación (022) | Documentar DV-1 en `apps/web/src/icons/index.ts` y reescribir pruebas de menú `menuitem` |

## 2. Entradas verificadas en `a744f07`

- **Contratos**: `packages/contracts/src/problem/index.ts`, `packages/contracts/src/scanner/index.ts`, `packages/contracts/src/clients/index.ts` (`repositoryUpdateSchema` ya acepta `secretRefId: z.uuid().nullable().optional()`), `packages/contracts/src/vault/index.ts`.
- **API**: `apps/api/src/http/problem.ts`, `apps/api/src/http/problem.filter.ts`, `apps/api/src/modules/auth/csrf.guard.ts`, `apps/api/src/modules/repo-scanner/repo-scanner.token.ts`, `git-host-dns.token.ts`, `git-checkout.service.ts`, `repo-scanner.service.ts`.
- **Servidor web**: `deploy/web-server.mjs` (`HOP_BY_HOP` incluye `"host"` en línea 31; CSP estricta de 023 activa).
- **UI**: `packages/ui/src/components/{input,textarea,native-select,dialog}.tsx`.
- **Web**: `apps/web/src/icons/index.ts`, `apps/web/src/shared/api/http.ts`, `apps/web/src/shared/components/{row-actions,problem-message,confirm-action}.tsx`, `apps/web/src/shared/hooks/use-modal-submit.ts`, `apps/web/src/features/auth/components/{login-page,mfa-enrollment-page}.tsx`, `apps/web/src/features/clients/{api/clients.ts,components/clients-page.tsx,components/repository-form.tsx,components/field-error.tsx}`, `apps/web/src/features/vault/components/{vault-page,secret-form,rotate-secret-form}.tsx`, `apps/web/src/features/integrations/components/{integration-tables,form-parts}.tsx`, `apps/web/src/features/mcp-catalog/components/{knowledge-servers,knowledge-server-form}.tsx`, `apps/web/src/features/mcp-factory/components/{proposal-list,proposal-form}.tsx`, `apps/web/src/features/pr-governance/components/decision-panel.tsx`, `apps/web/src/locales/es-CL.json`.
- **Gates y specs**: `AGENTS.md`, `.specify/memory/security-guidelines.md`, `package.json`, `scripts/check-spec-traceability.mjs`, `scripts/check-gate-gaming.mjs`, `apps/web/e2e/csp/`.

## 3. Contratos compartidos (`packages/contracts`)

### 3.1 Problem details (`packages/contracts/src/problem/index.ts`) — D-8(a), FR-026

- Agregar catálogo de códigos estables exportado:
  `export const PROBLEM_CODES = ["origin_rejected", "csrf_rejected"] as const;`
  `export type ProblemCode = (typeof PROBLEM_CODES)[number];`
- En `problemResponseSchema`, agregar campo aditivo opcional:
  `code: z.enum(PROBLEM_CODES).optional(),` (o `z.string().optional()` si se prefiere extensibilidad; el enum de `PROBLEM_CODES` da tipado estricto y mantiene el contrato cerrado y verificable en OpenAPI).
- Mantener compatibilidad total con respuestas sin `code`.

### 3.2 Códigos de diagnóstico del escáner (`packages/contracts/src/scanner/index.ts`) — FR-017, FR-020

- Ampliar `SCAN_DIAGNOSTIC_CODES` de forma aditiva con los 7 nuevos códigos:
  `"repo_auth_required"`, `"git_auth_failed"`, `"branch_not_found"`, `"repository_not_found"`, `"git_host_unreachable"`, `"clone_timeout"`, `"git_host_not_allowed"`, manteniendo `"clone_failed"`, `"file_limit_exceeded"`, `"byte_limit_exceeded"`, `"secret_unavailable"`, `"secret_host_mismatch"`.
- `ScanSnapshotView` y `scanSnapshotResponseSchema` conservan exactamente su estructura (`diagnostics.code`), sin agregar campos de URL, host, usuario ni salida de git.

### 3.3 Compilación y contrato OpenAPI

- Recompilar `@agentlab/contracts` (`pnpm --filter @agentlab/contracts build`).
- Regenerar el contrato OpenAPI / snapshot si `pnpm openapi:check` o `node scripts/check-api-contract.mjs` detectan el cambio aditivo en `problemResponseSchema` y `SCAN_DIAGNOSTIC_CODES`.

## 4. API (`apps/api`)

### 4.1 Código estable en 403 de `CsrfGuard` — FR-026

- `apps/api/src/modules/auth/csrf.guard.ts` ya lanza `ForbiddenException({ reason: "origin" })` y `ForbiddenException({ reason: "csrf" })`.
- En `apps/api/src/http/problem.ts`:
  - Agregar `readonly code?: ProblemCode | undefined` a `ProblemInput` y asignarlo en `problemBody` solo cuando está definido.
  - Agregar helper `problemCodeOf(status: number, reason: string): ProblemCode | undefined` que mapee únicamente `status === 403` con `reason === "origin"` → `"origin_rejected"` y `reason === "csrf"` → `"csrf_rejected"`.
- En `apps/api/src/http/problem.filter.ts`:
  - Pasar `code: problemCodeOf(status, denial.reason)` a `problemBody(...)`.
  - Mantener intactos: el 403 de permisos CASL (sin `code`), la auditoría `authz.access_denied`, y la ausencia absoluta de `Origin`, `Host` o `CORS_ORIGIN` en cuerpo y logs.

### 4.2 Clasificación de fallos del escáner — FR-017, FR-018, FR-019, FR-020, FR-024

- En `apps/api/src/modules/repo-scanner/repo-scanner.token.ts`:
  - Definir `GitCheckoutError extends Error` con `readonly code: ScanDiagnosticCode`, cuyo `message` es solo el código (nunca stderr, URL ni rutas).
  - Definir función pura y testeable `classifyGitCloneFailure(input: { stderr: string; killed: boolean; signal: string | null; code: number | string | null; hasToken: boolean }): ScanDiagnosticCode` evaluando sobre salida con `LC_ALL=C` (ya presente en `gitEnvironment`):
    1. `killed === true` o `signal === "SIGTERM"` o `code === "ETIMEDOUT"` → `"clone_timeout"`.
    2. Patrón de rama remota ausente (`/remote branch .+ not found in upstream/i`) → `"branch_not_found"`.
    3. Patrón de autenticación (`/authentication failed|could not read username|terminal prompts disabled|invalid username or token|access denied|401|403/i`) → `hasToken ? "git_auth_failed" : "repo_auth_required"`.
    4. Patrón de repositorio no encontrado (`/repository .+ not found|not found/i`) → `hasToken ? "repository_not_found" : "repo_auth_required"`.
    5. Patrón de red/DNS/TLS (`/could not resolve host|failed to connect|connection refused|ssl|tls|timed out|unable to access/i`) → `"git_host_unreachable"`.
    6. Cualquier otro caso → `"clone_failed"`.
- En `apps/api/src/modules/repo-scanner/git-host-dns.token.ts`:
  - En `assertPublicGitHost`:
    - `!isSafeGitUrl(urlString)` o `isPrivateGitHost(hostname)` → lanzar `new GitCheckoutError("git_host_not_allowed")`.
    - Resolver DNS del host público: si `resolved.some((entry) => isPrivateIp(entry.address))` → lanzar `new GitCheckoutError("git_host_not_allowed")`.
    - Si `resolved.length === 0` (error de DNS sobre un host público permitido) → lanzar `new GitCheckoutError("git_host_unreachable")`.
    - Esto preserva FR-024: ningún host privado ni IP privada se filtra ni distingue si existe internamente.
- En `apps/api/src/modules/repo-scanner/git-checkout.service.ts`:
  - Si `!request.url.startsWith("https://")` → `throw new GitCheckoutError("git_host_not_allowed")`.
  - Dejar propagar `GitCheckoutError` proveniente de `assertPublicGitHost`.
  - En el `catch (error)` del `execFile`: siempre ejecutar `await dispose()` y clasificar mediante `classifyGitCloneFailure` usando `stderr`, `killed`, `signal`, `code` y `hasToken: request.token !== null`, lanzando `new GitCheckoutError(classified)` sin loguear ni reenviar `stderr`, `token` ni `root`.
- En `apps/api/src/modules/repo-scanner/repo-scanner.service.ts`:
  - Si `normalizedGitUrl(repository.gitUrl) === null` → devolver `failed("git_host_not_allowed")`.
  - Capturar `GitCheckoutError` al invocar `this.git.checkout(...)` para devolver `failed(error.code)`; para cualquier otro error inesperado devolver `failed("clone_failed")`.
- **Edición de repositorio**: `PATCH /api/v1/repositories/:id` ya existe en `apps/api` con permiso `repositorios:editar` y `repositoryUpdateSchema` ya valida `secretRefId` (y la pertenencia/host del secreto vía `VaultService`). Se verifica con prueba que no requiere cambios de esquema ni migraciones.

## 5. Servidor web y documentación (`deploy/web-server.mjs`, `README.md`)

### 5.1 Reenvío de `Host` y observabilidad segura — D-7(a), FR-025, FR-029

- En `deploy/web-server.mjs`:
  - Separar `HOP_BY_HOP_REQUEST` (sin `"host"`) y `HOP_BY_HOP_RESPONSE` (manteniendo las cabeceras hop-by-hop estándar) para que `forwardedHeaders(req)` reenvíe `req.headers.host` tal cual llega del navegador (equivalente a `changeOrigin: false` en Vite).
  - No modificar la lógica de `X-Forwarded-For`, `X-Forwarded-Proto` ni `TRUST_UPSTREAM_PROXY`, ni los headers de CSP estricta de spec 023.
  - Al iniciar el servidor (`server.listen(port, ...)`): escribir una línea informativa en `stdout` con el puerto y el origen `API_UPSTREAM` (sin credenciales).
  - En `proxy(req, res)`: cuando `answer.statusCode === 403` y `content-type` contiene `application/problem+json`, acumular un buffer acotado (máx. 8 KiB) del cuerpo mientras se entrega la respuesta íntegra al cliente (o tras leer ese cuerpo pequeño, escribirlo a `res.end(buf)`) para verificar si el JSON trae `code === "origin_rejected"`. Si es así, escribir una advertencia en `stderr` indicando la causa probable (desajuste entre `Host`/`Origin` y `CORS_ORIGIN`) **sin imprimir valores de `Origin`, `Host` ni `CORS_ORIGIN`**.

### 5.2 Documentación local (`README.md`) — FR-029

- Agregar la sección **"Servir la web con `deploy/web-server.mjs` en local"** documentando:
  - Comando para compilar `apps/web` y servir con `deploy/web-server.mjs` en `:8080`.
  - Uso de `API_UPSTREAM` (por ejemplo `http://127.0.0.1:3000`).
  - Diferencia con el proxy de Vite (`changeOrigin: false`, ya igualado por `web-server.mjs` al reenviar `Host`).
  - Cuándo hace falta definir `CORS_ORIGIN` (despliegues cross-origin o proxies externos que reescriben `Host`).

## 6. Primitivos UI (`packages/ui`)

- **Estado inválido en controles**: en `packages/ui/src/components/input.tsx`, `textarea.tsx` y `native-select.tsx`, agregar clases de estado inválido basadas en el atributo estándar `aria-[invalid=true]:border-danger aria-[invalid=true]:focus-visible:ring-danger` (respetando la paleta semántica de `check-colors` y sin estilos inline).
- **Diálogo de alerta (`dialog.tsx`)**: verificar que `DialogContent` admita `role="alertdialog"` (prop `role` o variante dedicada) y ancho `max-w-[400px] max-sm:w-[calc(100vw-32px)]` para `ActionResultDialog` (FR-042), reutilizando `bg-popover`, `shadow-dialog` y overlay `bg-overlay` sin dependencias nuevas.

## 7. Aplicación web (`apps/web`)

### 7.1 H1 — QR de enrolamiento TOTP (`TotpQrCode` y `mfa-enrollment-page.tsx`) — D-1(a), D-2(a), FR-001..007

- **Codificador QR puro (`apps/web/src/shared/lib/qr-encoder.ts`)**:
  - Implementación propia en TypeScript sin dependencias externas: modo Byte (UTF-8), corrección de errores nivel M (tablas Reed-Solomon en GF(256) con polinomio `0x11d`), versiones 1 a 10 (hasta 213 bytes en nivel M, holgado para `otpauth://totp/AgentLab:...`), colocación de patrones de búsqueda, separadores, sincronización, alineación, información de formato y evaluación de las 8 máscaras según ISO/IEC 18004.
  - Exportar función pura `encodeQrMatrix(text: string): { size: number; modules: readonly (readonly boolean[])[] } | null` (devuelve `null` si excede la capacidad de versión 10) y helper `qrSvgPath(matrix, quietZone = 4): { viewBoxSize: number; path: string }`.
  - Sin números mágicos sueltos (constantes con nombre para cumplir `no-magic-numbers`).
- **Componente `apps/web/src/shared/components/totp-qr-code.tsx`**:
  - Renderiza `<svg role="img" aria-label={label} width={176} height={176} viewBox={...} shapeRendering="crispEdges" className="block max-w-full h-auto">` con `<rect width="100%" height="100%" fill="#ffffff" />` y `<path d={path} fill="#000000" />`.
  - Contenedor `rounded-lg border border-border bg-white p-2 mx-auto w-fit` (contraste garantizado en claro y oscuro, 176×176 px o 160 px en anchos estrechos sin desbordar a 375 px).
  - Si `encodeQrMatrix` devuelve `null`, omite el QR sin romper la pantalla y mantiene la clave manual.
- **`apps/web/src/features/auth/components/mfa-enrollment-page.tsx`**:
  - Guía numerada de 3 pasos sobre el QR (`auth.mfa.steps.1..3`).
  - Clave Base32 agrupada de a 4 caracteres en `<code>` seleccionable + botón "Copiar clave" (ícono `copy` + texto) que copia la clave **sin espacios** y anuncia en `role="status"` "Clave copiada." o "No se pudo copiar la clave." (manejando portapapeles no disponible/rechazado).
  - `<details>` "¿No puedes escanear? Configuración manual" con parámetros (basada en tiempo, 6 dígitos, 30 segundos), bloque `<code>` no clicable con `enrollment.otpauthUri` (nunca `<a>`) y botón "Copiar enlace".
  - Ningún valor se guarda en `localStorage`/`sessionStorage` ni se imprime por consola.

### 7.2 H2 — Validación por campo y ayudas permanentes (`FieldShell`, `useModalSubmit`, F1–F9, X1) — D-3(a), D-13(a), FR-008..016

- **Componente común `apps/web/src/shared/components/field-shell.tsx`**:
  - Exporta `FieldShell` (envuelve `Label`, control, ayuda permanente `<p id={helpId} className="text-xs text-muted-foreground">` y error `FieldError` `<p id={errorId} className="text-[13px] leading-5 text-danger">`), más helper `describedBy(helpId, errorId)` para construir `aria-describedby` automáticamente.
  - `FieldError` reutilizable; retirar `apps/web/src/features/clients/components/field-error.tsx` y los bloques `FormAlerts` de `apps/web/src/features/integrations/components/form-parts.tsx`.
- **Mensajes específicos y ciclo de revalidación**:
  - Configurar los formularios con `mode: "onSubmit"` y `reValidateMode: "onChange"` (y `shouldFocusError: true`), garantizando que tras el primer envío el foco vaya al primer campo inválido en orden del DOM (FR-012) y al corregir el campo el error desaparezca de inmediato sin volver a enviar (FR-015).
  - Centralizar el traductor de errores de Zod/contrato a claves `es-CL` específicas por campo y regla (obligatorio, formato, mínimo, máximo, URL https, ramas distintas), eliminando por completo "Revisa los campos marcados." (D-3(a), FR-011, FR-014).
- **Mapeo de 422 en `apps/web/src/shared/hooks/use-modal-submit.ts`** — FR-013, FR-016:
  - Aceptar opcionalmente `fieldNames?: readonly FieldPath<T>[]` (o leer campos registrados en el formulario) para mapear cada ítem de `ApiError.problem.errors[]` cuyo `path` corresponda a un campo visible vía `form.setError(path, { type: "server", message })` y enfocar el primero vía `form.setFocus(firstPath)`.
  - Si hay `errors[]` sin campo visible, o ante 409 sin campo, 403 `origin_rejected`/`csrf_rejected`, 5xx o error de red, mantener el error en `root` (mensaje general del modal, sin marcar campos).
  - Para 409 duplicado cuando el contrato/endpoint identifica campo único (slug/nombre), permitir que la opción de mapeo del formulario asocie el error al campo identificador cuando corresponda.
- **Migración completa**: aplicar `FieldShell` y ayudas permanentes (FR-010) a F1 (`customer-form.tsx`), F2 (`product-form.tsx`), F3 (`repository-form.tsx`), F4 (`secret-form.tsx`), F5 (`rotate-secret-form.tsx`), F6 (`knowledge-server-form.tsx`), F7/F8 (`integrations/components/form-parts.tsx` y formularios de conexión/regla), F9 (`proposal-form.tsx`) y X1 (`decision-panel.tsx`), manteniendo login y MFA consistentes.

### 7.3 H3 — Repositorios: columna Secreto, selector y "Editar repositorio" — D-6(a), FR-021..023

- **API client (`apps/web/src/features/clients/api/clients.ts`)**: agregar `useUpdateRepository()` que invoque `PATCH /api/v1/repositories/:id` con `RepositoryUpdate` e invalide la query `[REPOSITORIES]`.
- **Selector de secreto en F3 (`repository-form.tsx`)**: consultar los secretos activos del `customerId` seleccionado (reutilizando `useSecrets` de `features/vault/api/vault.ts` cuando el usuario tenga permiso o lista filtrada por cliente y `status === "active"`, manejando gracefully si no hay secretos) y mostrar `NativeSelect` "Secreto para clonar (opcional)" con opción inicial `""` ("Sin secreto (repositorio público)") mapeada a `secretRefId: null`. Al cambiar de cliente, reiniciar `secretRefId` a `null`.
- **Modal "Editar repositorio" (`apps/web/src/features/clients/components/edit-repository-form.tsx`)**: `FormDialog` simple que muestra el repositorio y permite seleccionar o quitar `secretRefId` enviando `PATCH /api/v1/repositories/:id`. Visible únicamente si el usuario tiene permiso `repositorios:editar` (CASL).
- **Tabla Repositorios (`clients-page.tsx`)**: agregar columna "Secreto" mostrando "Asignado" o "Sin secreto" (`text-[13px] text-muted-foreground`).

### 7.4 H4 — Manejo de 403 `origin_rejected`/`csrf_rejected` — D-8(a), FR-027, FR-028, FR-030

- **`apps/web/src/shared/components/problem-message.tsx`**:
  - En `problemKey(error)`: si `error instanceof ApiError && error.status === 403 && (error.problem?.code === "origin_rejected" || error.problem?.code === "csrf_rejected")`, devolver `"auth.originRejected"` (cubre FR-030 en todas las mutaciones automáticamente).
  - Exportar helper o componente reutilizable para copiar `correlationId` (`CopyCode`) para usarlo también en el aviso de configuración del login.
- **`apps/web/src/features/auth/components/login-page.tsx`**:
  - Separar estado de error de credenciales (`401`: "Correo o contraseña incorrectos.") del estado de error de sistema/configuración:
    - `403` con `code === "origin_rejected" | "csrf_rejected"`: bloque `role="alert"` sobre el formulario, con ícono `alert` 16 px, fondo `bg-muted`, texto `text-foreground`, texto `auth.originRejected` y código de seguimiento copiable. Ningún campo recibe `aria-invalid`.
    - `429`: `auth.tooMany`, sin `aria-invalid` en campos.
    - Error de red (`TypeError`), `502`/`503`/`504` o `5xx`: `auth.connectionError`, sin `aria-invalid` en campos.
    - Solo `401` (y errores de validación local de formato) marca campos con `aria-invalid`.

### 7.5 H5 — Módulo de íconos, `Tooltip` propio y `RowActions` directo — D-4(a), D-5(a), D-9(a), D-10(a), FR-031..041

- **`apps/web/src/icons/index.ts`** (DV-1):
  - Agregar los íconos de `lucide-react/icons/*`: `rotate-cw`, `plug-zap`, `ban`, `trash-2`, `package-plus`, `scan-search`, `pencil`, `refresh-cw`, `eye` (para "Ver" en Fábrica MCP por D-4(a)) y `copy` (para MFA).
  - Actualizar el comentario de cabecera dejando explícita la excepción DV-1 aprobada por Javier solo para botones de acción de fila (etiqueta en tooltip + `aria-label`).
- **`apps/web/src/shared/components/tooltip.tsx`** (D-5(a), FR-035):
  - Componente propio sin dependencias: renderiza un portal a `document.body` con `role="tooltip"`, `id` enlazado por `aria-describedby` cuando está visible.
  - Posicionamiento `fixed` calculado con `getBoundingClientRect()` del trigger y del tooltip (preferencia arriba, flip abajo si no cabe, clamp horizontal al viewport con margen de 8 px, separación de 4 px), aplicado exclusivamente con `element.style.setProperty("top", ...)` y `element.style.setProperty("left", ...)` vía `useLayoutEffect` — **cero atributos de estilo inline en JSX/HTML** (cumple CSP 023).
  - Estética: `bg-popover text-popover-foreground shadow-popover rounded-md px-2 py-1 text-xs pointer-events-none z-50`.
  - Interacción: retardo de ~400 ms en `pointerenter`/`mouseenter` (cancelado en `mouseleave` o `pointerdown`), apertura inmediata en `focus`, cierre en `blur` y al presionar `Escape` sin mover el foco (WCAG 1.4.13). Recalcula o cierra en `scroll`/`resize`.
- **`apps/web/src/shared/components/row-actions.tsx`** (DV-2, DV-3, FR-031..041):
  - Interfaz `RowAction` actualizada: agrega `icon: IconName`, `isPending?: boolean`, mantiene `id`, `label`, `onSelect(trigger)`, `isDestructive?: boolean`.
  - Si `actions.length === 0` devuelve `null` (FR-041).
  - Renderiza `<div role="group" aria-label={t("rowActions.group", { name })} className="inline-flex items-center justify-end gap-1">` con un `<Button variant="ghost" size="icon" className="size-8 rounded-md ...">` por acción (regulares primero, destructivas al final).
  - Destructivas (D-10(a)): `text-muted-foreground hover:bg-danger/10 hover:text-danger focus-visible:text-danger`.
  - Estado ocupado (FR-038): si `action.isPending === true`, muestra `<Icon name="loader" className="animate-spin motion-reduce:animate-none" />`, `aria-disabled="true"`, `aria-busy="true"`, e ignora clics adicionales.
  - Cada botón lleva `aria-label={t("rowActions.item", { action: action.label, name })}` y está envuelto en `<Tooltip label={action.label}>`.
  - Orden Tab natural (sin roving tabindex, FR-036) y entrega su propio `HTMLButtonElement` en `onSelect(buttonRef)` para que modales, `ConfirmDialog` y `ActionResultDialog` devuelvan el foco a ese botón exacto (DV-3).
- **Tablas alcanzadas** (D-4(a), D-9(a)):
  - `vault-page.tsx`: Rotar (`rotate-cw`), Probar conexión (`plug-zap`, con `isPending`), Revocar (`ban`, destructiva).
  - `clients-page.tsx` › Clientes: Nuevo producto (`package-plus`).
  - `clients-page.tsx` › Repositorios: Escanear (`scan-search`, con `isPending`), Editar repositorio (`pencil`, solo con `repositorios:editar`).
  - `integration-tables.tsx` › Conexiones Jira y Reglas de enrutamiento: Eliminar (`trash-2`, destructiva).
  - `knowledge-servers.tsx`: Sincronizar (`refresh-cw`, con `isPending`).
  - `proposal-list.tsx`: Ver (`eye`).
  - Menú de exportar de Actividad (`activity-filters.tsx`) NO se toca.

### 7.6 H6 — `ActionResultDialog` y celdas de tabla limpias — D-11(a), FR-042..049

- **`apps/web/src/shared/components/action-result-dialog.tsx`**:
  - Basado en `Dialog` de `packages/ui` con `role="alertdialog"`, tamaño `max-w-[400px] max-sm:w-[calc(100vw-32px)]`, `bg-popover`, `shadow-dialog`, overlay `bg-overlay`.
  - Props: `open`, `tone: "error" | "success" | "info"`, `title`, `description`, `technicalCode?: string | null`, `correlationId?: string | null`, `primaryAction?: { label: string; onSelect: () => void }`, `onClose: () => void`, `returnFocusTo: HTMLElement | null`.
  - Layout: pastilla `size-8 rounded-lg bg-muted` con ícono 16 px (`alert` en `text-danger`, `check` en `text-success`, `info` en `text-foreground`), título `text-base font-semibold`, descripción `text-[13px] leading-5 text-muted-foreground`, bloque discreto "Detalle técnico" (`font-mono text-xs`) con código y `correlationId` si existen, pie con acción contextual opcional y botón "Cerrar".
  - Foco (FR-044): al abrir enfoca "Cerrar" (o la acción contextual si es segura); Tab atrapado dentro; Escape y "Cerrar" cierran y devuelven foco a `returnFocusTo`. Cuando se pulsa "Asignar secreto" (FR-048), cierra primero `ActionResultDialog` sin competir por foco y abre `FormDialog` "Editar repositorio" pasando el mismo `returnFocusTo` (mitigación R6).
- **Limpieza de celdas (FR-045..047)**:
  - `clients-page.tsx`: quitar el render de resultado/error de escaneo dentro de la celda Acciones. Éxito → toast (`scan.succeeded.toast`, D-11(a)). Fallo → `ActionResultDialog` traduciendo `diagnostics.code` a su texto `scan.error.<code>` y ofreciendo acción contextual según FR-048 ("Asignar secreto" si `repo_auth_required` o sin secreto + permiso `repositorios:editar`; "Reintentar" si `git_host_unreachable`/`clone_timeout`/`clone_failed`; ninguna en `git_host_not_allowed`).
  - `vault-page.tsx`: quitar `role="status"` de prueba de conexión y `role="alert"` de `vault.revokeBlocked` dentro de la celda. Prueba exitosa → toast (D-11(a)). Prueba fallida y `vault.revokeBlocked` → `ActionResultDialog`.
  - `integration-tables.tsx`: quitar `integrations.connections.deleteBlocked` de la celda y mostrarlo en `ActionResultDialog` (igual para error al eliminar regla si ocurre tras cerrar `ConfirmDialog`).
  - `ProblemMessage`/`ListState` para carga de listas y toasts de guardado de 021/022 quedan intactos (FR-049).

### 7.7 Textos (`apps/web/src/locales/es-CL.json`) — FR-050

- Agregar todas las claves de la tabla de textos de la spec (`auth.mfa.*`, `auth.originRejected`, `auth.connectionError`, `auth.tooMany`, ayudas de formato `*.hint.*`, mensajes `validation.*`, `repos.fields.secret*`, `repos.secret.*`, `repos.actions.edit`, `scan.failed.title`, `scan.error.*`, `scan.succeeded.toast`, `actionResult.*`, `rowActions.group`, `rowActions.item`) y validar con `pnpm i18n:check`.

## 8. Cumplimiento de CSP estricta (023), seguridad y gates

- **CSP estricta (023 / FR-051)**:
  - Ningún atributo de estilo inline en JSX/HTML, ningún `<style>` inyectado, cero `'unsafe-inline'`.
  - `TotpQrCode`: solo atributos SVG de presentación (`fill`, `shape-rendering`).
  - `Tooltip`: posicionamiento por CSSOM (`element.style.setProperty`), nunca por atributo en HTML.
  - Verificado con 0 eventos `securitypolicyviolation` en `apps/web/e2e/csp` contra `deploy/web-server.mjs`.
- **Seguridad (`.specify/memory/security-guidelines.md`)**:
  - Escáner: cero filtración de tokens, stderr de git, rutas del servidor o existencia de hosts internos (protección SSRF preservada en `assertPublicGitHost`, FR-024).
  - CSRF/Origin: 403 solo devuelve `code: "origin_rejected" | "csrf_rejected"`, nunca `Origin`, `Host` ni `CORS_ORIGIN`.
  - TOTP: sin almacenamiento en web storage ni logs.
  - Permisos CASL: "Editar repositorio" y acción contextual "Asignar secreto" estrictamente condicionados a `repositorios:editar` en UI y validados en API.
- **Gates (FR-052)**:
  - `pnpm lint:fast`, `pnpm lint` (incluye `check-design-policy`, `check-colors`, `check-i18n`, `check-gate-gaming`, `check-new-deps`, `check-api-contract`, `check-component-tests`), `pnpm typecheck`, `pnpm openapi:check`, `pnpm casl`, `node scripts/check-spec-traceability.mjs --spec specs/026-ux-errors-actions`.
  - Sin cambios de umbrales ni omisiones de reglas.

## 9. Estrategia de pruebas y trazabilidad

- **Unitarias API y contratos**:
  - `apps/api/src/modules/repo-scanner/repo-scanner.spec.ts` y `git-host-dns.spec.ts`: cobertura de los 7 códigos nuevos + `secret_unavailable` + `secret_host_mismatch` + `clone_failed`, verificando ausencia de salida de git, tokens y rutas (026 AC-11).
  - `apps/api/src/http/http.spec.ts` y `apps/api/src/modules/auth/guards.spec.ts`: 403 `origin_rejected` y `csrf_rejected` sin filtrar `Origin`/`Host`, y 403 de permisos intacto (026 AC-15).
- **Unitarias servidor web**:
  - `apps/web/src/web-server-csp.spec.ts` (y/o `apps/web/e2e/proxy.spec.ts`): reenvío de `Host` en `forwardedHeaders`, login same-origin sin `CORS_ORIGIN` (026 AC-14), log de arranque y advertencia segura en 403 `origin_rejected`.
- **Unitarias y de componentes web (Vitest)**:
  - `qr-encoder.spec.ts` y `mfa-enrollment-page.test.tsx`: decodificación/vectores QR, guía de 3 pasos, copia Base32 sin espacios, fallback de portapapeles, `<details>` sin `<a href="otpauth:">` (026 AC-01, AC-02, AC-03).
  - `field-shell.test.tsx`, `use-modal-submit.test.tsx`, `secret-form.test.tsx` y pruebas de F1–F9/X1: `aria-invalid`, `aria-describedby`, ayudas permanentes, foco al primer error, 422 por campo, limpieza al corregir y ausencia de "Revisa los campos marcados." (026 AC-05..AC-10).
  - `tooltip.test.tsx`, `row-actions.test.tsx`, `action-result-dialog.test.tsx`, `vault-page.test.tsx`, `clients-page.test.tsx`, `integration-tables.test.tsx`, `login-page.test.tsx`: 401/403/429/5xx en login (026 AC-16), columna Secreto y selector/edición de repositorio (026 AC-12, AC-13), acciones por ícono, tooltip, `aria-busy`, foco y `ActionResultDialog` (026 AC-18..AC-27).
- **E2E funcionales y de accesibilidad (Playwright + axe)**:
  - Reescribir pruebas afectadas de menú `...` (`patterns-tables`, `patterns-forms`, `form-dialog*`, `toast`, `depth-surfaces`) de `menuitem` a botones de ícono con `{Acción} {nombre}`.
  - Cobertura E2E completa de 026 AC-01..AC-27 + AC-30 (axe `wcag2a`, `wcag2aa`, `wcag22aa` en claro/oscuro a 1440 y 375 px) y flujo principal marcado con `@critical`.
  - En 026 AC-01, decodificar el QR renderizado en Chromium (usando `BarcodeDetector` o decodificador en la prueba) comprobando igualdad exacta con `otpauthUri` y 0 atributos de estilo inline.
- **E2E CSP estricta (`apps/web/e2e/csp/`)**:
  - Ampliar `csp-views.spec.ts` y `csp-nonce.spec.ts` para recorrer enrolamiento TOTP con QR, modal con errores por campo, tooltip por mouse y teclado, y `ActionResultDialog` contra `deploy/web-server.mjs` con 0 eventos `securitypolicyviolation` (026 AC-28).
- **Baselines visuales (Playwright visual — 026 AC-31, solo en PC de Javier)**:
  - 5 existentes afectadas: `table-light-linux.png`, `toast-light-linux.png`, `form-dialog-light-linux.png`, `form-dialog-scroll-dark-linux.png`, `form-dialog-mobile-light-linux.png`.
  - 4 nuevas aprobadas en alcance (D-12(a)): `row-actions-icons-dark-linux.png`, `action-result-dialog-light-linux.png`, `mfa-qr-light-linux.png`, `form-field-error-light-linux.png`.
  - **Prohibido regenerar PNGs en la box o sin aprobación visual explícita de Javier**: en la box se implementan las pruebas visuales y se verifica sin `--update-snapshots` que solo difieren las previstas; la regeneración y revisión de imágenes se ejecuta en el PC de Javier.

## 10. Orden de implementación y verificación

1. **Fase 0**: Preparación y chequeo de rama/árbol limpio.
2. **Fase 1**: `packages/contracts` (`problem`, `scanner`, build y OpenAPI/api-contract).
3. **Fase 2**: `apps/api` (`ProblemFilter` 403 `code`, clasificación de escáner + tests API).
4. **Fase 3**: `deploy/web-server.mjs` (reenvío `Host`, logs seguros) + `README.md` + tests servidor.
5. **Fase 4**: `packages/ui` + `apps/web/src/icons` + componentes compartidos (`qr-encoder`, `TotpQrCode`, `FieldShell`, `useModalSubmit`, `Tooltip`, `RowActions`, `ActionResultDialog`, `ProblemMessage`).
6. **Fase 5**: Features de `apps/web` (MFA, login, formularios F1–F9 + X1, repositorios con Secreto + Editar, tablas y limpieza de celdas, `es-CL.json`).
7. **Fase 6**: Pruebas unitarias, E2E funcionales/axe y E2E CSP contra `deploy/web-server.mjs`.
8. **Fase 7**: Pruebas visuales (verificación en box; regeneración y aprobación de PNGs en el PC de Javier).
9. **Fase 8**: Cierre — agregar `--spec specs/026-ux-errors-actions` a `verify` en `package.json`, correr `pnpm verify` (con `nice -n 10 ionice -c 3` en tareas pesadas de la box) y `node scripts/check-gate-gaming.mjs --base origin/master`.

### Comandos de verificación

```bash
# bucle rápido
pnpm lint:fast && pnpm typecheck

# contratos y OpenAPI
pnpm --filter @agentlab/contracts build && pnpm openapi:check && node scripts/check-api-contract.mjs

# unitarias
pnpm --filter @agentlab/api test
pnpm --filter @agentlab/web test

# E2E CSP contra deploy/web-server.mjs
nice -n 10 ionice -c 3 pnpm --filter @agentlab/web exec playwright test --config playwright.csp.config.ts

# E2E funcionales
nice -n 10 ionice -c 3 pnpm --filter @agentlab/web exec playwright test

# trazabilidad y gates
node scripts/check-spec-traceability.mjs --spec specs/026-ux-errors-actions
node scripts/check-gate-gaming.mjs --base origin/master
node scripts/check-new-deps.mjs
pnpm i18n:check

# verificación completa (pesada en la box)
nice -n 10 ionice -c 3 pnpm verify
```

## 11. Commits, push, merge y PR

- **En la box**: NO se ejecutan `git commit`, `git push`, `git merge` ni creación de PR.
- **En el PC de Javier**: una vez verificadas las suites y aprobadas visualmente las baselines (5 actualizadas + 4 nuevas), agrupar toda la feature 026 en **un único commit** siguiendo Conventional Commits 1.0.0 (por ejemplo, `feat(web,api): improve error clarity, add TOTP QR and direct row actions`) y seguir el flujo habitual de PR/merge (`git merge --no-ff` cuando corresponda).

## 12. Riesgos y mitigaciones

- **R1 — Codificador QR propio**: riesgo de generar una matriz ilegible por lectores reales. *Mitigación*: cubrir versiones 1–10 en modo byte nivel M con vectores conocidos y decodificar el SVG renderizado en 026 AC-01.
- **R2 — Mensajes de git variables entre versiones/remotos**: *Mitigación*: `LC_ALL=C` ya forzado en `gitEnvironment`, patrones conservadores en `classifyGitCloneFailure` y `clone_failed` como último recurso, sin exponer stderr.
- **R3 — Tooltip recortado o con violación CSP**: *Mitigación*: portal a `document.body`, posicionamiento únicamente por CSSOM (`setProperty`), clamping al viewport, probado a 375 px con scroll horizontal y en E2E CSP (026 AC-28).
- **R4 — Reenvío de `Host` detrás de proxy externo**: *Mitigación*: mantener sin cambios `TRUST_UPSTREAM_PROXY` y `X-Forwarded-For`, y documentar el uso de `CORS_ORIGIN` en `README.md`.
- **R5 — Ancho de columna Acciones a 375 px**: *Mitigación*: botones `size-8` (32 px) con `gap-1` (4 px) caben holgados (hasta 3 íconos = 104 px) y se verifica `scrollWidth <= clientWidth` en 026 AC-19.
- **R6 — Encadenamiento de diálogos ("Asignar secreto")**: *Mitigación*: cerrar `ActionResultDialog` antes de abrir `FormDialog` y transferir explícitamente el `returnFocusTo` del botón de ícono original.

## 13. Verificado y no verificado en la planificación

- **Verificado**: estructura real de `packages/contracts`, `apps/api` (`CsrfGuard`, `ProblemFilter`, `repo-scanner`), `deploy/web-server.mjs`, `packages/ui`, `apps/web` (formularios F1–F9, X1, tablas, `RowActions`, `useModalSubmit`, `clients/api/clients.ts`, `icons/index.ts`, suites E2E/CSP/visual), scripts de `package.json` y reglas de `check-gate-gaming.mjs`.
- **No verificado en esta fase**: no se modificó código ni se ejecutaron tests de aplicación o navegador (corresponde a Desarrollador Specs); no se tocaron `.env*` ni `.agentlab/`.

## 14. Preguntas de plan

No hay dudas bloqueantes para pasar a Desarrollador Specs. Solo dos micro-defaults de implementación quedan documentados por transparencia:

1. **Íconos adicionales en `apps/web/src/icons/index.ts`**: para la acción "Ver" de Fábrica MCP (D-4(a)) se usa `eye` y para copiar clave/enlace en MFA se usa `copy` (ambos de `lucide-react`, 0 dependencias nuevas).
2. **Tipado del campo `code` en `problemResponseSchema` (D-8(a))**: se usa `z.enum(PROBLEM_CODES).optional()` con `PROBLEM_CODES = ["origin_rejected", "csrf_rejected"] as const` para dar tipado fuerte y contrato OpenAPI explícito.
