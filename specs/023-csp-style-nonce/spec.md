# Especificación de Funcionalidad: CSP estricta sin `style-src 'unsafe-inline'`

**Rama de funcionalidad**: `023-csp-style-nonce`
**Creada**: 2026-12-18
**Estado**: Borrador (remediación planificada del hallazgo BAJO-2 de la revisión de seguridad)
**Origen**: Hallazgo 9 (`deploy/web-server.mjs` utiliza `style-src 'self' 'unsafe-inline'`).

## Resumen

Eliminar `'unsafe-inline'` de la directiva `style-src` en la cabecera `Content-Security-Policy` de `deploy/web-server.mjs` **sin romper el renderizado ni el posicionamiento de los componentes de interfaz** basados en Radix UI (`@agentlab/ui`).

### Por qué no se puede retirar hoy directamente

El análisis de `packages/ui` y sus dependencias instaladas confirmó dos fuentes de estilos inline en tiempo de ejecución:

1. **`@radix-ui/react-popper`** (usado por `@radix-ui/react-dropdown-menu` y `@radix-ui/react-select`): aplica atributos `style="..."` dinámicos (`transform: translate3d(...)`, `--radix-popper-available-width`, `--radix-popper-anchor-width`) para posicionar menús y selects flotantes.
2. **`react-remove-scroll` / `react-style-singleton`** (usado por `@radix-ui/react-dialog`): inyecta etiquetas `<style>` dinámicas en `<head>` para bloquear el scroll del fondo al abrir modales.

Retirar `'unsafe-inline'` sin distinguir `style-src-elem` de `style-src-attr` ni propagar nonces criptográficos provocaría menús/selects desposicionados y fallos de scroll-lock en los diálogos de `022-form-modals`.

## Restricciones y principios

- Cero regresiones visuales o funcionales en `apps/web` (diálogos, selects, dropdowns, toasts, tablas y formularios).
- Mantener `deploy/web-server.mjs` con módulos nativos de Node.js (sin dependencias externas).
- Cumplir `.specify/memory/security-guidelines.md` y validar con Playwright (0 errores `securitypolicyviolation` en consola).
- No relajar otras directivas CSP (`default-src 'self'`, `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'`).

## Escenarios de usuario y criterios de aceptación *(obligatorio)*

### Historia 1 — Etiquetas `<style>` protegidas por nonce por solicitud (Prioridad: P1)
Como responsable de seguridad, quiero que todas las hojas de estilo y etiquetas `<style>` inyectadas en el documento requieran un nonce criptográfico por respuesta HTTP (`style-src-elem 'self' 'nonce-<random>'`), de modo que ningún atacante pueda inyectar bloques `<style>` arbitrarios mediante XSS parcial o HTML injection.

- **Criterio 1**: `deploy/web-server.mjs` genera un nonce aleatorio de 128 bits (`crypto.randomBytes(16).toString("base64")`) en cada respuesta HTML (`index.html`), nunca reutilizado entre solicitudes ni cacheado (`Cache-Control: no-store` o `no-cache`).
- **Criterio 2**: El nonce se inyecta en la cabecera `Content-Security-Policy` (`style-src-elem 'self' 'nonce-...'`) y en una metaetiqueta `<meta name="csp-nonce" content="...">` del HTML servido.
- **Criterio 3**: `react-style-singleton` / `getNonce()` (o `window.__webpack_nonce__` / soporte nativo de `get-nonce` leído desde `<meta name="csp-nonce">`) adjunta el nonce a toda etiqueta `<style>` creada por `react-remove-scroll` al abrir cualquier `Dialog`.

### Historia 2 — Separación explícita de `style-src-attr` y plan de eliminación total (Prioridad: P1)
Como ingeniero de frontend, quiero que los diálogos, selects y menús de Radix UI mantengan su posicionamiento exacto sin violaciones CSP en consola mientras se evalúa o reemplaza el uso de atributos `style` dinámicos.

- **Criterio 4**: En Fase 1 (inmediata), la política separa explícitamente `style-src-elem 'self' 'nonce-<random>'` (bloqueando todo `<style>` sin nonce) de `style-src-attr 'unsafe-inline'` (acotando la excepción únicamente a atributos `style` de posicionamiento de Popper, sin permitir bloques `<style>`, `@import` ni selectores globales).
- **Criterio 5**: En Fase 2 (opcional/definitiva), se migra el posicionamiento flotante a CSS Anchor Positioning (cuando la matriz de navegadores soportados lo cubra) o a clases utilitarias/variables sin atributos inline, retirando también `style-src-attr 'unsafe-inline'` para lograr `style-src 'self' 'nonce-<random>'`.

### Historia 3 — Despliegue seguro con `Content-Security-Policy-Report-Only` (Prioridad: P2)
Como operador, quiero activar primero la nueva política en modo `Report-Only` en staging y en la suite E2E de Playwright para comprobar cero violaciones antes de pasar a modo `enforce`.

- **Criterio 6**: Una suite E2E en Playwright recorre todas las vistas principales (`/clients`, `/vault`, `/mcp-tools`, `/mcp-factory`, `/approvals`, `/integrations`, `/activity`), abre cada modal (`Dialog`), `Select` y `DropdownMenu`, y falla si ocurre cualquier evento `securitypolicyviolation`.

## Requisitos funcionales

- **FR-001**: `deploy/web-server.mjs` DEBE generar un nonce CSPRNG de al menos 128 bits por cada solicitud que sirva `index.html`.
- **FR-002**: `deploy/web-server.mjs` DEBE sustituir un marcador determinista (p. ej. `__CSP_NONCE__`) únicamente en `index.html` (no en assets inmutables `/assets/*`).
- **FR-003**: `apps/web/index.html` DEBE incluir `<meta name="csp-nonce" content="__CSP_NONCE__">` y los bundles CSS estáticos compilados por Vite DEBEN cargarse exclusivamente por `<link rel="stylesheet">` desde `'self'`.
- **FR-004**: El arranque de `apps/web` DEBE configurar el lector de nonce compatible con `get-nonce` (usado internamente por `react-style-singleton` / `react-remove-scroll`) antes de montar React.
- **FR-005**: La cabecera `Content-Security-Policy` DEBE evolucionar en dos fases verificables:
  - Fase 1: `default-src 'self'; img-src 'self' data:; style-src 'self'; style-src-elem 'self' 'nonce-<N>'; style-src-attr 'unsafe-inline'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`.
  - Fase 2 (tras eliminar estilos inline en atributos): `default-src 'self'; img-src 'self' data:; style-src 'self' 'nonce-<N>'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`.
- **FR-006**: El despliegue DEBE soportar una variable de entorno `CSP_MODE=report-only|enforce` en `deploy/web-server.mjs` para validar en staging antes de activar `enforce` en producción.

## Plan de verificación

1. Pruebas unitarias de `deploy/web-server.mjs`: comprobar que dos solicitudes consecutivas a `/` devuelven nonces distintos de >= 128 bits, que el nonce en la cabecera CSP coincide con `<meta name="csp-nonce">`, y que los assets bajo `/assets/*` no se reescriben.
2. Pruebas E2E con Playwright: escuchar `document.addEventListener("securitypolicyviolation", ...)` al abrir `Dialog`, `Select`, `DropdownMenu` y `Toast`, verificando 0 violaciones y coordenadas visibles dentro del viewport.
3. Validación en staging con `CSP_MODE=report-only` durante un ciclo completo de QA antes de promover `CSP_MODE=enforce`.
