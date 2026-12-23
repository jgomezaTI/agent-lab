# Plan de implementación: CSP estricta sin `style-src 'unsafe-inline'` mediante nonce por respuesta (spec 023)

**Rama**: `023-csp-style-nonce` (no creada; la implementación parte de `master` `41f44ad`) | **Fecha**: 2026-12-22 | **Spec**: `specs/023-csp-style-nonce/spec.md`
**Planificador**: Planificador Specs. **Modo**: solo planificación. Se leyó el código; no se compiló, instaló, ejecutó ni hizo commit de nada, salvo los gates de solo lectura indicados en §12.
**Stack**: `nestjs-react`. Solo `deploy/web-server.mjs`, `apps/web/index.html`, `apps/web/src` y `packages/ui/src/components/select.tsx`, más pruebas y configuración de pruebas. Sin cambios de API, contratos, base de datos, rutas ni permisos.

## Registro de decisiones

| Fecha (UTC-3) | Origen | Decisión | Efecto en este plan |
| --- | --- | --- | --- |
| 2026-12-22 17:11 | Javier, vía Haru | "Aprobar spec 023 con los defaults y pasar a Planificador Specs" (D-1..D-8). | Todas las tareas usan esos defaults (§1.1). La aprobación quedó registrada en `spec.md`. |
| 2026-12-22 | Javier (regla nueva de commits) | Agrupar los commits por feature completa, no un commit por cambio o iteración chica, para que los deploys queden limpios. | §10: un solo commit para toda la 023. |
| 2026-12-22 | Javier (regla vigente) | Commits, pushes, merges (`git merge --no-ff`) y PRs se hacen en el PC de Javier cuando corresponda. | §10: el Desarrollador deja los cambios listos y verificados en el computador de los bots, sin commit, push, merge ni PR. |
| 2026-12-22 | Javier (regla vigente) | Sin dependencias nuevas sin aprobación explícita. | §7: ninguna dependencia nueva; `get-nonce` no se declara como directa (D-3). |

## 1. Resumen

`deploy/web-server.mjs` deja de enviar `style-src 'self' 'unsafe-inline'`. En cada respuesta HTML genera un nonce nuevo de 128 bits con `crypto.randomBytes`, lo pone en la cabecera CSP (`style-src 'self' 'nonce-<nonce>'`) y lo escribe en `<meta name="csp-nonce" content="…">` del `index.html` servido. Antes de montar React, `apps/web` lee esa meta y asigna el nonce a `globalThis.__webpack_nonce__`, que es lo que lee `get-nonce` 1.0.1 cuando `react-style-singleton` crea el `<style>` del bloqueo de scroll. Las respuestas HTML salen con `Cache-Control: no-store`; las que no son HTML llevan la misma política estricta sin nonce. Una variable de entorno (`CSP_MODE`) permite observar la política nueva con `Content-Security-Policy-Report-Only` sin dejar de aplicar la vigente. Si el `index.html` construido no tiene exactamente un marcador, el servidor no arranca.

La directiva definitiva de D-2 se cierra solo después de la **medición temprana de 023 AC-10** en Chromium contra `deploy/web-server.mjs` (§5).

### 1.1 Decisiones aprobadas (defaults D-1..D-8)

| Id | Decisión aprobada | Cómo la aplica este plan |
| --- | --- | --- |
| **D-1** | Spec y artefactos en español (como 018-022). | Este plan y `tasks.md` están en español. Código, comentarios y nombres de test en inglés, como el resto del repo. `.specify/memory/language-policy.md` pide artefactos en inglés; rige la decisión explícita de Javier. |
| **D-2** | `style-src 'self' 'nonce-…'` sin `'unsafe-inline'` si 023 AC-10 en Chromium da 0 violaciones `style-src-attr`; si hay, fallback `style-src 'self'; style-src-elem 'self' 'nonce-…'; style-src-attr 'unsafe-inline'` como desviación documentada. | Se implementa primero la opción estricta. La medición temprana (§5) decide. El fallback solo se aplica con aprobación explícita de Javier (spec FR-010 y "Desviaciones justificadas"). |
| **D-3** | Leer `<meta name="csp-nonce">` antes de montar React y asignarlo a `globalThis.__webpack_nonce__`, sin dependencias nuevas. | §4. Módulo propio `apps/web/src/csp-nonce.ts`, importado primero en `main.tsx`. |
| **D-4** | Variable de entorno en `deploy/web-server.mjs` para el modo `Report-Only`; `enforce` por defecto; valor inválido impide arrancar. | §3.4. Variable `CSP_MODE` con valores `enforce` (por defecto) y `report-only`. |
| **D-5** | Marcador ausente o duplicado en `index.html`: fallar al arrancar (y 500 en runtime); nunca servir el marcador ni caer a `'unsafe-inline'`. | §3.3. |
| **D-6** | `Cache-Control: no-store` en respuestas HTML. | §3.5. |
| **D-7** | Misma CSP estricta sin nonce en respuestas no HTML (assets, `/healthz`, 404, errores de proxy). | §3.6. |
| **D-8** | Solo `deploy/web-server.mjs`; `vite dev` y `vite preview` fuera de alcance. | Sin cambios en `vite.config.ts`. La app sin nonce sigue funcionando (023 AC-11). |

## 2. Entradas

- `specs/023-csp-style-nonce/spec.md` (aprobada, D-1..D-8).
- `AGENTS.md`, `.specify/memory/constitution.md`, `.specify/memory/security-guidelines.md`, `.specify/memory/language-policy.md`.
- Formato de referencia: `specs/022-form-modals/plan.md` y `tasks.md` (estructura, campos por tarea, tablas de cobertura), traducido al español por D-1.
- Código leído en `41f44ad`: `deploy/web-server.mjs`, `deploy/Dockerfile.web`, `deploy/docker-compose.mas.yml`, `apps/web/index.html`, `apps/web/src/main.tsx`, `apps/web/vite.config.ts`, `apps/web/vitest.config.ts`, `apps/web/playwright*.config.ts`, `apps/web/e2e/`, `packages/ui/src/components/select.tsx`, `package.json` raíz y de `apps/web`, `scripts/check-gate-gaming.mjs`, `scripts/check-spec-traceability.mjs`, `scripts/check-env-example.mjs`.
- Dependencias instaladas leídas en `/workspace/agentlab/node_modules/.pnpm` (mismas versiones que el lockfile): `get-nonce` 1.0.1, `react-style-singleton` 2.2.3, `@radix-ui/react-select` 2.4.1 y `@radix-ui/react-menu` 2.2.1.

## 3. Arquitectura del servidor web (`deploy/web-server.mjs`)

### 3.1 Estado actual (verificado en `41f44ad`)

- 140 líneas, solo módulos nativos (`node:fs`, `node:fs/promises`, `node:http`, `node:path`).
- `SECURITY_HEADERS` fija `content-security-policy: default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'` y se copia en **todas** las respuestas propias: estáticos, fallback SPA, 404, `/healthz`, errores del proxy (502/504) y el `catch` de `serveStatic`. Las respuestas `/api/*` reenvían las cabeceras de la API sin tocar.
- `serveStatic`: resuelve el archivo con `publicPath`; si no existe y la ruta no tiene extensión, sirve `index.html` (fallback SPA). Transmite con `createReadStream` sin transformar. `/assets/*` sale con `public, max-age=31536000, immutable`; el resto, incluido `index.html`, con `no-cache`. `HEAD` responde sin cuerpo.
- `PUBLIC_DIR = resolve(import.meta.dirname, "public")`: el directorio público está **junto al archivo del servidor**. En la imagen, `deploy/Dockerfile.web` copia `apps/web/dist` a `/app/public` y `deploy/web-server.mjs` a `/app/web-server.mjs`. **Consecuencia para las pruebas**: para servir `apps/web/dist` hay que copiar el servidor a un directorio temporal con `public/` al lado (§6.3). No se agrega una variable para cambiar `PUBLIC_DIR`.
- El servidor solo escucha si es el módulo principal (`import.meta.url === file://${process.argv[1]}`), así que se puede importar desde una prueba sin abrir puerto.
- `deploy/**` y `**/*.mjs` están fuera de ESLint y oxlint (`eslint.config.js`, `.oxlintrc.json`). Igual se respetan a mano los límites del repo: archivo ≤ 300 líneas, funciones ≤ 60 líneas, ≤ 3 parámetros, complejidad ≤ 10.

### 3.2 Marcador y plantilla

- Marcador: el literal `__CSP_NONCE__`, dentro de `<meta name="csp-nonce" content="__CSP_NONCE__" />` en `apps/web/index.html`, en `<head>`, antes de `<script src="/theme-init.js">`.
- El nonce en base64 (`A-Za-z0-9+/=`) no necesita escape dentro del atributo ni dentro de la cabecera.
- Vite conserva las etiquetas `<meta>` de `index.html` al construir (solo reescribe `<script type="module" src="/src/main.tsx">` y agrega los `<link>` y `<script>` del bundle). La tarea de medición confirma que `apps/web/dist/index.html` tiene exactamente un `__CSP_NONCE__`.
- **Respuesta HTML** = el archivo servido es `join(PUBLIC_DIR, "index.html")`: `/`, `/index.html` y el fallback SPA. Cualquier otro `.html` que existiera en `public/` no se reescribe y sale con la CSP estricta sin nonce (no hay otros hoy).

### 3.3 Validación del marcador (D-5)

- **Al arrancar** (solo cuando el módulo es el principal, antes de `listen`): leer `public/index.html` y contar `__CSP_NONCE__`. Si el archivo no se puede leer o el conteo no es exactamente 1, escribir un mensaje claro en `stderr` (sin contenido del HTML) y salir con código distinto de 0. Vale en los dos modos de `CSP_MODE`.
- **En runtime**: cada respuesta HTML lee `index.html` con `readFile` (archivo chico; así un cambio posterior al arranque también se detecta). Si el conteo no es 1, responder `500` en `text/plain` con cuerpo `Internal Server Error`, la CSP estricta **sin nonce** y `Cache-Control: no-store`. Nunca se sirve el marcador literal ni se vuelve a `'unsafe-inline'`.
- Función pura exportada para pruebas: `countNonceMarkers(html)`.

### 3.4 Nonce y cabeceras CSP

- Nonce: `randomBytes(16).toString("base64")` de `node:crypto` (128 bits), uno por respuesta HTML, también en `HEAD`.
- Políticas (constantes con nombre):
  - **Vigente** (solo como política aplicada en modo `report-only`): `default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`.
  - **Estricta sin nonce** (no HTML, 500): `default-src 'self'; img-src 'self' data:; style-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`.
  - **Estricta con nonce** (HTML, D-2 opción a): `default-src 'self'; img-src 'self' data:; style-src 'self' 'nonce-<nonce>'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`.
  - **Fallback D-2 opción b** (solo si la medición lo exige y Javier lo aprueba): `default-src 'self'; img-src 'self' data:; style-src 'self'; style-src-elem 'self' 'nonce-<nonce>'; style-src-attr 'unsafe-inline'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'` en HTML, y sin nonce `style-src 'self'; style-src-elem 'self'; style-src-attr 'unsafe-inline'` en no HTML. `style-src 'self'` queda como respaldo para navegadores que no conocen las directivas separadas.
- `CSP_MODE` (D-4):
  - ausente, vacío o `enforce`: se aplica la política nueva (con nonce en HTML, sin nonce en no HTML).
  - `report-only`: se aplica la política **vigente** y la nueva viaja en `Content-Security-Policy-Report-Only` (con nonce en HTML, sin nonce en no HTML). El HTML igual recibe su nonce en la meta, para que la observación sea real.
  - cualquier otro valor: no arranca; mensaje claro en `stderr` con los valores admitidos y salida distinta de 0.
  - Se lee con nombre literal (`process.env.CSP_MODE`). `scripts/check-env-example.mjs` solo revisa `apps/` y `packages/knowledge-mcp/src`, y las variables actuales del servidor (`WEB_PORT`, `API_UPSTREAM`, `TRUST_UPSTREAM_PROXY`) no están en `.env.example`; `CSP_MODE` se documenta en el comentario de cabecera de `deploy/web-server.mjs`, junto a las otras.
- Las demás cabeceras (`x-content-type-options: nosniff`, `referrer-policy: no-referrer`, `x-frame-options: DENY`) no cambian (FR-009).

### 3.5 Caché (D-6)

- Respuesta HTML (y el 500 por marcador inválido): `Cache-Control: no-store`.
- `/assets/*`: sigue `public, max-age=31536000, immutable`.
- Otros archivos estáticos (`theme-init.js`, etc.): siguen `no-cache`.

### 3.6 Respuestas que no son HTML (D-7)

Llevan la CSP estricta sin nonce (en `report-only`: vigente aplicada + nueva sin nonce en `Report-Only`): assets, `theme-init.js`, otros estáticos, `/healthz`, 404 de archivo con extensión, 502/504 del proxy y el `catch` de `serveStatic`. Ninguna se reescribe ni contiene nonce. `/api/*` sigue igual.

### 3.7 Flujo por respuesta

1. `handle` → `/healthz`, `/api/*` o `serveStatic`.
2. `serveStatic` resuelve el archivo como hoy.
3. Si el archivo es `index.html`: leer, validar marcador (500 si falla), generar nonce, reemplazar el único marcador, responder 200 con la CSP del modo, `no-store`, `content-type: text/html; charset=utf-8` y `content-length` en bytes del cuerpo ya transformado; `HEAD` sin cuerpo y con las mismas cabeceras.
4. Si no: igual que hoy, con las cabeceras de §3.6.

### 3.8 Tamaño

Con estas funciones `deploy/web-server.mjs` puede pasar de 140 a unas 230-280 líneas. Si supera 300, se extrae la lógica CSP a `deploy/web-server-csp.mjs` y **`deploy/Dockerfile.web` debe copiar también ese archivo** (hoy copia solo `web-server.mjs`). Se prefiere mantener un solo archivo.

## 4. Arquitectura de la aplicación web (`apps/web`, `packages/ui`)

### 4.1 `apps/web/index.html`

Agregar en `<head>`, antes de `theme-init.js`: `<meta name="csp-nonce" content="__CSP_NONCE__" />`. Sin estilos inline ni scripts inline.

### 4.2 Entrega del nonce (D-3)

- Nuevo `apps/web/src/csp-nonce.ts` con efecto al importarse:
  - busca `document.querySelector('meta[name="csp-nonce"]')`;
  - lee `content`; si falta, está vacío o es igual al marcador `__CSP_NONCE__` (caso `vite dev` / `vite preview`), no hace nada (FR-015);
  - si no, asigna `globalThis.__webpack_nonce__ = nonce`.
- `apps/web/src/main.tsx`: `import "./csp-nonce";` como **primera** sentencia de importación. Los módulos se evalúan en el orden de sus importaciones, así que el nonce queda asignado antes de evaluar React, el router y cualquier componente.
- Por qué funciona con `get-nonce` 1.0.1 (leído): `getNonce()` devuelve `currentNonce` (de `setNonce`) o, si no, `__webpack_nonce__` cuando `typeof __webpack_nonce__ !== 'undefined'`. `typeof` sobre un identificador no declarado no lanza en modo estricto, y una propiedad de `globalThis` se resuelve como variable global en el navegador. `react-style-singleton` llama a `getNonce()` al crear el `<style>` y hace `tag.setAttribute('nonce', nonce)`.
- Tipos: declarar `__webpack_nonce__` en el ámbito global (por ejemplo `declare global { var __webpack_nonce__: string | undefined; }` en `csp-nonce.ts`) para que TypeScript acepte la asignación.
- `theme-init.js` corre antes y usa solo CSSOM; no depende del nonce.
- Prueba unitaria: `apps/web/src/csp-nonce.spec.ts` con `// @vitest-environment jsdom` (meta presente, ausente, vacía, con el marcador).

### 4.3 `Select` de `packages/ui` (023 AC-07, FR-013)

- `@radix-ui/react-select` 2.4.1 renderiza en `SelectViewport` un `<style>` (vía `dangerouslySetInnerHTML`) con prop `nonce`. `packages/ui/src/components/select.tsx` no la pasa y ningún archivo de `apps/web/src` importa `components/select` (los formularios usan `NativeSelect`).
- Cambio: `SelectContent` pasa `nonce={globalThis.__webpack_nonce__}` a `SelectPrimitive.Viewport`. Sin nonce, la prop queda `undefined` y el componente se comporta como hoy.
- Prueba de componente: `apps/web/src/shared/components/select-nonce.test.tsx` (jsdom) renderiza `Select` abierto (`open` / `defaultOpen`), con y sin nonce global, y comprueba la propiedad `nonce` del `<style>` (el navegador oculta el atributo `nonce` del DOM, pero la propiedad IDL `.nonce` lo conserva).

### 4.4 Riesgo real para `style-src-attr` (023 AC-10)

Búsqueda en `apps/web/src`, `packages/ui/src`, `apps/web/index.html` y `apps/web/public` (sin tests):

| Hallazgo | Resultado |
| --- | --- |
| Atributos `style=` o props `style={` en código propio | Ninguno. |
| `<style>`, `dangerouslySetInnerHTML`, `adoptedStyleSheets`, `insertRule`, `cssText`, `setAttribute("style"` en código propio | Ninguno. |
| CSSOM en código propio | Solo `root.style.colorScheme = …` en `apps/web/public/theme-init.js` y `apps/web/src/shared/theme/ui-preferences.ts`. |
| Overlays usados | `Dialog` (menú móvil en `shell/sidebar.tsx`, `ConfirmDialog` en `shared/components/confirm-action.tsx`, `FormDialog` de 022 en `shared/components/form-dialog.tsx`), `DropdownMenu` (`shared/components/row-actions.tsx`, `features/audit/components/activity-filters.tsx`), toasts (`shared/components/toast.tsx`). |
| `Select` de Radix | No se usa en la app. |

Conclusión estática: el único elemento bloqueado por quitar `'unsafe-inline'` es el `<style>` que `react-style-singleton` crea para el bloqueo de scroll (Dialog modal, menús de `DropdownMenu`, que son modales por defecto en `@radix-ui/react-menu`). Los estilos de posición de Popper y de los toasts llegan como objetos `style` de React, que React 19 aplica por CSSOM, fuera del alcance de la CSP. **Riesgo bajo pero no nulo**: falta confirmar en Chromium que ningún atributo `style` serializado, ninguna animación (`tw-animate-css`) ni ningún otro camino dispare `style-src-attr`. Eso lo resuelve la medición de §5.

## 5. Medición temprana de 023 AC-10 en Chromium

**Cuándo**: después de tener el servidor con nonce (opción estricta), el `index.html` con marcador y la entrega del nonce en la app; **antes** de cerrar la directiva definitiva de D-2 y antes de escribir el resto de las pruebas E2E.

**Contra qué**: `deploy/web-server.mjs` sirviendo `apps/web/dist` (FR-018), en modo `enforce`, con Chromium de Playwright. La API se reemplaza con `mockApi` de `apps/web/e2e/api-mock.ts` (`page.route("**/api/v1/**")`), que responde en el navegador, así que no hace falta API ni base de datos. El inicio de sesión se obtiene respondiendo 401 a `/api/v1/auth/me` (`session-gate.tsx` muestra `LoginPage`).

**Cómo se registran las violaciones** (FR-019): `page.addInitScript` que, antes de cualquier script de la página, escucha `securitypolicyviolation` y guarda `effectiveDirective`, `violatedDirective`, `blockedURI`, `sample` y la ruta. Además se recogen los mensajes de consola con `Refused to apply` o menciones a `Content Security Policy`.

**Recorrido** (claro y oscuro; 1440 px y 390 px donde cambia el layout):

1. Inicio de sesión y `/`, `/clients`, `/vault`, `/mcp-tools`, `/mcp-factory`, `/approvals`, `/integrations`, `/activity`.
2. `FormDialog` de 022 "Nuevo cliente" en `/clients`: abrir, escribir, cerrar con Escape; comprobar `body[data-scroll-locked]` y el `nonce` de cada `<style>`.
3. `ConfirmDialog` (por ejemplo "Revocar" en `/vault`) y el diálogo anidado de descarte si hay cambios.
4. Menú móvil "Menú" a 390 px.
5. `DropdownMenu` de acciones de fila y filtros de Actividad; medir posición respecto del disparador y del viewport.
6. Toast de éxito (guardar "Nuevo cliente") y toast de error; interacción de deslizamiento si aplica.
7. Cambio de tema (claro/oscuro) y recarga de una ruta SPA.

**Salida**: `specs/023-csp-style-nonce/medicion-ac-10.md` con fecha, commit base, versión de Chromium, tabla por paso (violaciones totales, violaciones `style-src-attr`, `<style>` sin nonce, bloqueo de scroll, posición de menús) y la decisión resultante.

### 5.1 Árbol de decisión de D-2

1. ¿Algún `<style>` de runtime queda sin el nonce de la respuesta, o hay violaciones `style-src` / `style-src-elem`? → Es un defecto de la entrega del nonce (§4.2), no de D-2. Se corrige y se repite la medición.
2. ¿0 violaciones `style-src-attr` y 0 violaciones en total, con menús posicionados y scroll bloqueado? → **D-2 opción (a)**: queda `style-src 'self' 'nonce-<nonce>'`. Se registra en la medición y se sigue.
3. ¿Alguna violación `style-src-attr`? → Se identifica el elemento y el origen (librería o código propio). **No se aplica el fallback sin Javier**: FR-010 y "Desviaciones justificadas" de la spec exigen su aprobación explícita. El Desarrollador se detiene, deja la medición documentada y avisa a Haru con la propuesta de fallback (b): `style-src 'self'; style-src-elem 'self' 'nonce-<nonce>'; style-src-attr 'unsafe-inline'`. Si Javier aprueba, se aplica, se registra en "Desviaciones justificadas" de `spec.md` y las pruebas de 023 AC-05 aceptan solo esa desviación. Si propone otra cosa (por ejemplo quitar el atributo o migrar a Anchor Positioning), se ajusta el plan.

## 6. Estrategia de pruebas

### 6.1 Pruebas unitarias del servidor: `apps/web/src/web-server-csp.spec.ts`

- Ubicación: `apps/web/src/`, porque `apps/web/vitest.config.ts` solo incluye `src/**/*.spec.ts` y `src/**/*.test.tsx`, y `pnpm test` corre `@agentlab/api`, `@agentlab/web` y `@agentlab/knowledge-mcp`. Así corre con `pnpm --filter @agentlab/web test` sin configuración nueva.
- Nombre `.spec.ts`: `scripts/check-spec-traceability.mjs` solo cuenta archivos `.(spec|test|e2e).ts(x)`; una prueba `.test.mjs` con `node:test` **no** contaría para la trazabilidad `023 AC-NN`.
- Mecánica: crear un directorio temporal, copiar `deploy/web-server.mjs` y escribir `public/` con un `index.html` de prueba (con marcador, sin marcador o con dos) y un archivo `assets/app-xxxx.css` y `theme-init.js`; lanzar `node <tmp>/web-server.mjs` con `WEB_PORT` libre y `CSP_MODE` según el caso; pedir con `fetch`; cerrar el proceso al final. Los casos de arranque fallido comprueban código de salida y `stderr`.
- Casos: dos `GET /` con nonce distinto, ≥ 16 bytes, cabecera = meta, sin marcador (AC-01); 100 respuestas seguidas con nonce único (SC-001); rutas SPA, `/index.html`, ruta inexistente sin extensión, y no HTML sin nonce ni marcador (AC-02); `no-store` en HTML y `immutable` en assets (AC-03); marcador ausente o duplicado: arranque falla y, si cambia en runtime, 500 sin marcador ni `'unsafe-inline'` (AC-04); CSP y demás cabeceras en todas las respuestas, `HEAD` incluido (AC-05); `CSP_MODE` ausente, `enforce`, `report-only` e inválido (AC-12).

### 6.2 Pruebas unitarias de la app

- `apps/web/src/csp-nonce.spec.ts` (AC-06, AC-11).
- `apps/web/src/shared/components/select-nonce.test.tsx` (AC-07).
- `apps/web/src/dependency-scope.spec.ts`: agregar la cita `023` en la prueba que fija 19 dependencias web y 11 de ui, sin cambiar los números (SC-006).

### 6.3 Pruebas E2E de Playwright contra `deploy/web-server.mjs`

- Configuración nueva `apps/web/playwright.csp.config.ts`: `testDir: "./e2e/csp"`, sin `globalSetup` (el de `playwright.config.ts` exige base de datos), Chromium, `locale: "es-CL"`. `webServer`: `pnpm exec vite build` y luego un lanzador `apps/web/e2e/csp/serve-csp.mjs` que copia `deploy/web-server.mjs` a un directorio temporal, copia `apps/web/dist` a `<tmp>/public` y ejecuta el servidor con `WEB_PORT` y `CSP_MODE` recibidos. Puerto libre elegido con `freePort` de `apps/web/e2e/ports.ts`. Para `report-only`, un segundo proyecto o un segundo servidor en otro puerto.
- Las configuraciones existentes no recogen estas pruebas: `playwright.config.ts` ignora `critical` y `visual` pero recorrería `e2e/csp`; se agrega `**/csp/**` a su `testIgnore` para que la suite actual siga contra `vite preview` sin cambios (023 AC-11).
- Archivos: `apps/web/e2e/csp/csp-helpers.ts` (registro de violaciones, lectura de nonce de cabecera y meta, lectura de `.nonce` de los `<style>`), `apps/web/e2e/csp/csp-nonce.spec.ts` (AC-01, AC-06, AC-08), `apps/web/e2e/csp/csp-views.spec.ts` (AC-09, AC-10), `apps/web/e2e/csp/csp-report-only.spec.ts` (AC-12).
- Comando: `pnpm --filter @agentlab/web exec playwright test --config playwright.csp.config.ts --workers=1`.
- No se cambia `playwright.critical.config.ts`.

### 6.4 Suites existentes

- E2E y visuales existentes contra `vite preview` (sin nonce, sin CSP) deben seguir pasando (AC-11). La comparación visual (AC-13) se hace donde se generaron las baselines; ver §9.

### 6.5 Trazabilidad

Cada AC `023 AC-01`..`023 AC-13` aparece en el nombre de al menos una prueba `.spec.ts` / `.test.tsx`. Se agrega `node scripts/check-spec-traceability.mjs --spec specs/023-csp-style-nonce` al script `verify` de `package.json`, junto a 014-022. Tabla completa en `tasks.md`.

## 7. Cumplimiento de seguridad, constitución y gates

| Regla | Cómo se cumple |
| --- | --- |
| `security-guidelines.md`: "CSP is served by whoever serves `index.html`"; "Use Content Security Policy headers … to mitigate XSS" | La CSP la sigue emitiendo `deploy/web-server.mjs`, ahora más estricta. |
| Constitución §8: CSP en producción salvo excepción formal | Sin `'unsafe-inline'` salvo fallback D-2 aprobado por Javier. |
| No relajar otras directivas ni cabeceras (FR-009) | Constantes de §3.4; prueba de AC-05 compara las demás directivas. |
| Sin dependencias nuevas (FR-016) | Solo `node:crypto`; `get-nonce` no se importa; `check-new-deps` y `dependency-scope.spec.ts` sin cambios de conteo. |
| Nonce no cacheable ni reutilizable | `no-store` (D-6), nonce por respuesta (FR-001). |
| Fallo seguro (D-5) | Arranque fallido y 500; nunca marcador literal ni `'unsafe-inline'`. |
| Secretos | No se leen `.env*`, `deploy/staging.env` ni `.agentlab/`. |
| No esquivar gates | Sin comentarios que desactiven reglas de lint o comprobaciones de TypeScript, sin pruebas omitidas ni exclusivas, sin bajar umbrales. `check-gate-gaming` debe salir 0. |
| Trazabilidad | `023 AC-NN` en nombres de prueba. |

## 8. Orden de implementación

1. Preparación y línea base (T001-T002).
2. Servidor con nonce, opción estricta de D-2, modos, caché y validación del marcador, con pruebas unitarias (T010-T014).
3. App: marcador, entrega del nonce, `Select` (T020-T022).
4. Arnés E2E contra `deploy/web-server.mjs` (T030).
5. **Medición temprana 023 AC-10 y decisión D-2** (T031, parada condicional T032).
6. Resto de E2E (T040-T042), suites existentes y visual (T050-T051), cierre (T060).

## 9. Verificación

### 9.1 Dónde corre cada cosa

- Computador de los bots: lint rápido, tipos, unitarias, gates, y Playwright CSP si Chromium está disponible (hay Chromium en `~/.cache/ms-playwright`).
- PC de Javier: `pnpm verify` completo, `verify:e2e` (Docker) y la comparación visual (AC-13), porque las baselines se generaron allí. No se regenera ninguna baseline.

### 9.2 Comandos

```
# bucle rápido
pnpm lint:fast
pnpm typecheck
pnpm --filter @agentlab/web test

# unitarias del servidor y de la app
pnpm --filter @agentlab/web exec vitest run src/web-server-csp.spec.ts src/csp-nonce.spec.ts src/shared/components/select-nonce.test.tsx

# E2E CSP contra deploy/web-server.mjs
nice -n 19 ionice -c 3 pnpm --filter @agentlab/web exec playwright test --config playwright.csp.config.ts --workers=1

# suites existentes contra vite preview (AC-11), por scripts/with-env-local.sh cuando piden la API
nice -n 19 ionice -c 3 pnpm --filter @agentlab/web exec playwright test

# visual: solo comparar (AC-13), en el PC de Javier
nice -n 19 ionice -c 3 pnpm --filter @agentlab/web exec playwright test --config playwright.visual.config.ts

# gates
node scripts/check-gate-gaming.mjs
node scripts/check-spec-traceability.mjs --spec specs/023-csp-style-nonce
node scripts/check-new-deps.mjs

# final (PC de Javier)
nice -n 19 ionice -c 3 pnpm verify
```

Trabajo pesado: `nice -n 19 ionice -c 3`, uno a la vez, con log en archivo.

## 10. Commits, push, merge y PR

- **Un solo commit para toda la feature 023** (regla de Javier del 2026-12-22): no se hace un commit por tarea ni por iteración. Encabezado propuesto, Conventional Commits: `fix(deploy): serve strict CSP with per-response style nonce`.
- En el computador de los bots el Desarrollador **no hace commit, push, merge ni PR**. Deja los cambios verificados y entrega la lista de archivos y el resultado de cada verificación.
- Cuando Javier lo indique, en su PC: commit único de la feature, push, PR en borrador contra la rama de integración. El merge, cuando corresponda, es `git merge --no-ff`, nunca squash, y lo hace una persona.

## 11. Riesgos y mitigaciones

| Riesgo | Mitigación |
| --- | --- |
| Chromium bloquea algún atributo `style` (`style-src-attr`) | Medición temprana T031 antes de cerrar D-2; parada T032 para pedir aprobación a Javier. |
| El nonce no llega a `get-nonce` antes del primer `<style>` | Importación de `csp-nonce` primero en `main.tsx`; AC-06 comprueba el `nonce` de cada `<style>` y `data-scroll-locked`. |
| Vite altera o duplica el marcador al construir | T031 revisa `dist/index.html`; el arranque falla si no hay exactamente uno (D-5). |
| E2E contra `vite preview` pasaría sin CSP | Configuración propia que levanta `deploy/web-server.mjs`; la prueba afirma que la respuesta trae la cabecera CSP con nonce. |
| El servidor busca `public/` junto a sí mismo | Copia a directorio temporal en unitarias y en el lanzador E2E. |
| Pruebas `.mjs` invisibles para la trazabilidad | Pruebas `.spec.ts` en `apps/web/src` y `apps/web/e2e/csp`. |
| HTML con nonce guardado en caché | `no-store` (D-6), AC-03. |
| `Select` se empieza a usar sin nonce | `SelectViewport` recibe el nonce global (T022), AC-07. |
| Archivo del servidor sobre 300 líneas | Extraer `deploy/web-server-csp.mjs` y copiarlo en `Dockerfile.web` (§3.8). |
| Diferencias visuales por fuentes entre sistemas | AC-13 se compara en el PC de Javier; sin regenerar baselines. |

## 12. Verificado y no verificado en la planificación

- Verificado por lectura: todo lo de §3.1, §4.3 y §4.4; inclusión de Vitest; alcance de los gates de trazabilidad, entorno y tamaño; `node scripts/check-gate-gaming.mjs` sale 0 sobre el árbol actual.
- No verificado en ejecución: nada se compiló ni se corrió en navegador. La ausencia de violaciones `style-src-attr`, que Vite conserve el marcador, la lectura de `__webpack_nonce__` en el bundle y el comportamiento de `Select` abierto en jsdom se prueban en las tareas.

## 13. Preguntas de plan

Ninguna decisión nueva bloquea el inicio. Dos precisiones, con default, que Javier puede cambiar sin frenar el trabajo:

- **Nombre de la variable de D-4**: la spec no lo fija. Default: `CSP_MODE` con `enforce` (por defecto) y `report-only`.
- **Fallback de D-2**: si la medición encuentra violaciones `style-src-attr`, el fallback no se aplica hasta que Javier lo apruebe (así lo exige la spec). Default: detenerse en T032 y consultarle.
