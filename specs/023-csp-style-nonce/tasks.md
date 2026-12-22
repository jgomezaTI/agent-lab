# Tareas: CSP estricta sin `style-src 'unsafe-inline'` mediante nonce por respuesta (spec 023)

**Spec**: `specs/023-csp-style-nonce/spec.md` (aprobada por Javier el 2026-12-22 17:11 UTC-3, defaults D-1..D-8) | **Plan**: `specs/023-csp-style-nonce/plan.md` | **Base**: `master` `41f44ad`
**Para**: el Desarrollador Specs. Se trabaja en el computador de los bots, en `/workspace/agentlab-023-csp-style-nonce`.

## Registro de decisiones

| Fecha (UTC-3) | Origen | Decisión |
| --- | --- | --- |
| 2026-12-22 17:11 | Javier, vía Haru | "Aprobar spec 023 con los defaults y pasar a Planificador Specs" (D-1..D-8). |
| 2026-12-22 | Javier (regla nueva) | Commits agrupados por feature completa: un solo commit para toda la 023. |
| 2026-12-22 | Javier (regla vigente) | Commits, pushes, merges (`git merge --no-ff`) y PRs en el PC de Javier cuando corresponda; en el computador de los bots no se hace commit, push, merge ni PR. |

## Reglas de trabajo (todas las tareas)

1. Trabajar solo en `/workspace/agentlab-023-csp-style-nonce`. No tocar `master` ni `testing`. Si `git status` muestra cambios ajenos, detenerse y avisar.
2. No abrir `.env*`, `deploy/staging.env` ni `.agentlab/`. El entorno local, si hace falta, se carga solo con `scripts/with-env-local.sh`.
3. **Commits**: no hacer commit por tarea. Todas las tareas quedan como cambios sin commit en el árbol de trabajo y forman **un único commit de la feature 023**, que se hace en el PC de Javier cuando él lo indique (encabezado propuesto: `fix(deploy): serve strict CSP with per-response style nonce`). Desde el computador de los bots no se hace commit, push, merge ni PR. Cada tarea igual deja `pnpm lint:fast`, `pnpm typecheck` y las unitarias de `apps/web` en verde.
4. Sin dependencias nuevas, directas ni transitivas declaradas. `get-nonce` no se importa ni se declara (D-3).
5. Sin comentarios que desactiven reglas de lint o comprobaciones de TypeScript, sin pruebas omitidas ni exclusivas, sin actualizar baselines. Las pruebas citan su criterio como `023 AC-NN` en el nombre.
6. Código, comentarios y nombres de prueba en inglés; documentos de la spec en español (D-1).
7. Trabajo pesado (`pnpm lint`, build, Playwright, `verify`): `nice -n 19 ionice -c 3`, uno a la vez, con log en `~/.cache/agentlab-023/<nombre>.log`.
8. Solo `deploy/web-server.mjs` aplica la CSP (D-8). No cambiar `vite.config.ts` ni las suites existentes contra `vite preview`, salvo excluir `e2e/csp/**` de `playwright.config.ts`.
9. `security-guidelines.md` manda si hay conflicto. Nunca servir el marcador literal ni volver a `'unsafe-inline'`.

## Fase 0: Preparación

- [x] **T001** Confirmar la base y registrar la línea base
  - **Etiquetas**: preparación | **Depende de**: ninguna
  - **Archivos**: `~/.cache/agentlab-023/base.log` (fuera del repo)
  - **Pasos**: `git status --short` solo debe mostrar `specs/023-csp-style-nonce/`; `git rev-parse --short HEAD` = `41f44ad` o posterior en `master`; `pnpm install --frozen-lockfile` si falta `node_modules`; correr `pnpm lint:fast`, `pnpm typecheck`, `pnpm --filter @agentlab/web test`, `node scripts/check-gate-gaming.mjs` y guardar las salidas.
  - **Terminado cuando**: línea base guardada y en verde.

- [x] **T002** Trazabilidad de la spec 023 en `verify`
  - **Etiquetas**: preparación, SC-007 | **Depende de**: T001
  - **Archivos**: `package.json` (script `verify`: agregar `node scripts/check-spec-traceability.mjs --spec specs/023-csp-style-nonce` después de la línea de 022).
  - **Terminado cuando**: `node scripts/check-spec-traceability.mjs --spec specs/023-csp-style-nonce` corre; antes de escribir pruebas lista 023 AC-01..AC-13 como sin test, lo que es esperable hasta T060.

## Fase 1: Servidor web (`deploy/web-server.mjs`)

- [x] **T010** Políticas CSP, nonce y modo `CSP_MODE`
  - **Etiquetas**: FR-001, FR-007, FR-008, FR-009, FR-017, D-2, D-4, D-7 | **Depende de**: T001
  - **Archivos**: `deploy/web-server.mjs`
  - **Pasos**: importar `randomBytes` de `node:crypto`; constantes para la política vigente, la estricta sin nonce y la estricta con nonce (plan §3.4), con la opción estricta de D-2; función `createNonce()` = `randomBytes(16).toString("base64")`; leer `process.env.CSP_MODE`: ausente, vacío o `enforce` → aplicado; `report-only` → vigente aplicada + nueva en `Content-Security-Policy-Report-Only`; otro valor → mensaje claro en `stderr` y salida distinta de 0 antes de escuchar. Función que arma las cabeceras de seguridad por tipo de respuesta (HTML con nonce / no HTML sin nonce). Documentar `CSP_MODE` en el comentario de cabecera.
  - **Terminado cuando**: las funciones existen y el servidor arranca igual que antes con `CSP_MODE` ausente.

- [x] **T011** Respuestas HTML con nonce y `no-store`
  - **Etiquetas**: FR-001, FR-002, FR-003, FR-004, D-6 | **Depende de**: T010
  - **Archivos**: `deploy/web-server.mjs`
  - **Pasos**: en `serveStatic`, si el archivo resuelto es `join(PUBLIC_DIR, "index.html")`, leerlo con `readFile`, generar nonce, reemplazar el único `__CSP_NONCE__`, responder con la CSP del modo, `cache-control: no-store`, `content-length` en bytes y sin cuerpo en `HEAD`. El resto sigue con `createReadStream`; `/assets/*` conserva `immutable` y los demás estáticos `no-cache`.
  - **Terminado cuando**: prueba manual con `curl -I` sobre una copia temporal muestra nonce distinto por pedido y `no-store` en `/`.

- [x] **T012** Validación del marcador: fallo al arrancar y 500 en runtime (D-5)
  - **Etiquetas**: FR-006, D-5 | **Depende de**: T011
  - **Archivos**: `deploy/web-server.mjs`
  - **Pasos**: exportar `countNonceMarkers(html)`; al arrancar como módulo principal, antes de `listen`, fallar si `public/index.html` no se puede leer o no tiene exactamente un marcador; en runtime, si una respuesta HTML no tiene exactamente un marcador, responder 500 `text/plain` con CSP estricta sin nonce y `no-store`. Nunca servir el marcador ni `'unsafe-inline'`.
  - **Terminado cuando**: implementado; cubierto por T014.

- [x] **T013** CSP estricta sin nonce en respuestas no HTML (D-7)
  - **Etiquetas**: FR-003, FR-009, D-7 | **Depende de**: T010
  - **Archivos**: `deploy/web-server.mjs`
  - **Pasos**: usar las cabeceras nuevas en estáticos, `/healthz`, 404, 502/504 del proxy y el `catch` de `serveStatic`. No tocar las respuestas `/api/*` reenviadas. Revisar largo del archivo (≤ 300 líneas; si no, plan §3.8).
  - **Terminado cuando**: ninguna respuesta propia lleva `'unsafe-inline'` en modo `enforce`.

- [x] **T014** Pruebas unitarias del servidor
  - **Etiquetas**: 023 AC-01, AC-02, AC-03, AC-04, AC-05, AC-12, SC-001 | **Depende de**: T011, T012, T013
  - **Archivos**: `apps/web/src/web-server-csp.spec.ts` (nuevo)
  - **Pasos**: por caso, directorio temporal con copia de `deploy/web-server.mjs` y `public/` de prueba; lanzar `node <tmp>/web-server.mjs` con `WEB_PORT` libre; pedir con `fetch`; cerrar. Casos:
    - `023 AC-01`: dos `GET /` con nonce distinto; nonce decodificado ≥ 16 bytes; nonce de la cabecera = nonce de la meta; sin `__CSP_NONCE__`; 100 respuestas con nonce único (SC-001).
    - `023 AC-02`: `/clients`, `/activity`, `/index.html` y una ruta inexistente sin extensión devuelven HTML con nonce coherente; un asset, `/theme-init.js`, `/healthz` y un archivo inexistente con extensión no traen nonce ni marcador.
    - `023 AC-03`: HTML con `no-store`; asset con `public, max-age=31536000, immutable`.
    - `023 AC-04`: `index.html` sin marcador o con dos: el proceso sale distinto de 0 al arrancar; si el archivo cambia después de arrancar, la respuesta es 500 sin marcador ni `'unsafe-inline'`.
    - `023 AC-05`: en todas las respuestas la CSP aplicada no tiene `'unsafe-inline'`, autoriza estilos de elemento solo con `'self'` o nonce, y conserva `default-src 'self'`, `img-src 'self' data:`, `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'`, `nosniff`, `no-referrer` y `DENY`; `HEAD /` trae la misma CSP que `GET /`.
    - `023 AC-12`: `CSP_MODE` ausente, `enforce` y `report-only` dan las cabeceras definidas (en `report-only`, vigente aplicada y nueva en `Report-Only`, con nonce en HTML); un valor inválido impide arrancar.
  - **Terminado cuando**: `pnpm --filter @agentlab/web exec vitest run src/web-server-csp.spec.ts` en verde.

## Fase 2: Aplicación web

- [x] **T020** Marcador en `apps/web/index.html`
  - **Etiquetas**: FR-011, D-3 | **Depende de**: T001
  - **Archivos**: `apps/web/index.html`
  - **Pasos**: agregar `<meta name="csp-nonce" content="__CSP_NONCE__" />` en `<head>`, antes de `<script src="/theme-init.js">`.
  - **Terminado cuando**: `pnpm --filter @agentlab/web build` produce `dist/index.html` con exactamente un `__CSP_NONCE__`.

- [x] **T021** Entrega del nonce antes de montar React
  - **Etiquetas**: FR-012, FR-015, FR-016, D-3, 023 AC-06, AC-11 | **Depende de**: T020
  - **Archivos**: `apps/web/src/csp-nonce.ts` (nuevo), `apps/web/src/main.tsx`, `apps/web/src/csp-nonce.spec.ts` (nuevo, jsdom)
  - **Pasos**: módulo con efecto al importarse que lee `meta[name="csp-nonce"]` y asigna `globalThis.__webpack_nonce__` solo si hay un valor no vacío distinto del marcador; declarar el global para TypeScript; `import "./csp-nonce";` como primera importación de `main.tsx`. Pruebas: meta con nonce → global asignado; meta ausente, vacía o con el marcador → global sin tocar y sin error.
  - **Terminado cuando**: `vitest run src/csp-nonce.spec.ts` en verde; `pnpm typecheck` en verde.

- [x] **T022** Nonce en `SelectViewport` de `packages/ui`
  - **Etiquetas**: FR-013, 023 AC-07 | **Depende de**: T021
  - **Archivos**: `packages/ui/src/components/select.tsx`, `apps/web/src/shared/components/select-nonce.test.tsx` (nuevo, jsdom)
  - **Pasos**: pasar `nonce={globalThis.__webpack_nonce__}` a `SelectPrimitive.Viewport`. Prueba de componente (`Select` no se usa en la app, así que AC-07 se cubre aquí): abrir `Select` con nonce global y comprobar que el `<style>` del viewport tiene esa propiedad `nonce`; sin nonce global, sin `nonce`.
  - **Terminado cuando**: prueba en verde.

## Fase 3: Arnés E2E contra `deploy/web-server.mjs` y medición temprana de 023 AC-10

- [x] **T030** Configuración Playwright CSP
  - **Etiquetas**: FR-018, FR-019 | **Depende de**: T012, T013, T021
  - **Archivos**: `apps/web/playwright.csp.config.ts` (nuevo), `apps/web/e2e/csp/serve-csp.mjs` (nuevo), `apps/web/e2e/csp/csp-helpers.ts` (nuevo), `apps/web/playwright.config.ts` (agregar `**/csp/**` a `testIgnore`), `apps/web/tsconfig.json` (incluir la configuración nueva si hace falta)
  - **Pasos**: lanzador que copia el servidor a un temporal, copia `apps/web/dist` a `<tmp>/public` y lo ejecuta con `WEB_PORT` y `CSP_MODE`; `webServer` construye con `vite build` y levanta el lanzador; sin `globalSetup` de base de datos; puerto libre con `freePort` de `apps/web/e2e/ports.ts`; helpers que registran `securitypolicyviolation` con `page.addInitScript` antes de cargar, recogen errores de consola de CSP, leen el nonce de cabecera y meta, leen `.nonce` de cada `<style>` y aplican `mockApi`.
  - **Terminado cuando**: una prueba mínima carga `/` desde el servidor y confirma que la respuesta trae CSP con nonce (así se prueba que no corre contra `vite preview`).

- [x] **T031** Medición temprana de 023 AC-10 en Chromium
  - **Etiquetas**: 023 AC-10, FR-010, D-2 | **Depende de**: T030, T022
  - **Archivos**: `apps/web/e2e/csp/csp-views.spec.ts` (nuevo; la misma prueba queda como cobertura permanente de AC-10), `specs/023-csp-style-nonce/medicion-ac-10.md` (nuevo)
  - **Pasos**: con modo `enforce` y la opción estricta de D-2, recorrer en Chromium el plan §5: inicio de sesión y las 8 rutas; `FormDialog` "Nuevo cliente"; `ConfirmDialog`; menú "Menú" a 390 px; `DropdownMenu` de fila y filtros de Actividad; toasts de éxito y error; claro/oscuro; recarga SPA. Registrar por paso violaciones totales, violaciones `style-src-attr`, `<style>` sin nonce, `data-scroll-locked` y posición de menús. Escribir `medicion-ac-10.md`.
  - **Terminado cuando**: medición documentada y clasificada según el árbol de decisión del plan §5.1.

- [x] **T032** Decisión D-2 (parada condicional)
  - **Etiquetas**: D-2, FR-008, FR-010 | **Depende de**: T031
  - **Archivos**: `specs/023-csp-style-nonce/medicion-ac-10.md`; solo si aplica, `deploy/web-server.mjs` y "Desviaciones justificadas" de `spec.md`
  - **Pasos**:
    - Violaciones `style-src` / `style-src-elem` o `<style>` sin nonce → corregir la entrega del nonce (T021) y repetir T031.
    - 0 violaciones `style-src-attr` → queda D-2 (a): `style-src 'self' 'nonce-<nonce>'`. Seguir a T040.
    - Alguna violación `style-src-attr` → **detenerse**. No aplicar el fallback. Avisar a Haru con la medición y la propuesta D-2 (b) (`style-src 'self'; style-src-elem 'self' 'nonce-<nonce>'; style-src-attr 'unsafe-inline'`). Solo con aprobación explícita de Javier se aplica el fallback, se registra la desviación en `spec.md` y se ajustan las pruebas de AC-05.
  - **Terminado cuando**: la directiva definitiva queda registrada en `medicion-ac-10.md`.

## Fase 4: Pruebas E2E de la CSP

- [x] **T040** Nonce en overlays, bloqueo de scroll y `<style>` inyectados
  - **Etiquetas**: 023 AC-01, AC-06, AC-08 | **Depende de**: T032
  - **Archivos**: `apps/web/e2e/csp/csp-nonce.spec.ts` (nuevo)
  - **Pasos**: `023 AC-01` dos cargas con nonce distinto y cabecera = meta; `023 AC-06` abrir cada `FormDialog` de 022 alcanzable, `ConfirmDialog`, "Menú" bajo 1024 px, `DropdownMenu` de fila y filtros de Actividad: cada `<style>` con el nonce de la respuesta, `body[data-scroll-locked]` mientras está abierto y sin él al cerrar, 0 violaciones; `023 AC-08` insertar desde la prueba un `<style>` sin nonce y otro con nonce distinto: violación y regla no aplicada; uno con el nonce correcto: aplicado sin violación.
  - **Terminado cuando**: `playwright test --config playwright.csp.config.ts` en verde.

- [x] **T041** Recorrido de vistas sin regresiones
  - **Etiquetas**: 023 AC-09, AC-10 | **Depende de**: T032
  - **Archivos**: `apps/web/e2e/csp/csp-views.spec.ts`
  - **Pasos**: `023 AC-09`: inicio de sesión y las 8 rutas con 0 violaciones; `DropdownMenu` abierto junto a su disparador y dentro del viewport; toast visible igual que antes. Mantener la aserción de `023 AC-10` (0 violaciones `style-src-attr`, salvo fallback aprobado).
  - **Terminado cuando**: en verde.

- [x] **T042** Modo `report-only` en el navegador
  - **Etiquetas**: 023 AC-12, FR-017, D-4 | **Depende de**: T032
  - **Archivos**: `apps/web/e2e/csp/csp-report-only.spec.ts` (nuevo), `apps/web/playwright.csp.config.ts`
  - **Pasos**: segundo servidor con `CSP_MODE=report-only`: la respuesta trae la vigente en `Content-Security-Policy` y la nueva en `Content-Security-Policy-Report-Only` con el nonce de la meta; la app carga y abre un diálogo.
  - **Terminado cuando**: en verde.

## Fase 5: Suites existentes y visual

- [x] **T050** Suites existentes sin nonce (`vite preview`)
  - **Etiquetas**: 023 AC-11, FR-015, SC-005 | **Depende de**: T021, T022
  - **Archivos**: `apps/web/src/dependency-scope.spec.ts` (agregar la cita `023` a la prueba de conteo de dependencias, sin cambiar números)
  - **Pasos**: correr unitarias de `apps/web` y la suite Playwright existente; confirmar que sin nonce no hay errores de consola y que `e2e/csp` no corre en esa suite.
  - **Terminado cuando**: en verde.

- [x] **T051** Comparación visual
  - **Etiquetas**: 023 AC-13, SC-005 | **Depende de**: T040, T041
  - **Archivos**: ninguno (solo comparación)
  - **Pasos**: en el PC de Javier, `playwright test --config playwright.visual.config.ts` sin actualizar snapshots; registrar el resultado. Si hay diferencias, detenerse y avisar; solo Javier aprueba baselines nuevas. Para que la trazabilidad cuente 023 AC-13, la prueba de recorrido de T041 en `apps/web/e2e/csp/csp-views.spec.ts` lleva `023 AC-13` en el nombre y comprueba que las vistas principales cargan con los estilos aplicados (fondo y fuente computados distintos del valor por defecto del navegador); la comparación de PNG queda como verificación registrada aparte.
  - **Terminado cuando**: visual sin diferencias, o decisión de Javier registrada.
  - **Resultado**: en el PC de Javier, la primera corrida dio 14/15: falló `020 AC-16 login-light`
    (27446 píxeles, ratio 0.03) porque la baseline del 2026-12-16 no incluía el campo TOTP agregado por `bafd756`
    (MFA, ya en `master`), ajeno a la 023. Javier aprobó regenerar `login-light-linux.png` el 2026-12-22 19:31 (UTC-3);
    se regeneró solo esa baseline y la corrida completa sin `--update-snapshots` dio **15/15 passed**.

## Fase 6: Cierre

- [x] **T060** Verificación final y entrega sin commit
  - **Etiquetas**: SC-006, SC-007 | **Depende de**: todas
  - **Pasos**: `pnpm lint:fast`, `pnpm lint`, `pnpm typecheck`, unitarias, Playwright CSP, `node scripts/check-gate-gaming.mjs`, `node scripts/check-spec-traceability.mjs --spec specs/023-csp-style-nonce` (13 AC cubiertos), `node scripts/check-new-deps.mjs` (nada nuevo) y auditoría de alcance: `git status --short` solo con los archivos previstos. `pnpm verify` completo, `verify:e2e` y visual en el PC de Javier. Entregar lista de archivos, resultados y mensaje de commit propuesto para **un solo commit de la feature**. No hacer commit, push, merge ni PR desde el computador de los bots.
  - **Terminado cuando**: todo en verde y entrega hecha a Haru.

## Verificación

```
# rápido
pnpm lint:fast && pnpm typecheck && pnpm --filter @agentlab/web test

# unitarias nuevas
pnpm --filter @agentlab/web exec vitest run src/web-server-csp.spec.ts src/csp-nonce.spec.ts src/shared/components/select-nonce.test.tsx

# E2E CSP contra deploy/web-server.mjs
nice -n 19 ionice -c 3 pnpm --filter @agentlab/web exec playwright test --config playwright.csp.config.ts --workers=1

# gates
node scripts/check-gate-gaming.mjs
node scripts/check-spec-traceability.mjs --spec specs/023-csp-style-nonce
git status --short
```

## Commits

- Un solo commit para toda la 023 (regla de Javier del 2026-12-22: agrupar por feature completa).
- El commit, el push, el merge (`git merge --no-ff`, nunca squash) y el PR se hacen en el PC de Javier cuando él lo indique. En el computador de los bots se dejan los cambios listos y verificados, sin commit.

## Cobertura

### Requisitos funcionales

| FR | Tareas |
| --- | --- |
| FR-001 | T010, T011, T014, T040 |
| FR-002 | T011, T014, T040 |
| FR-003 | T011, T013, T014 |
| FR-004 | T011, T014 |
| FR-005 | T010-T013, T060 |
| FR-006 | T012, T014 |
| FR-007 | T010, T014, T040 |
| FR-008 | T010, T032 |
| FR-009 | T010, T013, T014 |
| FR-010 | T031, T032 |
| FR-011 | T020 |
| FR-012 | T021 |
| FR-013 | T021, T022, T040 |
| FR-014 | T020, T041 |
| FR-015 | T021, T050 |
| FR-016 | T021, T060 |
| FR-017 | T010, T014, T042 |
| FR-018 | T030 |
| FR-019 | T030, T031 |

### Criterios de aceptación

| AC | Implementación | Pruebas unitarias | Pruebas E2E (Playwright contra `deploy/web-server.mjs`) |
| --- | --- | --- | --- |
| 023 AC-01 | T010, T011 | T014 `apps/web/src/web-server-csp.spec.ts` | T040 `apps/web/e2e/csp/csp-nonce.spec.ts` |
| 023 AC-02 | T011, T013 | T014 `apps/web/src/web-server-csp.spec.ts` | — (cubierto por unitarias HTTP) |
| 023 AC-03 | T011 | T014 `apps/web/src/web-server-csp.spec.ts` | — |
| 023 AC-04 | T012 | T014 `apps/web/src/web-server-csp.spec.ts` | — |
| 023 AC-05 | T010, T013, T032 | T014 `apps/web/src/web-server-csp.spec.ts` | T042 (cabeceras en el navegador) |
| 023 AC-06 | T021 | T021 `apps/web/src/csp-nonce.spec.ts` | T040 `apps/web/e2e/csp/csp-nonce.spec.ts` |
| 023 AC-07 | T022 | T022 `apps/web/src/shared/components/select-nonce.test.tsx` | — (`Select` no se usa en la app) |
| 023 AC-08 | T010, T011 | — | T040 `apps/web/e2e/csp/csp-nonce.spec.ts` |
| 023 AC-09 | T010-T021 | — | T041 `apps/web/e2e/csp/csp-views.spec.ts` |
| 023 AC-10 | T031, T032 | — | T031 / T041 `apps/web/e2e/csp/csp-views.spec.ts` |
| 023 AC-11 | T021 | T021 `apps/web/src/csp-nonce.spec.ts`, T050 suites existentes | T050 suite existente contra `vite preview` |
| 023 AC-12 | T010 | T014 `apps/web/src/web-server-csp.spec.ts` | T042 `apps/web/e2e/csp/csp-report-only.spec.ts` |
| 023 AC-13 | — | — | T051 comparación visual (PC de Javier) + cita en T041 |

### Decisiones

| Id | Tareas |
| --- | --- |
| D-1 | Todas (documentos en español) |
| D-2 | T010, T031, T032, T041 |
| D-3 | T020, T021 |
| D-4 | T010, T014, T042 |
| D-5 | T012, T014 |
| D-6 | T011, T014 |
| D-7 | T013, T014 |
| D-8 | T030, T050 |

### Criterios de éxito

| SC | Tareas |
| --- | --- |
| SC-001 | T014 |
| SC-002 | T014, T032 |
| SC-003 | T040, T041 |
| SC-004 | T040 |
| SC-005 | T050, T051 |
| SC-006 | T050, T060 |
| SC-007 | T002, T060 |

**Total: 19 tareas** (Fase 0: 2; Fase 1: 5; Fase 2: 3; Fase 3: 3; Fase 4: 3; Fase 5: 2; Fase 6: 1). Única parada humana: T032, y solo si la medición encuentra violaciones `style-src-attr`; T051 se detiene solo si hay diferencias visuales.
