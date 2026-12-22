# Especificación de funcionalidad: CSP estricta sin `style-src 'unsafe-inline'` mediante nonce por respuesta

**Feature Branch**: `023-csp-style-nonce` (no creada; esta spec es solo documento)
**Created**: 2026-12-18 (borrador incluido en `bafd756`, `fix(security): remediate security review findings and admin MFA`)
**Status**: Aprobada por Javier el 2026-12-22 17:11 (UTC-3): "Aprobar spec 023 con los defaults y pasar a Planificador Specs" (defaults D-1..D-8). Borrador refinado por Análisis (Fase 1) el 2026-12-22 sobre `master` `41f44ad`. Plan y tareas en `plan.md` y `tasks.md`.
**Stack**: `nestjs-react` (solo `deploy/web-server.mjs`, `apps/web` y `packages/ui`; sin cambios de API, contratos, base de datos, rutas ni permisos)
**Depends On**: `016-jira-webhook-intake-and-aws-platform-adapters` (contenedor web y `deploy/web-server.mjs`), `018-linear-style-design-tokens-and-shell` (`theme-init.js` como archivo propio porque "the CSP forbids inline scripts"), `021-depth-and-color` (toasts), `022-form-modals` (diálogos modales con bloqueo de scroll).
**Input**: Hallazgo **BAJO-2** de la revisión de seguridad de AgentLab: "La cabecera `Content-Security-Policy` permite `style-src 'self' 'unsafe-inline'`". Remediación recomendada: "Retirar `'unsafe-inline'` de `style-src` si los componentes no requieren estilos inline dinámicos". La parte de `X-Forwarded-For` del mismo hallazgo ya se corrigió en `bafd756` (`TRUST_UPSTREAM_PROXY`).
**Pedido**: Javier, vía Haru (2026-12-22): iniciar el flujo Spec Kit para `023-csp-style-nonce`.

## Contexto y problema

- **Hoy** (`deploy/web-server.mjs`, constante `SECURITY_HEADERS`): toda respuesta estática, el fallback SPA, `/healthz`, los 404 y los errores del proxy llevan
  `Content-Security-Policy: default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`.
  Como no hay `script-src`, los scripts heredan `default-src 'self'`: no se permiten scripts inline. `apps/web/index.html` carga `/theme-init.js` como archivo propio justamente por eso.
- **Cómo se sirve el HTML**: `serveStatic` transmite el archivo con `createReadStream` sin transformarlo. Si la ruta no existe y no tiene extensión, sirve `index.html` (fallback SPA). `/assets/*` se sirve con `public, max-age=31536000, immutable`; el resto, incluido `index.html`, con `no-cache`. No hay `ETag` ni `Last-Modified`. Se atienden `GET` y `HEAD`.
- **Dónde aplica**: `deploy/Dockerfile.web` copia `deploy/web-server.mjs` y arranca `node web-server.mjs`; `deploy/docker-compose.mas.yml` publica `web` en el puerto 8080. Las respuestas `/api/*` se reenvían tal cual desde la API, que usa `helmet()` por defecto; esa CSP solo rige para las respuestas de la API, no para el documento.
- **Objetivo**: que ningún `'unsafe-inline'` quede en la política de estilos del documento, sin regresiones visuales ni funcionales, y sin dependencias nuevas.

### Qué exige realmente el código (verificado el 2026-12-22 en `41f44ad`)

| Fuente | Qué hace | ¿La bloquea una CSP sin `'unsafe-inline'` en estilos? |
| --- | --- | --- |
| `react-remove-scroll` 2.7.2 → `react-remove-scroll-bar` 2.3.8 / `SideEffect` → `react-style-singleton` 2.2.3 | Crea con `document.createElement('style')` un `<style>` en `<head>` y le pone `nonce` solo si `getNonce()` devuelve un valor. Lo usan `@radix-ui/react-dialog` 1.3.1 (modal), `@radix-ui/react-select` 2.4.1 y `@radix-ui/react-menu` 2.2.1 (menús modales, usado por `dropdown-menu`). | **Sí**: es un elemento `<style>`. Necesita el nonce. |
| `get-nonce` 1.0.1 (transitiva) | `getNonce()` devuelve el valor fijado con `setNonce(nonce)`; si no hay, `__webpack_nonce__` si está definido; si no, `undefined`. **No lee ninguna etiqueta `<meta>`.** | No aplica; define cómo entregar el nonce. |
| `@radix-ui/react-select` 2.4.1, `SelectViewport` | Renderiza un `<style>` con el CSS que oculta la barra del viewport y acepta una prop `nonce`. `packages/ui/src/components/select.tsx` no pasa `nonce`. **Ningún archivo de `apps/web/src` importa `components/select`**: los formularios usan `NativeSelect`. | **Sí**, si el componente llega a renderizarse. Hoy no se usa en la app. |
| `@radix-ui/react-popper` 1.4.0 (`@floating-ui/react-dom` 2.1.9) | Pasa objetos `style` de React (`transform`, `minWidth`, `zIndex`, variables `--radix-popper-*`) y escribe las variables con `contentStyle.setProperty(...)`. | **No**, según el análisis estático: React 19.3.1 aplica los objetos `style` por CSSOM (`style.setProperty` / propiedades de `element.style`), y la CSP no controla CSSOM. Falta confirmarlo en Chromium (D-2). |
| `@radix-ui/react-toast` 1.3.1 | Objetos `style` de React y `setProperty('--radix-toast-swipe-move-*')`. | No, por la misma razón. |
| `apps/web/public/theme-init.js` y `apps/web/src/shared/theme/ui-preferences.ts` | `root.style.colorScheme = ...` (CSSOM). | No. |
| `apps/web/src` y `packages/ui/src` | No hay atributos `style=` en JSX, ni `<style>`, ni `dangerouslySetInnerHTML`, ni hojas construidas (`adoptedStyleSheets`). `apps/web/index.html` no tiene estilos inline. | No. |
| `apps/web/src/index.css` | Tailwind, `tw-animate-css` y la fuente Inter de `@fontsource-variable/inter`, todo compilado por Vite a `/assets/*.css` y cargado con `<link rel="stylesheet">` desde el mismo origen. Sin CDN. | No (`'self'`). |

**Correcciones al borrador del 2026-12-18**:
1. El borrador dice que el nonce puede llegar a `get-nonce` "leído desde `<meta name="csp-nonce">`". La versión instalada, 1.0.1, no lee ninguna meta. Alguien tiene que leer el nonce y entregarlo con `setNonce()` o `__webpack_nonce__` antes de que se cree el primer `<style>`.
2. El borrador no menciona el `<style>` que renderiza `SelectViewport` de Radix Select.
3. El borrador afirma que quitar `'unsafe-inline'` dejaría "menús/selects desposicionados". Los estilos de posición de Popper se aplican por CSSOM, que la CSP no controla. La separación `style-src-attr` del borrador probablemente no hace falta (D-2).
4. El borrador pide una suite E2E con Playwright, pero hoy Playwright sirve la web con `vite preview` (`apps/web/playwright.config.ts`, `playwright.visual.config.ts`), que **no envía ninguna CSP**. `deploy/web-server.mjs` no tiene pruebas. La validación de la CSP tiene que correr contra `deploy/web-server.mjs`.

### Definiciones

- **Respuesta HTML**: respuesta de `deploy/web-server.mjs` cuyo cuerpo es `index.html`: `/`, `/index.html` y el fallback SPA de cualquier ruta sin extensión que no sea un archivo (por ejemplo `/clients`, `/vault`).
- **Nonce**: valor aleatorio generado con un CSPRNG, de al menos 128 bits, codificado en base64, distinto en cada respuesta HTML.
- **Violación CSP**: evento `securitypolicyviolation` en el documento, o el mensaje equivalente "Refused to apply..." en la consola.

## Escenarios de usuario y pruebas *(obligatorio)*

### Historia 1 - Elementos `<style>` solo con nonce por respuesta (Prioridad: P1)

Como responsable de seguridad, quiero que la CSP del documento solo permita elementos `<style>` y hojas de estilo del mismo origen o con el nonce de esa respuesta, para que un HTML inyectado no pueda aplicar bloques `<style>` propios.

**Why this priority**: es el hallazgo BAJO-2. Hoy `'unsafe-inline'` permite cualquier `<style>` inyectado.

**Independent Test**: pedir dos veces `/` a `deploy/web-server.mjs` y comparar la cabecera CSP y el nonce entregado al HTML; después, en Chromium, insertar un `<style>` sin nonce y comprobar que no se aplica y que se dispara una violación.

**Acceptance Scenarios**:

1. **Given** el servidor web construido, **When** se piden `/` dos veces seguidas, **Then** cada respuesta HTML trae un nonce distinto de al menos 128 bits, y la cabecera CSP y el HTML de una misma respuesta llevan el mismo nonce.
2. **Given** una página cargada desde `deploy/web-server.mjs`, **When** se abre un `Dialog` modal de 022, el menú móvil "Menú" o un `DropdownMenu`, **Then** el `<style>` que agrega `react-remove-scroll` lleva el nonce de la respuesta, el scroll del fondo queda bloqueado y no hay violaciones CSP.
3. **Given** una página cargada, **When** un script inserta un `<style>` sin nonce o con un nonce distinto, **Then** sus reglas no se aplican y se dispara una violación con `effectiveDirective` `style-src-elem` o `style-src`.

### Historia 2 - Sin regresiones en la interfaz (Prioridad: P1)

Como usuario de la consola, quiero que diálogos, menús, selects, toasts, tablas y formularios se vean y funcionen igual que antes del cambio de CSP.

**Why this priority**: la remediación no puede degradar lo aprobado en 018-022.

**Independent Test**: recorrer con Playwright, contra `deploy/web-server.mjs`, las rutas principales y abrir cada overlay, registrando violaciones CSP y comparando posición y bloqueo de scroll con el comportamiento actual.

**Acceptance Scenarios**:

1. **Given** la política nueva aplicada, **When** se recorren `/`, `/clients`, `/vault`, `/mcp-tools`, `/mcp-factory`, `/approvals`, `/integrations` y `/activity`, además del inicio de sesión, **Then** hay 0 violaciones CSP.
2. **Given** un `DropdownMenu` abierto (`row-actions`, filtros de Actividad), **When** se mide su posición, **Then** queda junto a su disparador y dentro del viewport, igual que con la CSP actual.
3. **Given** un diálogo modal abierto, **When** se intenta desplazar la página de fondo, **Then** el fondo no se desplaza y `body` tiene `data-scroll-locked`; al cerrar, el bloqueo se retira.
4. **Given** las baselines visuales existentes, **When** se comparan, **Then** no cambian, salvo que Javier apruebe lo contrario.

### Historia 3 - Puesta en producción controlada (Prioridad: P2)

Como operador, quiero poder observar la política nueva sin aplicarla, o volver a la anterior, antes de dejarla obligatoria en producción.

**Why this priority**: reduce el riesgo de una regresión no vista en staging. Depende de D-4.

**Independent Test**: arrancar `deploy/web-server.mjs` con cada valor admitido del modo de CSP y comprobar el nombre de la cabecera y la política enviada.

**Acceptance Scenarios**:

1. **Given** el modo de observación, **When** se pide una respuesta HTML, **Then** la política nueva viaja en `Content-Security-Policy-Report-Only` y la política vigente sigue aplicada.
2. **Given** un valor de modo no admitido, **When** arranca el servidor, **Then** el comportamiento es el definido en D-4 y nunca se envía una política más permisiva que la vigente sin que se haya pedido.

### Casos borde

- **Rutas SPA y recarga**: `/clients`, `/vault` y cualquier ruta sin extensión que no sea archivo reciben `index.html` con nonce nuevo. Una recarga o una navegación completa genera otro nonce.
- **`/index.html` pedido directo**: es una respuesta HTML y recibe nonce.
- **Caché**: `no-cache` permite guardar la respuesta y obliga a revalidar. Sin validadores no hay 304, pero un nonce guardado en disco o en una caché intermedia es un riesgo. Con nonce por respuesta, el HTML no debe guardarse (D-6). `/assets/*` sigue `immutable` y no se reescribe.
- **bfcache**: al volver con Atrás, el navegador puede restaurar el documento con su nonce original. La cabecera de esa respuesta ya no interviene, así que el documento restaurado sigue siendo coherente consigo mismo.
- **`HEAD`**: lleva la misma cabecera CSP que `GET`, sin cuerpo.
- **404 y errores**: un archivo inexistente con extensión devuelve 404 en texto; `/healthz` devuelve JSON; los errores del proxy devuelven 502/504. No son documentos HTML. Llevan la CSP vigente, sin nonce si no hay HTML (D-7).
- **`/api/*`**: se reenvía con las cabeceras de la API. Esta spec no las cambia.
- **Marcador sin reemplazar**: si el HTML construido no tiene el marcador del nonce, o lo tiene más de una vez, el servidor no debe servir el marcador literal ni volver a `'unsafe-inline'` (D-5).
- **Nonce ausente en el cliente**: si la app se sirve sin nonce (por ejemplo `vite dev` o `vite preview`), el arranque no falla y la app funciona como hoy, porque esos servidores no envían CSP.
- **Nonce inválido o manipulado**: un `<style>` cuyo nonce no coincide con el de la cabecera se bloquea.
- **`style-src-elem` frente a `style-src-attr`**: `style-src-elem` rige `<style>` y `<link rel="stylesheet">`; `style-src-attr` rige atributos `style=""`. Si no están, ambas cosas las rige `style-src`. Los nonces solo valen para elementos, nunca para atributos.
- **Atributos `style` y CSSOM**: un atributo `style=""` presente en el HTML o puesto con `setAttribute("style", ...)` sí pasa por la CSP. Los estilos puestos por CSSOM (`element.style.*`, `setProperty`), que es como React 19 aplica los objetos `style`, no pasan por ella.
- **Portales de Radix**: los `<style>` de `react-remove-scroll` se agregan a `<head>`, y el de `SelectViewport` dentro del portal del select. La CSP se evalúa igual en ambos casos.
- **Diálogos anidados o sucesivos**: `react-style-singleton` reutiliza un único `<style>` por instancia mientras quede algún usuario. El nonce se lee al crear el elemento, así que basta con que esté entregado antes de la primera apertura.
- **StrictMode**: React monta, desmonta y vuelve a montar en desarrollo. El contador del singleton puede quitar y volver a crear el `<style>`, que debe volver a llevar el nonce.
- **Tema**: `theme-init.js` corre antes del módulo principal y usa CSSOM. No debe depender del nonce.
- **Navegadores sin `style-src-elem`**: si se usa la separación (D-2), un navegador que no la conoce aplica `style-src`, que debe ser al menos igual de estricta para elementos.
- **Desarrollo**: `vite dev` inyecta el CSS como `<style>` desde JavaScript. Aplicar allí la política con nonce rompería los estilos. El alcance es el servidor de producción (D-8).

## Requisitos *(obligatorio)*

### Servidor web (`deploy/web-server.mjs`)

- **FR-001**: Cada respuesta HTML DEBE recibir un nonce nuevo de al menos 128 bits generado con un CSPRNG (`node:crypto`), sin reutilizarlo entre respuestas.
- **FR-002**: El nonce de la cabecera CSP y el nonce entregado en el HTML de la misma respuesta DEBEN coincidir. El HTML entregado NO DEBE conservar el marcador sin reemplazar.
- **FR-003**: Solo se reescriben las respuestas HTML. `/assets/*`, `theme-init.js`, otros archivos estáticos, `/healthz`, los 404, `/api/*` y los errores del proxy NO se reescriben.
- **FR-004**: Las respuestas HTML NO DEBEN poder guardarse en caché (D-6). `/assets/*` conserva `public, max-age=31536000, immutable`.
- **FR-005**: El servidor DEBE seguir usando solo módulos nativos de Node.js, sin dependencias.
- **FR-006**: Si el HTML construido no permite insertar el nonce, el servidor DEBE fallar de forma segura, sin servir el marcador literal ni relajar la política (D-5).

### Política CSP

- **FR-007**: La política aplicada al documento NO DEBE contener `'unsafe-inline'` en `style-src` ni en `style-src-elem`, y DEBE autorizar los elementos `<style>` solo con `'self'` o con `'nonce-<nonce>'`.
- **FR-008**: La política objetivo es `default-src 'self'; img-src 'self' data:; style-src 'self' 'nonce-<nonce>'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`. La separación `style-src-elem` / `style-src-attr` solo se usa si la medición de D-2 muestra que hace falta, y en ese caso `style-src` queda en `'self'` para que los navegadores que no conocen las directivas separadas no permitan elementos inline.
- **FR-009**: Las demás directivas y cabeceras de seguridad (`default-src 'self'`, `img-src 'self' data:`, `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'`, `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`) NO DEBEN relajarse.
- **FR-010**: `'unsafe-inline'` en `style-src-attr` solo se admite como desviación aprobada por Javier si la medición de D-2 demuestra que algún atributo `style` necesario queda bloqueado.

### Aplicación web (`apps/web`, `packages/ui`)

- **FR-011**: El HTML construido DEBE ofrecer a la app el nonce de su respuesta por un medio legible desde JavaScript del mismo origen (D-3), sin scripts inline.
- **FR-012**: Antes de que se cree el primer `<style>` de `react-style-singleton`, la app DEBE entregar el nonce a `get-nonce` 1.0.1 por uno de los mecanismos que esa versión lee: `setNonce()` o `__webpack_nonce__`. Una `<meta>` por sí sola no basta.
- **FR-013**: Todo `<style>` creado en tiempo de ejecución por dependencias de `packages/ui` o `apps/web` DEBE llevar el nonce de la respuesta. Si `Select` de `packages/ui` se usa o se prueba renderizado, su `SelectViewport` DEBE recibir el nonce.
- **FR-014**: Las hojas de estilo de la app DEBEN seguir cargándose solo con `<link rel="stylesheet">` desde el mismo origen. NO DEBEN agregarse estilos inline en `index.html` ni en el código propio.
- **FR-015**: Sin nonce disponible, la app DEBE arrancar y funcionar como hoy, sin errores en consola.
- **FR-016**: NO DEBEN agregarse dependencias nuevas, directas ni transitivas declaradas. `get-nonce` ya está instalada como transitiva; usarla directamente desde `apps/web` o `packages/ui` requiere aprobación de Javier (D-3).

### Despliegue y verificación

- **FR-017**: El modo de la política (aplicada u observada) DEBE poder elegirse en el despliegue según D-4, sin que el valor por defecto deje el documento sin CSP aplicada.
- **FR-018**: La verificación E2E de la CSP DEBE ejecutarse contra `deploy/web-server.mjs` sirviendo `apps/web/dist`, no contra `vite preview`.
- **FR-019**: Las pruebas DEBEN registrar las violaciones escuchando `securitypolicyviolation` desde antes de cargar el documento, además de los errores de consola de CSP.

## Criterios de aceptación

- **023 AC-01** (FR-001, FR-002): Given `deploy/web-server.mjs` sirviendo el build, when se piden `GET /` dos veces, then las dos respuestas tienen nonce distinto, cada nonce decodificado desde base64 tiene al menos 16 bytes, y en cada respuesta el nonce de la cabecera CSP es igual al entregado en el HTML, que no contiene el marcador.
- **023 AC-02** (FR-002, FR-003): Given el mismo servidor, when se piden `/clients`, `/activity`, `/index.html` y una ruta inexistente sin extensión, then todas devuelven `index.html` con nonce válido y coherente; when se piden un archivo de `/assets/`, `/theme-init.js`, `/healthz` y un archivo inexistente con extensión, then ninguno contiene un nonce reescrito ni el marcador.
- **023 AC-03** (FR-004): Given una respuesta HTML, then su `Cache-Control` impide guardarla según D-6; given un archivo de `/assets/`, then sigue `public, max-age=31536000, immutable`.
- **023 AC-04** (FR-006): Given un `index.html` sin marcador o con el marcador repetido, when se pide, then el servidor responde según D-5, nunca con el marcador literal ni con `'unsafe-inline'`.
- **023 AC-05** (FR-007, FR-008, FR-009): Given cualquier respuesta del servidor web, then la CSP aplicada no contiene `'unsafe-inline'` salvo la desviación aprobada en D-2, autoriza estilos de elemento solo con `'self'` o nonce, y conserva sin cambios `default-src 'self'`, `img-src 'self' data:`, `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'` y las demás cabeceras de seguridad.
- **023 AC-06** (FR-011, FR-012, FR-013): Given una página cargada desde `deploy/web-server.mjs`, when se abre cada `Dialog` modal de 022, el diálogo "Menú" bajo 1024 px y cada `DropdownMenu` (acciones de fila y filtros de Actividad), then cada `<style>` presente en el documento tiene el nonce de la respuesta, `body` tiene `data-scroll-locked` mientras el overlay modal está abierto y lo pierde al cerrarse, y hay 0 violaciones CSP.
- **023 AC-07** (FR-013): Given el componente `Select` de `packages/ui` renderizado abierto en una prueba de componente o E2E servida con la CSP nueva, then su `<style>` lleva el nonce y hay 0 violaciones. Si `Select` sigue sin uso y sin prueba que lo renderice, este criterio se cubre con una prueba de componente.
- **023 AC-08** (FR-007): Given una página cargada con la CSP nueva, when un script agrega un `<style>` sin nonce y otro con un nonce distinto, then en ambos casos se dispara `securitypolicyviolation` y la regla no se aplica; when agrega un `<style>` con el nonce correcto, then se aplica sin violación.
- **023 AC-09** (FR-014, Historia 2): Given la CSP nueva, when se recorren el inicio de sesión y `/`, `/clients`, `/vault`, `/mcp-tools`, `/mcp-factory`, `/approvals`, `/integrations`, `/activity`, then hay 0 violaciones CSP, los `DropdownMenu` abiertos quedan junto a su disparador y dentro del viewport, y un toast se muestra igual que antes.
- **023 AC-10** (FR-010, D-2): Given la CSP nueva en Chromium, when se abren `DropdownMenu`, `Dialog` y un toast, then se registra si alguna violación tiene `effectiveDirective` `style-src-attr`. Si no hay ninguna, la política queda sin `'unsafe-inline'` en atributos.
- **023 AC-11** (FR-015): Given la app servida por `vite preview` sin nonce, when carga y se abren overlays, then no hay errores en consola y la interfaz funciona como hoy; las suites E2E y visuales existentes siguen pasando.
- **023 AC-12** (FR-017, D-4): Given cada modo admitido, then el servidor envía la cabecera y la política definidas para ese modo; given un valor no admitido, then se comporta según D-4.
- **023 AC-13** (Historia 2): Given las baselines visuales existentes, when corre la suite visual, then no hay diferencias fuera del umbral vigente, o Javier aprueba las nuevas.

## Seguridad

- **Actores**: cualquier visitante del documento, autenticado o no, incluido el inicio de sesión. No cambian permisos.
- **Amenaza mitigada**: inyección de HTML o XSS parcial que agregue `<style>` para alterar la interfaz (phishing visual, ocultar controles, exfiltrar datos con selectores y `url()`). Con nonce, un `<style>` inyectado sin el nonce de esa respuesta no se aplica.
- **Exposición del nonce**: el nonce viaja en la cabecera y en el HTML de la misma respuesta. No es un secreto frente a quien ya puede leer esa respuesta, pero no debe quedar en cachés compartidas (FR-004) ni reutilizarse (FR-001).
- **Sin cambios**: `script-src` sigue heredando `default-src 'self'`. No se agregan `report-uri` ni `report-to` salvo decisión de Javier.
- **Gobierno**: rige `.specify/memory/security-guidelines.md` ("CSP is served by whoever serves `index.html`"; "Use Content Security Policy headers ... to mitigate XSS") y la constitución, sección 8 ("Apply CSP ... in production unless formally excepted").
- **Dependencias**: ninguna nueva (FR-016).

## Textos (es-CL)

No hay textos nuevos visibles para el usuario.

## Fuera de alcance

- La parte de `X-Forwarded-For` / `TRUST_UPSTREAM_PROXY` del hallazgo BAJO-2, ya corregida en `bafd756`.
- La CSP de las respuestas de la API (`helmet()` en `apps/api/src/main.ts`).
- Endurecer `script-src` con nonce o hash: ya es `'self'` por herencia.
- Fase 2 del borrador (migrar el posicionamiento a CSS Anchor Positioning), salvo que D-2 la vuelva necesaria.
- Aplicar la CSP en `vite dev` o `vite preview` (D-8).
- Un CDN, proxy o balanceador delante del contenedor web que reescriba cabeceras.
- Cambios visuales, de textos, rutas, permisos o API.

## Criterios de éxito *(obligatorio)*

- **SC-001**: El 100 % de las respuestas HTML medidas (al menos 100 seguidas) tiene un nonce único de al menos 128 bits, igual en cabecera y HTML.
- **SC-002**: 0 apariciones de `'unsafe-inline'` en la CSP aplicada al documento, salvo desviación aprobada en D-2.
- **SC-003**: 0 violaciones CSP en el recorrido de 023 AC-09 y al abrir todos los overlays de 023 AC-06.
- **SC-004**: Un `<style>` sin nonce o con nonce incorrecto nunca se aplica (023 AC-08).
- **SC-005**: Las suites existentes (unitarias, E2E, críticas, visuales y axe) siguen en verde, y las baselines visuales no cambian sin aprobación.
- **SC-006**: `deploy/web-server.mjs` sigue sin dependencias y no se agrega ninguna dependencia nueva.
- **SC-007**: `pnpm verify` y el CI quedan en verde, incluidos `check-gate-gaming` y la trazabilidad `023 AC-NN`.

## Riesgos

- **Suposición sobre CSSOM**: si algún navegador soportado aplicara la CSP a estilos puestos por CSSOM, los menús podrían perder posición. Se descarta con la medición de 023 AC-10 antes de cerrar D-2.
- **Nonce no entregado a tiempo**: si `get-nonce` no recibe el nonce antes del primer `<style>`, el bloqueo de scroll de los diálogos deja de aplicarse en modo obligatorio.
- **Pruebas contra el servidor equivocado**: si la E2E corre contra `vite preview`, no hay CSP y la prueba pasa sin comprobar nada (FR-018).
- **Caché del HTML**: un HTML con nonce guardado y reutilizado rompería la coherencia entre cabecera y HTML.
- **`Select` de `packages/ui`**: si se empieza a usar sin pasar el nonce, su `<style>` quedaría bloqueado.

## Supuestos

- El documento siempre lo sirve `deploy/web-server.mjs` en los entornos desplegados (`deploy/Dockerfile.web`).
- La app es una SPA renderizada en el cliente, sin SSR, así que el HTML inicial no trae atributos `style` generados por React.
- El navegador de referencia para la verificación es Chromium, el que usa Playwright en CI.
- `node_modules` no está instalado en este workspace. Las versiones y el código de las dependencias se verificaron en `pnpm-lock.yaml` y en la instalación de `/workspace/agentlab`, que tiene las mismas versiones (`get-nonce` 1.0.1, `react-style-singleton` 2.2.3, `react-remove-scroll` 2.7.2, `react-remove-scroll-bar` 2.3.8, `@radix-ui/react-popper` 1.4.0, `react-dom` 19.3.1).

## Decisiones del owner (todas resueltas)

Javier aprobó los defaults D-1..D-8 el 2026-12-22 17:11 (UTC-3): "Aprobar spec 023 con los defaults y pasar a Planificador Specs". En cada fila rige la columna "Default recomendado". D-2 sigue condicionada a la medición de 023 AC-10: si aparece alguna violación `style-src-attr`, el fallback (b) se registra como desviación y requiere la aprobación explícita de Javier antes de aplicarse.

| Id | Decisión | Opciones | Default recomendado |
| --- | --- | --- | --- |
| **D-1** | Idioma de la spec | (a) Español, como 018-022 y el borrador; (b) inglés, como pide `.specify/memory/language-policy.md` para los artefactos | (a) Español, por coherencia con las specs vigentes de AgentLab. Si Javier prefiere cumplir la política al pie de la letra, se traduce. |
| **D-2** | Política de atributos `style` | (a) `style-src 'self' 'nonce-<nonce>'` sin `'unsafe-inline'`, si 023 AC-10 no muestra violaciones `style-src-attr`; (b) separar `style-src 'self'; style-src-elem 'self' 'nonce-<nonce>'; style-src-attr 'unsafe-inline'` como el borrador | (a), condicionada a la medición de 023 AC-10. Si aparece alguna violación `style-src-attr`, pasar a (b) como desviación aprobada. |
| **D-3** | Cómo llega el nonce a la app y a `get-nonce` | (a) `<meta name="csp-nonce" content="<nonce>">` en `index.html`, leída por código propio que entrega el nonce a `get-nonce`; (b) atributo `nonce` en `<script src="/theme-init.js">`, leído por la propiedad `nonce` del script; (c) importar `get-nonce` directamente desde `apps/web` para usar `setNonce()` | (a) para transportar el nonce, con código propio que lo asigne a `globalThis.__webpack_nonce__` antes de montar React, sin declarar dependencias nuevas. (c) solo si Javier aprueba declarar `get-nonce` como dependencia directa. |
| **D-4** | Modo de observación o reversa | (a) sin variable nueva: la política nueva queda aplicada desde el despliegue, validada antes en E2E; (b) variable de entorno en `deploy/web-server.mjs` con modo observación (`Content-Security-Policy-Report-Only` con la política nueva, manteniendo aplicada la vigente) y modo aplicado | (b) con valor por defecto aplicado. En observación, la política vigente sigue aplicada para no dejar el documento sin CSP. Un valor no admitido impide arrancar, con un mensaje claro. |
| **D-5** | HTML construido sin marcador o con el marcador repetido | (a) responder 500 sin cuerpo HTML; (b) servir el HTML con la CSP estricta sin nonce, lo que bloquea los `<style>` de runtime; (c) fallar al arrancar si `index.html` no tiene exactamente un marcador | (c) y, si ocurre en una respuesta, (a). Nunca servir el marcador literal ni volver a `'unsafe-inline'`. |
| **D-6** | Caché de las respuestas HTML | (a) `no-store`; (b) mantener `no-cache` | (a) `no-store`. |
| **D-7** | CSP de respuestas que no son HTML (404, `/healthz`, errores del proxy, assets) | (a) la misma política estricta sin nonce; (b) una política estricta con nonce igual | (a). |
| **D-8** | Alcance de servidores de desarrollo | (a) solo `deploy/web-server.mjs`; (b) también `vite dev` y `vite preview` | (a). `vite dev` inyecta CSS en `<style>` desde JavaScript y `vite preview` no envía CSP. |

## Desviaciones justificadas

- Ninguna por ahora. Cualquier uso de `'unsafe-inline'` en `style-src-attr` (D-2) o declaración de `get-nonce` como dependencia directa (D-3) requiere aprobación explícita de Javier y queda registrada aquí.
