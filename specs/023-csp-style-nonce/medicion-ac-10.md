# Medición temprana 023 AC-10 y decisión D-2

- **Fecha**: 2026-12-22 (America/Santiago, UTC-3)
- **Commit base**: `41f44ad` (`master`)
- **Navegador**: Chromium `159.0.8154.6` (Playwright)
- **Servidor**: `deploy/web-server.mjs` sirviendo `apps/web/dist` en modo `CSP_MODE=enforce`
- **Política medida (D-2 opción a)**: `default-src 'self'; img-src 'self' data:; style-src 'self' 'nonce-<nonce>'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`
- **Prueba ejecutada**: `apps/web/e2e/csp/csp-views.spec.ts` (`playwright test --config playwright.csp.config.ts --project enforce --workers=1`)

## Resultados por paso

| Paso | Escenario | Violaciones totales | Violaciones `style-src-attr` | `<style>` sin nonce | `data-scroll-locked` | Posición de menús / estilos |
| --- | --- | ---: | ---: | ---: | --- | --- |
| 1 | Inicio de sesión (401 en `/api/v1/auth/me`, 1440 px) | 0 | 0 | 0 | N/A | Fuente Inter y fondo compilado aplicados |
| 2 | 8 rutas (`/`, `/clients`, `/vault`, `/integrations`, `/mcp-tools`, `/mcp-factory`, `/approvals`, `/activity`) en claro y oscuro (1440 px) | 0 | 0 | 0 | N/A | Nonce único y coherente cabecera = meta en cada ruta |
| 3 | `FormDialog` "Nuevo cliente" en `/clients` + diálogo anidado de descarte (Escape) + guardar + toast de éxito | 0 | 0 | 0 | Presente al abrir, ausente al cerrar | Toast visible, `<style>` con nonce de la respuesta |
| 4 | `DropdownMenu` acciones de fila en `/vault` + `ConfirmDialog` "Revocar" + toast de error (500) | 0 | 0 | 0 | Presente en overlay modal | Menú junto al disparador y dentro del viewport; toast de error visible |
| 5 | `DropdownMenu` de filtros en `/activity` | 0 | 0 | 0 | N/A | Menú junto al disparador y dentro del viewport |
| 6 | Menú móvil "Menú" en `/clients` a 390 px + cierre con Escape | 0 | 0 | 0 | Presente al abrir, ausente al cerrar | `<style>` con nonce de la respuesta |
| 7 | Cambio de tema (claro/oscuro) y recarga de ruta SPA | 0 | 0 | 0 | N/A | Nuevo nonce distinto tras recarga |

## Hallazgo adicional durante la medición

Durante la primera corrida con escucha global `securitypolicyviolation` (`FR-019`), se detectó una violación preexistente de `script-src` (`blockedURI: "eval"`) al cargar el bundle: Zod v4 ejecuta una sonda JIT (`try { return Function(""), true } catch { return false }`) al evaluar sus esquemas si `globalThis.__zod_globalConfig.jitless` no está activo. Como `default-src 'self'` ya prohíbe `'unsafe-eval'`, esa sonda disparaba un evento `securitypolicyviolation` en cada carga de página.

Se resolvió configurando `globalThis.__zod_globalConfig = { ...globalThis.__zod_globalConfig, jitless: true }` en `apps/web/public/theme-init.js` (que corre antes de los módulos ES) y en `apps/web/src/csp-nonce.ts`, sin agregar dependencias ni relajar la CSP. Con eso, el recorrido completo quedó en **0 violaciones totales**.

## Decisión D-2 (T032)

- **Resultado**: **0 violaciones `style-src-attr`**, 0 violaciones `style-src` / `style-src-elem`, 0 violaciones totales y 0 errores CSP en consola.
- **Directiva definitiva aprobada**: **D-2 opción (a)** — `style-src 'self' 'nonce-<nonce>'` en respuestas HTML y `style-src 'self'` en respuestas no HTML, sin `'unsafe-inline'` ni separación `style-src-attr`.
- **Parada T032**: no requerida. Se continúa con T040..T060.
