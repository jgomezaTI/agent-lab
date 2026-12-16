# Especificación de funcionalidad: Profundidad, color e identidad visual (capa sobre la 020)

**Feature Branch**: `021-depth-and-color`
**Created**: 2026-12-15
**Status**: Approved. Spec del Revisor Front aprobada por Javier el 2026-12-15 22:08 (UTC-3): aprobó DV-1 a DV-6; dependencias: "Sí, lucide-react y una librería de toasts"; baselines nuevas: "Sí, súmalas" (`toast-light`, `empty-state-light`, `activity-avatars-dark`). Paso a implementación autorizado por Javier el 2026-12-16 12:01 (UTC-3): "dale la apruebo, mergea nomas y pasaas a la 021". Defaults de Haru que Javier puede cambiar: `@radix-ui/react-toast` 1.3.1 y `lucide-react` 1.72.0 con versión fija; `brand-400` para el ícono activo en oscuro; sparkline con `polyline`; fechas relativas bajo 24 h (D-3); textos de toast por entidad; todos los badges como pastillas suaves. Las enmiendas por decisión o por el código de 020 (base `master` 6115993) están marcadas "(021, enmienda)".
**Stack**: `nestjs-react` (solo web: `apps/web` + `packages/ui`; sin cambios de API, contratos, base de datos, rutas ni permisos)
**Depends On**: `018-linear-style-design-tokens-and-shell` (tokens, shell), `019-linear-style-page-patterns` (DataTable, StatusBadge, EmptyState, CreateSection, MasterDetail), `020-page-layout-polish` (PageLayout, PageHeader, PageSection, FilterBar, EmptyState rediseñado, bordes con token). **021 se implementa después de que 020 esté integrada** (020 mergeada a `master` en 6115993 con `--no-ff`): usa sus componentes y no los redefine.
**Input**: Javier (2026-12-15): la plataforma "se ve bastante plana" y quiere "darle más vida" sin salirse del estilo Linear sobrio de panel de administración. Ejes: (1) capas de superficie y elevación, (2) paleta con un acento de marca y semánticos, (3) iconografía, (4) identidad con avatares, (5) Home con pulso, (6) interacción, (7) contraste tipográfico.

> **Mockups**: `mockups/<vista>-<claro|oscuro>-<antes|despues>.png` (Home, Herramientas MCP vacía y con datos, Auditoría; 1440 px). Los "después" son **una aproximación**: se obtuvieron inyectando CSS y JS en el navegador sobre el Vite de `master` (`0c45dfe`), con la API simulada con datos de ejemplo (el backend local estaba caído al capturar). Los íconos, avatares, sparklines, tiempos relativos y el toast son SVG/DOM inyectados con datos ilustrativos; también aproximan parte de 020 (filtros con etiqueta arriba, padding de tabla, estado vacío). No son píxel-fieles a la implementación ni son baselines.

## Hallazgos del estado actual (verificados en el repo, `master` `0c45dfe`)

- **Superficies**: `--background` `oklch(0.985 0.002 265)`, `--card` blanco, `--sidebar` `oklch(0.962 0.003 265)` (`apps/web/src/index.css:55-61`): la diferencia fondo→card es 0.015 de luminosidad; se lee plano. Dark: fondo 0.17, card 0.20, sidebar 0.145.
- **Elevación**: no existe. 018 AC-07 pide `box-shadow: none` en Card y Table; solo Dialog y DropdownMenu llevan sombra (`--shadow-popover`, `dropdown-menu.tsx:48`). El gate `scripts/check-design-policy.mjs:19` (`large-shadow`) rechaza `shadow-md/lg/xl/2xl`.
- **Acento**: `--primary` ya es índigo `oklch(0.5 0.15 272)` (claro) y `oklch(0.64 0.15 272)` (oscuro). Se usa además en enlaces de texto (`summary-card.tsx:35`, `frequent-tasks.tsx:32`, `recent-activity.tsx:64`) y en el fondo del skeleton (`packages/ui/src/components/skeleton.tsx`: `bg-primary/10`). No hay escala 50–950 ni tokens "soft/ink" para estados.
- **Íconos**: `apps/web/ui.icons.json` declara `"library": "lucide-react"` como respaldo y `apps/web/src/icons/index.ts` dice que solo ese archivo puede importarlo, pero **lucide-react no está en ningún `package.json`, ni en el lockfile, ni en `node_modules`**; el módulo solo exporta un tipo. Los íconos reales son propios: `apps/web/src/shell/nav-icon.tsx` (8 trazados de 16 px, sin dependencia). Sidebar: ya cumple. PageHeader y estados vacíos: sin ícono.
- **Toast**: **no existe** componente de toast ni dependencia (ni sonner ni `@radix-ui/react-toast`; `packages/ui` solo trae dialog, dropdown-menu, label, select, slot). El aviso de guardado es una línea `<p role="status">` en `create-section.tsx:276`.
- **Avatares**: no existen. La API de auditoría entrega solo `actorId` ("anonymous" o un UUID, nunca nombre) y los clientes sí traen `displayName`.
- **Home**: `summary-card.tsx:23` documenta "No icon, chart or trend (spec 018 FR-008)". Las 5 tarjetas hacen una sola consulta `pageSize=1` y leen `total`. Todas las listas aceptan orden por `createdAt` y devuelven `createdAt` (contratos `clients`, `vault`, `mcp-factory`, `integrations`), y la auditoría acepta `from`/`to`; por eso hay tendencia derivable sin backend nuevo.
- **Interacción**: hay `transition-colors` suelto en enlaces del sidebar; no hay duración común. `index.css:139` ya aplica `prefers-reduced-motion` global. Aún hay "Cargando…" como texto en `session-gate.tsx:18`, `integrations-page.tsx:30` y `proposal-detail.tsx:122`; `ListState` ya usa skeletons.
- **Contraste**: `apps/web/src/theme/contrast.spec.ts` ya mide pares de tokens oklch con la fórmula WCAG; 021 solo agrega pares.

## Contrato de arquitectura y modularidad

- **Sin cambios de backend.** `apps/api`, `packages/contracts`, Prisma, OpenAPI, CASL, `routeTree.gen.ts` y URLs idénticos. Dependencias nuevas: solo `lucide-react` 1.72.0 (web) y `@radix-ui/react-toast` 1.3.1 (ui), aprobadas por Javier el 2026-12-15 22:08 (ver "Dependencias").
- Todo color, sombra y duración vive en `apps/web/src/index.css` como token; los componentes usan clases semánticas (`bg-card`, `shadow-card`, `text-success-ink`…). El gate `check-colors.mjs` sigue prohibiendo literales fuera de `index.css`.
- Componentes nuevos compartidos (`apps/web/src/shared/components/`, feature-agnósticos): `icons/index.ts` (único importador de `lucide-react`), `avatar.tsx`, `toast.tsx` (+ `use-toast.ts`; primitiva en `packages/ui` sobre `@radix-ui/react-toast`), `relative-time.tsx`; modificados: `Card`, `Badge`, `Skeleton`, `Table`, `Dialog` (packages/ui), `StatusBadge`, `PageHeader`, `EmptyState`, `SummaryCard`, `Sidebar`.
- Restricciones fijas intactas: sin gradientes, glassmorphism, glows ni emojis decorativos; Inter; filas de 40 px; sidebar de 240 px agrupado en Administración / Automatización / Auditoría; breadcrumbs + PageHeader; detalle maestro de 480 px desde 1280 px; escala de espaciado 4/8/12/16/24/32/48 y tipográfica 12/13/14/16/24 (018/020). Nada de comentarios que desactiven ESLint, directivas que ignoren errores de TypeScript, `.skip` ni `.only`.
- **Una sombra no es un glow**: las sombras son neutras (gris con temperatura, sin tinte de color, sin desenfoque mayor a 32 px, opacidad ≤ 0.16 en claro); el gate `glow` (nuevo, FR-025) rechaza sombras con color de acento o blur > 32 px.

## Escenarios de usuario y pruebas *(obligatorio)*

### Historia 1 - Capas que se distinguen de un vistazo (Prioridad: P1)
Como administrador, quiero distinguir el fondo, el sidebar, las tarjetas y lo que "flota" (menús, detalle, diálogos) sin que el panel se llene de bordes.
**Prueba independiente**: en Home, Herramientas MCP y Auditoría, en ambos temas, los fondos computados de app, sidebar y card son los de la tabla de superficies y el `box-shadow` de card, popover y diálogo coincide con su token.
**Escenarios**:
1. **Given** cualquier ruta, **When** carga, **Then** app, sidebar y card tienen tres tonos distintos y la card no tiene borde (`border-width: 0`) sino `shadow-card`.
2. **Given** un menú de fila abierto, **When** se mide, **Then** usa `shadow-popover` y está sobre cualquier card; un diálogo usa `shadow-dialog`.
3. **Given** `forced-colors: active`, **When** carga, **Then** las cards recuperan un borde de 1 px (la sombra no se dibuja en ese modo).

### Historia 2 - Un acento que guía y estados que se leen (Prioridad: P1)
Como administrador, quiero que el color de marca marque solo lo accionable y lo seleccionado, y que los estados se vean como etiquetas suaves legibles, no como texto gris sobre color.
**Prueba independiente**: gate de uso del acento; `contrast.spec.ts` con los pares de la tabla; StatusBadge de cada tono con fondo suave, texto oscuro del mismo tono y punto de forma.
**Escenarios**:
1. **Given** la acción primaria, el ítem activo del sidebar, el anillo de foco y la fila/opción seleccionada, **When** se miden, **Then** usan la escala de marca; en ningún otro lugar hay `bg-primary`/`text-primary`/`border-primary` (salvo la excepción de enlaces en prosa, D-4).
2. **Given** un StatusBadge de cualquier tono, **When** se mide, **Then** contraste texto/fondo ≥ 4.5:1 (valores en la tabla) y la forma del punto se mantiene.

### Historia 3 - Íconos y estados vacíos con intención (Prioridad: P2)
Como administrador, quiero un ícono lineal sobrio en el menú, en el encabezado de cada página y en los estados vacíos, para reconocer dónde estoy sin leer.
**Prueba independiente**: cada ítem del sidebar y cada PageHeader contiene un `svg` de 16×16 con `stroke-width 1.5` y `aria-hidden`; el empty state (si Javier aprueba DV-2) lo muestra dentro de una pastilla de 32 px.

### Historia 4 - Identidad: reconocer personas y clientes (Prioridad: P2)
Como administrador, quiero ver avatares con iniciales y color estable junto a cada cliente y actor, para ubicarlos rápido en tablas largas.
**Prueba independiente**: el mismo nombre produce siempre el mismo color y las mismas iniciales (test determinista); 8 cubos de color; contraste mínimo 7.9:1 (claro) / 9.0:1 (oscuro).

### Historia 5 - Home con pulso (Prioridad: P2)
Como administrador, quiero ver en Inicio cuánto hay, si cambió esta semana y qué pasó hace poco.
**Prueba independiente**: con la API simulada, cada tarjeta muestra etiqueta apagada, número de 24 px, sparkline de 7 días y una insignia "+N esta semana"; la actividad reciente muestra "hace 9 min" con la fecha completa en `title`.

### Historia 6 - Respuesta inmediata a mis acciones (Prioridad: P1)
Como administrador, quiero que todo responda con una transición corta, que la carga muestre esqueletos y que guardar o aprobar me confirme con un aviso, con movimiento reducido si lo pido.
**Prueba independiente**: duración 150 ms en hover; con `prefers-reduced-motion: reduce` no hay traslaciones ni pulso; aprobar una propuesta muestra un toast "Propuesta aprobada" (`role="status"`) que se cierra solo a los 5 s.

### Casos borde
- Nombre vacío o solo símbolos → avatar neutro con ícono `user` (sin hash).
- `actorId` UUID o "anonymous" → avatar neutro (no hay nombre; resolver nombres requiere backend, fuera de alcance).
- Lista de más de 100 elementos en una tarjeta de Home → la serie usa los 100 más recientes y la insignia dice "+99 esta semana" como tope visual ("+99").
- Una tarjeta cuyo endpoint falla → esa tarjeta muestra "No disponible" + "Reintentar" (018) sin sparkline; las demás no se afectan.
- Zona horaria: los "días" de la serie y los tiempos relativos usan `America/Santiago` (`format.ts`).
- Varios toasts → máximo 3 apilados; el más antiguo sale primero. Un error de red no se oculta solo.
- Modo oscuro: las sombras no se ven sobre fondos oscuros; la card lleva un anillo de 1 px translúcido dentro del propio `box-shadow` para separar (no es un borde adicional).
- Resolución 375 px: el sparkline se oculta bajo 640 px (la tarjeta queda número + insignia); el toast ocupa el ancho menos 32 px.

## Requisitos *(obligatorio)*

### Eje 1 — Capas de superficie y elevación

- **FR-001 (tokens de superficie)**: `index.css` MUST definir, con grises de temperatura fría (matiz 265, croma 0.005–0.012):

| Token | Claro | Oscuro | Cambia |
| --- | --- | --- | --- |
| `--background` (lienzo) | `oklch(0.965 0.005 265)` | `oklch(0.16 0.006 265)` | 0.985→0.965 / 0.17→0.16 |
| `--card` (superficie) | `oklch(1 0 0)` | `oklch(0.21 0.007 265)` | oscuro 0.20→0.21 |
| `--sidebar` | `oklch(0.94 0.006 265)` | `oklch(0.13 0.006 265)` | 0.962→0.94 / 0.145→0.13 |
| `--popover` (menús, toasts, diálogos) | `oklch(1 0 0)` | `oklch(0.25 0.008 265)` | oscuro 0.23→0.25 |
| `--muted` (encabezado de tabla, vacío) | `oklch(0.945 0.005 265)` | `oklch(0.24 0.006 265)` | claro 0.96→0.945 |
| `--accent` (hover neutro) | `oklch(0.935 0.006 265)` | `oklch(0.26 0.008 265)` | oscuro 0.22→0.26 (con 0.22 el hover sobre card 0.21 no se veía) |
| `--border` (hairline) | `oklch(0.9 0.005 265)` | `oklch(0.28 0.007 265)` | claro croma 0.004→0.005 |

  Escalones: en claro, sidebar (0.94) < lienzo (0.965) < card (1.0); en oscuro, sidebar (0.13) < lienzo (0.16) < card (0.21) < popover (0.25). El sidebar queda siempre más "hundido" que el contenido y la card más "alta".
- **FR-002 (escala de elevación)**: tokens en `index.css` y utilidades en `@theme inline`:

| Nivel | Uso | Token / clase | Claro | Oscuro |
| --- | --- | --- | --- | --- |
| 0 | lienzo, sidebar, filas | ninguna | — | — |
| 1 ("sm") | Card, contenedor de DataTable, tarjetas de Home | `--shadow-card` → `shadow-card` | `0 0 0 1px oklch(0.2 0.02 265 / 0.06), 0 1px 2px oklch(0.2 0.02 265 / 0.06)` | `0 0 0 1px oklch(1 0 0 / 0.07), 0 1px 2px oklch(0 0 0 / 0.4)` |
| 2 ("md") | DropdownMenu, Select, panel de detalle maestro, toast | `--shadow-popover` → `shadow-popover` (ya existe) | `0 0 0 1px oklch(0.2 0.02 265 / 0.06), 0 4px 12px oklch(0.2 0.02 265 / 0.10)` | `0 0 0 1px oklch(1 0 0 / 0.08), 0 4px 12px oklch(0 0 0 / 0.5)` |
| 3 ("lg") | Dialog, ConfirmDialog | `--shadow-dialog` → `shadow-dialog` | `0 0 0 1px oklch(0.2 0.02 265 / 0.08), 0 12px 32px oklch(0.2 0.02 265 / 0.16)` | `0 0 0 1px oklch(1 0 0 / 0.1), 0 12px 32px oklch(0 0 0 / 0.6)` |

  Los nombres `shadow-card/popover/dialog` evitan las clases `shadow-md/lg` que el gate `large-shadow` prohíbe (esas siguen prohibidas, igual que `drop-shadow`). Una sombra de más de 32 px de desenfoque o con croma > 0.03 queda prohibida (FR-025). El primer componente de cada sombra (`0 0 0 1px`) hace de borde sutil: **reemplaza** al `border` de Card, Dialog y Popover.
- **FR-003 (aplicación)**:
  - `Card` (`packages/ui/src/components/card.tsx:12`): `rounded-lg bg-card text-card-foreground shadow-card`, sin `border`.
  - Contenedor de `DataTable`: `overflow-hidden rounded-lg bg-card shadow-card`; encabezado `bg-muted`; separadores `border-border` solo **entre filas** (hairline), sin borde externo.
  - Tarjetas de Home y secciones de `CreateSection`: `bg-card shadow-card rounded-lg` sin borde.
  - `DropdownMenuContent`, `SelectContent`, toast: `bg-popover shadow-popover` (sin `border`).
  - `MasterDetail` (`master-detail.tsx:206`): la sección de detalle `rounded-lg bg-card shadow-popover` (nivel 2 porque es sticky y se superpone al flujo); ancho del detalle sin cambios (480 px desde 1280 px).
  - `DialogContent`: `bg-popover shadow-dialog rounded-lg`, sin `border`; el overlay no cambia.
  - Se mantienen con borde (hairline `border-border` o `border-input`): inputs, selects nativos y textareas (`--input`, 3:1), el `border-r` del sidebar, el `border-b` de la barra móvil, separadores de lista y los badges de contorno de formularios.
- **FR-004 (accesibilidad de la elevación)**: en `@media (forced-colors: active)` las utilidades `shadow-card/popover/dialog` MUST añadir `border: 1px solid CanvasText` (la sombra no se renderiza en ese modo); el foco visible no depende de la sombra.

### Eje 2 — Paleta

- **FR-005 (acento de marca)**: se formaliza el índigo que ya usa `--primary` (matiz 272) como escala `--brand-50…950` (independiente del tema, referencia para tokens):

| Paso | oklch | ≈ sRGB |
| --- | --- | --- |
| 50 | `oklch(0.97 0.014 272)` | #f2f5ff |
| 100 | `oklch(0.94 0.022 272)` | #e6ebfa |
| 200 | `oklch(0.88 0.05 272)` | #ccd6f9 |
| 300 | `oklch(0.8 0.1 272)` | #a7baff |
| 400 | `oklch(0.71 0.14 272)` | #839af8 |
| 500 | `oklch(0.6 0.17 272)` | #5f74e4 |
| 600 | `oklch(0.5 0.15 272)` | #4759b7 |
| 700 | `oklch(0.43 0.15 272)` | #3644a0 |
| 800 | `oklch(0.36 0.12 272)` | #29347b |
| 900 | `oklch(0.29 0.09 272)` | #1d2657 |
| 950 | `oklch(0.22 0.06 272)` | #111736 |

  Todos dentro de gamut sRGB. Mapeo a tokens semánticos: claro `--primary: brand-600`, `--primary-hover: brand-700`, `--ring: brand-600`, `--selected: oklch(0.93 0.03 272)`, `--selected-foreground: brand-700`; oscuro `--primary: oklch(0.64 0.15 272)` (sin cambio), `--primary-hover: oklch(0.70 0.15 272)`, `--ring: oklch(0.70 0.14 272)` (sin cambio), `--selected: oklch(0.28 0.05 272)`, `--selected-foreground: oklch(0.90 0.05 272)`. `--sidebar-accent` pasa a ser alias de `--selected`.
- **FR-006 (el acento solo en 4 lugares)**: el acento MUST usarse únicamente en (a) botón de acción primaria (`Button variant=default`), (b) ítem activo del sidebar (fondo `--selected`, texto `--selected-foreground`, ícono `brand-600` en claro y `brand-400` en oscuro (021, enmienda: `brand-600` sobre el `selected` oscuro da 2.36:1; `brand-400` da 5.58:1), `font-medium`), (c) anillo de foco (`:focus-visible`, `--ring`, 2 px, offset 1 px) y (d) selección: fila `aria-current="true"` de DataTable y MasterDetail (`bg-selected`), opción marcada del segmentado de tema, `::selection` (`bg-selected`) y `accent-color: var(--primary)` de controles nativos. Sustituye: la fila `aria-current="true"` de `data-table.tsx` (→ `bg-selected`), `skeleton.tsx` (`bg-primary/10` → `bg-muted`), enlaces de Home (`summary-card.tsx:35`, `frequent-tasks.tsx:32`, `recent-activity.tsx:64` → `text-foreground` con hover `bg-accent`/subrayado). Los enlaces de texto dentro de prosa conservan `text-primary` (excepción declarada, D-4).
- **FR-007 (semánticos suaves)**: tokens `--<tono>-soft` (fondo) y `--<tono>-ink` (texto oscuro del mismo matiz) para éxito, advertencia (alias visual de `pending`), peligro, info (nuevo), neutro y `merged` (se conserva el sexto tono de 019 D-5); los puntos (`--success`, `--pending`, `--danger`, `--merged`) **no cambian**; `--info` y `--neutral` son nuevos:

| Tono | soft claro | ink claro | punto claro | soft oscuro | ink oscuro | punto oscuro |
| --- | --- | --- | --- | --- | --- | --- |
| éxito | `oklch(0.95 0.045 155)` | `oklch(0.36 0.09 155)` | `oklch(0.52 0.12 155)` | `oklch(0.28 0.05 155)` | `oklch(0.88 0.09 155)` | `oklch(0.7 0.15 155)` |
| advertencia | `oklch(0.95 0.039 75)` | `oklch(0.36 0.078 75)` | `oklch(0.62 0.13 75)` | `oklch(0.28 0.05 75)` | `oklch(0.88 0.09 75)` | `oklch(0.8 0.13 80)` |
| peligro | `oklch(0.95 0.025 27)` | `oklch(0.36 0.13 27)` | `oklch(0.55 0.19 27)` | `oklch(0.28 0.05 27)` | `oklch(0.88 0.062 27)` | `oklch(0.68 0.17 25)` |
| info | `oklch(0.95 0.027 235)` | `oklch(0.36 0.078 235)` | `oklch(0.55 0.116 235)` | `oklch(0.28 0.05 235)` | `oklch(0.88 0.068 235)` | `oklch(0.72 0.15 235)` |
| neutro | `oklch(0.95 0.005 265)` | `oklch(0.36 0.01 265)` | `oklch(0.55 0.01 265)` | `oklch(0.28 0.01 265)` | `oklch(0.88 0.01 265)` | `oklch(0.72 0.01 265)` |
| merged | `oklch(0.95 0.03 295)` | `oklch(0.36 0.1 295)` | `oklch(0.52 0.15 295)` | `oklch(0.28 0.05 295)` | `oklch(0.88 0.09 295)` | `oklch(0.7 0.14 295)` |

  Regla: el texto de un estado **nunca** es gris sobre color; es el `ink` del mismo tono sobre su `soft`. El texto secundario (`muted-foreground`) solo va sobre superficies neutras o sobre `selected` (verificado abajo).
- **FR-008 (StatusBadge suave)**: `StatusBadge` renderiza una pastilla `inline-flex h-6 items-center gap-2 rounded-full px-2 text-[13px] font-medium` (021, enmienda: `gap-1.5` = 6 px queda fuera de la escala de 020 y falla `layout-scale`) con `bg-<tono>-soft text-<tono>-ink` y **mantiene el punto con su forma** (anillo, círculo, cuadrado, rombo; 019 AC-06; las reglas `forced-colors` de `index.css:150-170` siguen valiendo). Todas las variantes de `Badge` (`packages/ui/.../badge.tsx`) pasan a pastilla suave sin relleno de acento: `default`, `outline` y `secondary` → `bg-neutral-soft text-neutral-ink border-transparent`; `destructive` → `bg-danger-soft text-danger-ink border-transparent` (021, enmienda: default de Haru "todos los badges como pills suaves").
- **FR-009 (contraste verificado)**: `contrast.spec.ts` MUST agregar los pares de la tabla (misma fórmula WCAG ya usada por el archivo: oklch→sRGB lineal con recorte, luminancia 0.2126/0.7152/0.0722). Valores calculados al redactar la spec:

| Par (texto/forma sobre fondo) | Claro | Oscuro | Mínimo |
| --- | --- | --- | --- |
| `foreground` sobre lienzo | 16.36 | 16.77 | 4.5 |
| `muted-foreground` sobre card | 7.44 | 7.14 | 4.5 |
| `muted-foreground` sobre lienzo | 6.72 | 7.82 | 4.5 |
| `muted-foreground` sobre sidebar | 6.24 | 8.11 | 4.5 |
| `muted-foreground` sobre popover | — | 6.45 | 4.5 |
| `muted-foreground` sobre hover (`accent`) | 6.15 | 6.26 | 4.5 |
| `muted-foreground` sobre `selected` | 6.04 | 5.92 | 4.5 |
| `primary-foreground` sobre `primary` (botón) | 6.05 | 5.75 | 4.5 |
| `primary-foreground` sobre `primary-hover` | 8.22 | 7.27 | 4.5 |
| enlace `primary` sobre card (claro) / `oklch(0.74 0.13 272)` (oscuro) | 6.23 | 7.54 | 4.5 |
| `selected-foreground` sobre `selected` (ítem activo, texto) | 6.87 | 10.85 | 4.5 |
| ícono `brand-600` sobre `selected` | 5.06 | — | 3 |
| anillo de foco sobre card / lienzo / sidebar | 6.23 / 5.63 / 5.22 | 7.10 sobre lienzo | 3 |
| borde de input (`--input`) sobre card | 3.95 | 3.81 | 3 |
| texto de peligro (`--danger` oscuro 0.68) sobre card | 6.62 (`destructive` 0.5) | 5.69 | 4.5 |
| `ink` sobre `soft`: éxito / advertencia / peligro / info / neutro / merged | 9.14 / 9.48 / 9.91 / 9.29 / 9.39 / 9.70 | 10.31 / 10.14 / 10.13 / 10.21 / 10.17 / 10.15 | 4.5 |
| punto sobre `soft` (SC 1.4.11): éxito / advertencia / peligro / info / neutro / merged | 4.56 / 3.21 / 4.58 / 4.13 / 4.19 / 5.04 | 5.71 / 7.77 / 4.78 / 5.98 / 5.88 / 5.29 | 3 |
| avatar: texto sobre fondo (peor de 8 matices) | 7.90 | 9.00 | 4.5 |

  Los valores en gris (`muted-foreground` claro `oklch(0.45 0.012 265)`, oscuro `oklch(0.72 0.01 265)`) y `foreground` no cambian. Cada par nuevo se agrega con su mínimo; si un valor cae bajo el mínimo, el test falla. (Referencia: `foreground` oscuro 0.95 sobre `accent` 0.26 = 13.43; sobre card = 15.31.)

### Eje 3 — Iconografía

- **FR-010 (módulo de íconos sobre lucide-react)** (021, enmienda: Javier aprobó `lucide-react`): `apps/web/src/icons/index.ts` MUST exportar `Icon({ name, size = 16 })` y `IconName`, y es el único archivo que importa `lucide-react` (import por ícono, p. ej. `lucide-react/icons/house`); el SVG renderizado lleva `stroke="currentColor"`, `stroke-width 1.5`, `aria-hidden="true"`, `focusable="false"`. Conjunto inicial (20): `home`→house, `folder`, `lock`, `link`, `grid`→layout-grid, `box`, `git-branch`, `pulse`→activity, `inbox`, `search`, `user`, `building`→building-2, `check`, `alert`→triangle-alert, `info`, `x`, `chevron-right`, `download`, `plus`, `more`→ellipsis. `nav-icon.tsx` se elimina. `ui.icons.json` sigue declarando `"library": "lucide-react"` (sin cambio).
- **FR-011 (sidebar y PageHeader)**: cada ítem del sidebar (8) conserva su ícono de 16 px, color `text-muted-foreground` y `text-brand-600 dark:text-brand-400` cuando está activo (021, enmienda); `PageHeader` recibe `icon: IconName` (por defecto el de `featureRoutes`, que gana un campo `icon`) y lo muestra en una pastilla `size-8 rounded-lg bg-card shadow-card` con el ícono de 16 px en `text-muted-foreground`, a 12 px del título (estructura exacta de 020 FR-003 con la pastilla como primer hijo de la fila del título). El ícono es decorativo (`aria-hidden`); el título sigue siendo el único `h1`.
- **FR-012 (ícono en estado vacío; DV-2 aprobada)**: `EmptyState` (020 FR-006) reemplaza el `<svg>` literal de 20 px que trajo 020 por una pastilla `size-8 rounded-lg bg-card shadow-card` sobre el título con un `<Icon>` de 16 px en `text-muted-foreground` (`inbox` para vacío, `search` para vacío por filtros). El ícono NO se escribe como `<svg>` dentro de `empty-state*.tsx`: va por `<Icon>`. Enmienda del gate (021, más estricta, no más laxa): nueva regla `empty-state-icon-only` que prohíbe `<svg` o `<img` literales en `empty-state*.tsx`; `empty-state-prop-art` sigue rechazando `<svg>`/`<img>` pasados como hijos de `<EmptyState>`; `<Icon>` se permite; `empty-state-art` y `empty-state-image` se mantienen. Fixtures y self-test actualizados.
- **FR-013 (librería)** (021, enmienda): `lucide-react` 1.72.0 con versión fija en `apps/web`, aprobada por Javier ("Sí, lucide-react y una librería de toasts", 2026-12-15 22:08), importada solo desde `icons/index.ts` (`mas/icon-library`); pasa por `check-new-deps.mjs` (≥ 30 días, licencia ISC) y por el gate de tamaño.

### Eje 4 — Identidad

- **FR-014 (Avatar)**: `apps/web/src/shared/components/avatar.tsx`: `Avatar({ name, size = 24 })` → `<span aria-hidden="true" class="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold">` (12 px de texto; 021, enmienda: `text-xs` porque `text-[12px]` falla `layout-scale`, círculo, sin `<img>` para no tocar el gate de imágenes decorativas). Iniciales: se separa el nombre por `[._\-\s]+`; con ≥ 2 partes, primera letra de las dos primeras; con una, sus dos primeras letras; mayúsculas. Color: hash FNV-1a de 32 bits sobre el nombre en minúsculas sin espacios sobrantes, módulo 8 → matiz de `[272, 155, 27, 235, 75, 330, 195, 305]`; fondo `oklch(0.92 0.05 <h>)` y texto `oklch(0.36 0.10 <h>)` en claro; fondo `oklch(0.32 0.07 <h>)` y texto `oklch(0.90 0.07 <h>)` en oscuro (tokens `--avatar-1…8-bg/fg` en `index.css`). Nombre vacío, UUID o `anonymous` → variante neutra (`bg-muted text-muted-foreground`) con `<Icon name="user">`. Tamaños: 24 px (tablas, listas) y 32 px (cabeceras).
- **FR-015 (dónde)**: junto al nombre del cliente en cualquier tabla o lista que lo muestre (`clients-page` lista de clientes, columna "Cliente" de servidores de conocimiento, conexiones, reglas y entregas, secretos); junto al actor en Auditoría (columna "Actor") y en "Actividad reciente" de Home. El nombre siempre sigue visible al lado (el avatar no reemplaza texto). **Limitación**: hoy el actor es `actorId` (sin nombre); con valores como "ana.rojas" se ve como en los mockups, con UUID o `anonymous` se ve la variante neutra. Resolver nombres de usuario requiere un endpoint nuevo: fuera de alcance.

### Eje 5 — Home con pulso

- **FR-016 (tarjeta de métrica)**: `SummaryCard` (con la estructura de 020 FR-012: tarjeta-enlace) MUST mostrar, en este orden y con `gap-2`: etiqueta `text-[13px] font-medium text-muted-foreground`; número `text-2xl font-semibold leading-8 tracking-title tabular-nums` (24 px; la escala 018/020 no admite más); sparkline de 7 días (SVG 96×24, trazo `currentColor` 1.5 en `text-muted-foreground`, sin relleno, sin ejes; `aria-hidden` con la descripción en el nombre accesible de la tarjeta: "Clientes activos: 3, 2 nuevos esta semana"); insignia de tendencia `h-5 rounded-full px-2 text-xs font-medium` (021, enmienda: `text-xs`) con tono semántico suave ("+2 esta semana" éxito; "4 nuevas esta semana" advertencia en aprobaciones pendientes; "1 esta semana" peligro en entregas con error; "Sin cambios" neutro). Sin color de acento. El hint de estado cero (`dashboard.hint.*`) se conserva cuando el total es 0. **Desviación DV-3** (018 FR-008 prohíbe tendencia y gráfico).
- **FR-017 (series sin backend nuevo)**: cada tarjeta pasa de `pageSize=1` a **una** consulta por tarjeta al mismo endpoint de lista con `sort=createdAt`, `order=desc`, `pageSize=100` (`MAX_PAGE_SIZE`) y los mismos filtros de hoy; `total` sigue siendo el número, y la serie son los **nuevos por día** de los últimos 7 días (conteo por `createdAt` en `America/Santiago` con los ítems devueltos). No es historial de estado: "Propuestas por aprobar" muestra cuántas propuestas se **crearon** por día, no cuántas estaban pendientes cada día (la etiqueta de la insignia lo dice: "nuevas"). Lo que exigiría datos de backend (evolución real del estado, comparación contra la semana anterior, SLA) queda **fuera de alcance**. `staleTime` 30 s y `retry: false` sin cambios.
- **FR-018 (actividad reciente y tiempos relativos)**: "Actividad reciente" usa filas `min-h-10` con Avatar + evento + StatusBadge y, a la derecha, el actor y el tiempo relativo. `RelativeTime` (`shared/components/relative-time.tsx`) formatea con `Intl.RelativeTimeFormat("es-CL", { numeric: "auto" })`: < 1 min "ahora", < 60 min "hace N min", < 24 h "hace N h", < 7 días "hace N días", si no fecha corta (`formatDateTime`); renderiza `<time dateTime title="<fecha completa>">` y se refresca cada 60 s con un solo temporizador compartido. En Auditoría la columna "Fecha" usa `RelativeTime` solo para < 24 h y la fecha corta absoluta después (con `title` completo siempre) — ver D-3.

### Eje 6 — Interacción

- **FR-019 (transiciones)**: token `--duration-fast: 150ms` y utilidad `transition-ui` (`transition-property: color, background-color, border-color, box-shadow, opacity; duration: 150ms; timing: ease-out`) aplicada a: `Button`, enlaces del sidebar, filas de tabla (`tr`), tarjetas-enlace de Home, `Input`/`NativeSelect`/`Textarea`, ítems de menú. Prohibido animar `width`, `height`, `margin` o `transform` en hover (sin saltos de layout). El hover de tarjeta-enlace sube de nivel de fondo (`hover:bg-accent`), no de elevación.
- **FR-020 (fila activa)**: la fila abierta (`aria-current="true"`) y el ítem del sidebar activo usan `--selected` (FR-006); el hover usa `--accent`; el foco de teclado el anillo. Hover y activo son distinguibles entre sí (claro: 0.935 sin croma vs 0.93 con croma 0.03; además la fila activa lleva `font-medium` en su celda principal).
- **FR-021 (skeletons)**: ningún "Cargando…" visible. `session-gate.tsx:18` → esqueleto del shell (sidebar de 240 px con 8 barras de 36 px y encabezado con barras de 24 px y 16 px); `integrations-page.tsx:30` → `Skeleton h-5 w-48` ×2; `proposal-detail.tsx:122` → esqueleto de las secciones del detalle. `Skeleton` = `rounded-md bg-muted motion-safe:animate-pulse` (neutro, ya no `primary/10`). El texto "Cargando" se conserva solo como `aria-label` / `sr-only` del contenedor con `aria-busy="true"` (019 FR-007).
- **FR-022 (toasts sobre `@radix-ui/react-toast`)** (021, enmienda: Javier aprobó una librería de toasts; se usa `@radix-ui/react-toast` 1.3.1, primitiva genérica en `packages/ui/src/components/toast.tsx`): `Toaster` + `useToast()` (`shared/components/toast.tsx`, `shared/hooks/use-toast.ts`) montado una vez en `AppShell`: región fija `bottom-6 right-6` (24 px) de máx. 360 px de ancho (`left-4 right-4` bajo 640 px), pila de máx. 3 con `gap-2`; cada toast `rounded-lg bg-popover p-3 shadow-popover` con ícono de 16 px (`check` éxito, `alert` peligro/advertencia, `info`), título `text-sm font-medium`, descripción opcional `text-[13px] text-muted-foreground` y botón de cerrar de 32 px (≥ 24 px). anuncio por la región viva de Radix: cortés (`role="status"`, `aria-live="polite"`) para éxito/info y asertiva (`aria-live="assertive"`) para peligro (021, enmienda: Radix no pone rol en el toast y anuncia por su propia región; agregar `role="alert"` duplicaría el anuncio); cierre automático a los **5 s** para éxito/info, los de peligro quedan hasta que se cierren; el temporizador se pausa con hover y foco (WCAG 2.2.1). Entra con 150 ms (`opacity 0→1` y `translate-y 4px→0`). **Eventos obligatorios**: creación exitosa (reemplaza la línea `role="status"` de `create-section.tsx:276`; DV-4), aprobar y rechazar propuesta, rotar/revocar secreto, sincronizar servidor de conocimiento, y error de guardado (peligro, con la causa en es-CL; el mensaje del servidor sigue yendo en el formulario). Copy: una clave por entidad para concordar en género ("Cliente creado", "Conexión creada", "Regla creada", …; 021, enmienda), "Secreto revocado" (nuevo), "Propuesta aprobada", "Propuesta rechazada", "Secreto rotado", "Sincronización iniciada".
- **FR-023 (movimiento reducido)**: con `prefers-reduced-motion: reduce` no hay `translate` ni `animate-pulse` ni transición mayor a 0.01 ms (el `*` global de `index.css:139` se conserva) y los toasts solo aparecen/desaparecen con opacidad instantánea.

### Eje 7 — Contraste tipográfico

- **FR-024**: dentro de la escala 12/13/14/16/24 de 018/020: `h1` `text-2xl font-semibold leading-8 tracking-title`, `h2` de sección `text-base font-semibold leading-6 tracking-title` (`--tracking-title: -0.02em` en `@theme inline` → `tracking-title`; `h3` `text-sm font-semibold` sin tracking); texto secundario (descripciones, ayudas, conteos, columnas no principales) en `text-muted-foreground`; datos principales (nombre en la primera columna de tabla, número de tarjeta, título de fila) en `text-foreground font-medium`; etiquetas de formulario `text-[13px] font-medium`; nunca gris sobre un fondo con color (FR-007). El tracking no se aplica a texto ≤ 14 px. Los pesos permitidos siguen siendo 400/500/600.

### Gates y trazabilidad

- **FR-025 (gates)** (021, enmienda: `accent-scope` cubre `(bg|text|border|ring|fill|stroke|outline)-(primary|primary-hover|brand-N)` fuera de `button.tsx`, `sidebar-nav.tsx` y tests; hoy no existe componente de enlace en prosa, D-4 sin ocurrencia; la enmienda de estado vacío es la regla nueva `empty-state-icon-only` de FR-012): `scripts/check-design-policy.mjs` gana: `shadow-allowlist` (solo `shadow-none`, `shadow-card`, `shadow-popover`, `shadow-dialog`; `shadow-md/lg/xl/2xl` siguen fallando por `large-shadow`), `glow` (`box-shadow` o `shadow-[…]` con color distinto de gris/negro/blanco o desenfoque > 32 px en `apps/web/src` y `packages/ui/src`), `accent-scope` (`bg-primary`, `text-primary`, `border-primary`, `ring-primary` solo en `button.tsx`, `sidebar-nav.tsx`, el componente de enlace en prosa y los archivos de test) y la enmienda de `empty-state-art` de FR-012 **solo si DV-2 se aprueba**. Cada regla con fixtures `ok`/`bad` y `--self-test`. `check-colors.mjs` y `check-gate-gaming.mjs` pasan sin cambios de umbrales.
- **FR-026 (trazabilidad)**: los tests citan `021 AC-NN`; `node scripts/check-spec-traceability.mjs --spec specs/021-depth-and-color` se agrega a `verify`.
- **FR-027 (sin backend ni dependencias)**: ver contrato; el diff final no toca `apps/api`, `packages/contracts`, `prisma`, `routeTree.gen.ts` ni CASL, y `package.json`/lockfile solo agregan `lucide-react` 1.72.0 (web) y `@radix-ui/react-toast` 1.3.1 (ui), aprobadas por Javier.

## Tabla de medidas (referencia única)

| Elemento | Medida | Clases / token |
| --- | --- | --- |
| Lienzo / sidebar / card (claro) | L 0.965 / 0.94 / 1.0 | `bg-background` / `bg-sidebar` / `bg-card` |
| Lienzo / sidebar / card / popover (oscuro) | L 0.16 / 0.13 / 0.21 / 0.25 | ídem |
| Card | sin borde, sombra nivel 1, radio 8 px | `rounded-lg shadow-card` |
| Popover, menú, toast, detalle maestro | nivel 2 | `shadow-popover` |
| Diálogo | nivel 3 | `shadow-dialog` |
| Pastilla de ícono (PageHeader, vacío) | 32×32, radio 8, ícono 16 | `size-8 rounded-lg bg-card shadow-card` |
| Ícono | 16×16, trazo 1.5 | `Icon size=16` |
| Avatar | 24 px (32 px en cabeceras), círculo, texto 12 px 600 | `Avatar` |
| Insignia de estado | alto 24 px, padding horizontal 8 px, radio completo, texto 13 px 500 | `h-6 px-2 rounded-full` |
| Número de tarjeta de Home | 24/32 px, 600, tabular | `text-2xl leading-8` |
| Sparkline | 96×24 px, trazo 1.5 | `text-muted-foreground` |
| Transición | 150 ms ease-out | `transition-ui` |
| Toast | ≤ 360 px, 24 px del borde, 8 px entre toasts, 5 s | `bottom-6 right-6 gap-2` |
| Foco | 2 px, offset 1 px, `--ring` | global |
| Títulos | h1 24/32 · h2 16/24 · tracking −0.02em | `tracking-title` |

## Criterios de aceptación

- **AC-01**: Given Home, Herramientas MCP y Auditoría en claro y oscuro, when se leen estilos computados, then `background-color` del lienzo, del sidebar y de una card son exactamente los de FR-001 (convertidos a rgb), los tres son distintos entre sí, y la card tiene `border-top-width: 0px` y `box-shadow` igual al valor de `--shadow-card`.
- **AC-02**: Given un menú de fila abierto, un toast y un diálogo, when se miden, then sus `box-shadow` son `--shadow-popover` (menú, toast), `--shadow-popover` (panel de detalle maestro con `proposalId`) y `--shadow-dialog` (diálogo); ningún desenfoque supera 32 px; en `forced-colors: active` la card, el popover y el diálogo tienen `border: 1px solid`.
- **AC-03**: Given el código de `apps/web/src` y `packages/ui/src`, when corre `pnpm lint`, then pasan `shadow-allowlist`, `glow`, `accent-scope`, `large-shadow`, `gradient`, `backdrop` y `check-colors`; los fixtures `bad` de cada regla fallan y los `ok` pasan.
- **AC-04**: Given `contrast.spec.ts`, when corre, then incluye todos los pares de FR-009 y todos cumplen su mínimo (4.5:1 texto, 3:1 forma/foco/borde de control) en `:root` y `.dark`.
- **AC-05**: Given el botón primario, el ítem activo del sidebar, el foco, una fila seleccionada y `::selection`, when se miden en ambos temas, then su color proviene de la escala de marca (`--primary`, `--selected`, `--ring`); ningún otro elemento de las 8 vistas + login tiene color con matiz 272 y croma > 0.05 (prueba de barrido de estilos computados, excepto enlaces en prosa y los avatares del matiz 272, que tienen croma ≤ 0.10 pastel por diseño y son `aria-hidden`).
- **AC-06**: Given un StatusBadge de cada tono en ambos temas, when se mide, then `height` 24 px, fondo `--<tono>-soft`, texto `--<tono>-ink`, punto con su forma (`data-tone-shape`) y contraste ink/soft ≥ 4.5:1.
- **AC-07**: Given los 8 ítems del sidebar y cada PageHeader, when se inspeccionan, then cada uno contiene un `svg` de `width=16` `height=16` `stroke-width=1.5` `aria-hidden="true"`; el PageHeader tiene la pastilla de 32 px a 12 px del título y exactamente un `h1`.
- **AC-08**: Given (solo si DV-2 se aprueba) cada lista vacía de la matriz, when carga, then el EmptyState muestra la pastilla de 32 px con un `Icon` de 16 px sobre el título y no contiene `<svg>` escrito en el archivo del componente; si DV-2 no se aprueba, no contiene `svg` (020 AC-07).
- **AC-09**: Given la función `initials` y el hash, when se prueban con `"Enaex"`, `"Banco Internacional"`, `"ana.rojas"`, `"javier.gomez"`, `""`, un UUID y `"anonymous"`, then devuelven `EN`, `BI`, `AR`, `JG`, neutro, neutro y neutro; el mismo nombre da siempre el mismo matiz (100 repeticiones), los 8 cubos se usan con 1 000 nombres de prueba y ningún cubo recibe más del 25 %; el contraste texto/fondo mínimo es ≥ 7.9:1 (claro) y ≥ 9.0:1 (oscuro).
- **AC-10**: Given Auditoría y la lista de clientes con datos simulados, when carga, then cada fila muestra el avatar de 24 px junto al texto del actor/cliente y la fila sigue midiendo 40 px.
- **AC-11**: Given Home con 5 endpoints simulados, when carga, then cada tarjeta tiene etiqueta (13 px), número (24 px, 600), sparkline de 7 puntos y la insignia con la suma de los últimos 7 días; se emite **una** petición por tarjeta con `sort=createdAt&order=desc&pageSize=100` y ninguna con `pageSize=1`; si una falla, solo esa tarjeta muestra "No disponible" y "Reintentar"; a 375 px no hay sparkline.
- **AC-12**: Given `RelativeTime` con 30 s, 9 min, 3 h, 2 días y 10 días de antigüedad, when se formatea (reloj fijo), then devuelve "ahora", "hace 9 min", "hace 3 h", "hace 2 días" y la fecha corta; el `title` contiene la fecha completa y `dateTime` el ISO.
- **AC-13**: Given Button, enlace del sidebar, fila de tabla, tarjeta-enlace, Input y ítem de menú, when se leen estilos, then `transition-duration: 0.15s` y las propiedades son solo color, fondo, borde, sombra y opacidad; con `prefers-reduced-motion: reduce` la duración es ≤ 0.01 ms y no hay `animate-pulse`.
- **AC-14**: Given la fila con `aria-current="true"`, when se mide, then `background-color` = `--selected` y es distinto del hover (`--accent`); el ítem activo del sidebar tiene `--selected` de fondo y `--selected-foreground` de texto.
- **AC-15**: Given cada pantalla en estado de carga, when se inspecciona el DOM, then no hay texto visible "Cargando…"; existe un contenedor con `aria-busy="true"` y esqueletos `bg-muted` (sin `primary`).
- **AC-16**: Given aprobar una propuesta, crear un cliente y un error 500 al guardar, when ocurren, then aparecen toasts anunciados por la región viva de Radix: cortés (`role="status"`, `aria-live="polite"`) para los dos primeros y asertiva (`aria-live="assertive"`) para el error (021, enmienda); los dos primeros desaparecen a los 5 s (reloj simulado) y se pausan con hover/foco; el de error no desaparece solo; el cierre mide ≥ 32 px; máximo 3 apilados; con movimiento reducido no hay `translate`.
- **AC-17**: Given `h1`, `h2` de sección y texto secundario en las 8 vistas, when se leen estilos, then `font-weight` 600, tamaños 24 y 16 px, `letter-spacing` −0.48 px y −0.32 px respectivamente; ningún texto ≤ 14 px lleva tracking; ningún tamaño fuera de 12/13/14/16/24 px.
- **AC-18**: Given las 8 rutas + login en claro y oscuro a 1440 y 375 px, when corre axe, then cero violaciones; Tab recorre filtros → tabla → paginador con foco visible; el toast no roba el foco.
- **AC-19**: Given el diff final contra `master` (más 020), then nada cambia bajo `apps/api`, `packages/contracts`, `prisma`, `routeTree.gen.ts` ni CASL; `package.json` y el lockfile solo agregan las dos dependencias aprobadas (`lucide-react` 1.72.0, `@radix-ui/react-toast` 1.3.1); `pnpm lint`, `typecheck`, `i18n:check` y `test` pasan; las baselines de la sección correspondiente quedan regeneradas y **aprobadas por Javier**.

## Matriz de vista contra FR

| Vista | FR |
| --- | --- |
| Shell y sidebar | 001, 002, 006, 010, 011, 019, 020, 021, 023 |
| Inicio | 001, 002, 003, 006, 007, 008, 011, 014, 015, 016, 017, 018, 019, 021, 024 |
| Clientes y Repositorios | 003, 008, 011, 012, 014, 015, 019, 020, 022, 024 |
| Herramientas MCP | 003, 007, 008, 011, 012, 014, 015, 019, 020, 022, 024 |
| Fábrica MCP | 003, 006, 007, 008, 011, 012, 019, 020, 021, 022, 024 |
| Aprobaciones y PR | 003, 006, 007, 008, 011, 012, 019, 020, 021, 022, 024 |
| Integraciones | 003, 007, 008, 011, 012, 014, 015, 019, 021, 022, 024 |
| Bóveda | 003, 007, 008, 011, 012, 014, 015, 019, 022, 024 |
| Auditoría | 003, 007, 008, 011, 012, 014, 015, 018, 019, 024 |
| Login | 001, 002, 003, 006, 019, 024 |
| Diálogos y menús (global) | 002, 003, 004, 019 |

## Textos (es-CL)

| Contexto | Clave sugerida | Texto |
| --- | --- | --- |
| Tendencia en Home | `dashboard.trend.new` / `dashboard.trend.none` | "+{{n}} esta semana" / "Sin cambios" · "{{n}} nuevas esta semana" (propuestas) · "{{n}} esta semana" (entregas con error) |
| Tiempo relativo | `time.now` … | "ahora", "hace {{n}} min", "hace {{n}} h", "hace {{n}} días" |
| Toasts | `toast.created.<entidad>`, `toast.revoked`, `toast.approved`, `toast.rejected`, `toast.rotated`, `toast.syncStarted`, `toast.dismiss` | "Cliente creado", "Conexión creada", … (una por entidad), "Secreto revocado", "Propuesta aprobada", "Propuesta rechazada", "Secreto rotado", "Sincronización iniciada", "Cerrar aviso" |
| Esqueleto accesible | `common.loading` | "Cargando" (solo `aria-label`/`sr-only`) |

## Eventos de bitácora

Ninguno nuevo.

## Desviaciones de 018/019/020 (requieren aprobación explícita de Javier)

| ID | Regla afectada | Qué propone 021 | Alternativa conservadora si no se aprueba |
| --- | --- | --- | --- |
| **DV-1** | 018 FR-004 ("flat surfaces"), AC-07 (Card y Table con `box-shadow: none` y borde de 1 px; solo Dialog y DropdownMenu con sombra) y la regla `large-shadow`/FR-014 | Escala de elevación de 3 niveles con sombras neutras (FR-002/003): Card/Table nivel 1, menús/toast/detalle nivel 2, diálogo nivel 3, **reemplazando el borde de Card/Dialog/Popover** por el anillo de 1 px dentro de la sombra. Las clases `shadow-md/lg` siguen prohibidas (se usan tokens propios). | Capas solo por fondo (FR-001) + hairline como hoy; sombra solo en menús y diálogos. |
| **DV-2** | 019 FR-008 / US3 escenario 1 ("no icon or illustration") y gates `empty-state-art`, `empty-state-prop-art` | Ícono lineal de 16 px en pastilla de 32 px en el estado vacío (FR-012), con enmienda explícita de los dos gates. | Estado vacío de 020 sin ícono. |
| **DV-3** | 018 FR-008 (`summary-card.tsx:23`: "No icon, chart or trend") | Sparkline de 7 días e insignia de tendencia en las 5 tarjetas (FR-016/017), con series derivadas de listas existentes (1 petición de 100 elementos por tarjeta en vez de `pageSize=1`). | Solo la insignia "+N esta semana" sin sparkline, o dejar las tarjetas como 020. |
| **DV-4** | 019 FR-010 (mensaje "<Entidad> creado" en una línea `role="status"` bajo el formulario) | Toast global (FR-022) reemplaza esa línea. | Mantener la línea y agregar toasts solo para aprobar/rechazar/rotar.  _Superseded by 022 (DV-4): creation forms open in a modal dialog; see specs/022-form-modals/spec.md. The text above is kept as history._ |
| **DV-5** | 019 FR-006 / US2 escenario 1 ("no large colored fill"; punto + palabra) y 018 FR-005 (ítem activo en `sidebar-accent` gris) | Insignia suave con fondo del tono (24 px de alto) conservando el punto (FR-008) y el ítem activo con tinte de marca (FR-006). | Insignias sin fondo (punto + texto) y ítem activo gris, solo con el ícono de acento. |
| **DV-6** | 020 FR-012 / 018 FR-008 (`tarjeta de Home con "Ver"`) y enlaces de Home en `text-primary` | Los enlaces de tarjetas y tareas frecuentes dejan de ser azules (FR-006). | Dejarlos azules y ampliar la lista de usos del acento. |

## Dependencias (decide Javier)

| ID | Qué | Por defecto | Si se aprueba |
| --- | --- | --- | --- |
| **DEP-1** | Librería de íconos | **Aprobada (Javier, 2026-12-15 22:08): `lucide-react` 1.72.0.** Propuesta original: ninguna: módulo propio de ≈ 20 íconos (FR-010). `lucide-react` figura en `ui.icons.json` pero **no está instalada** | Instalar `lucide-react` y reemplazar los trazados propios; pasa `check-new-deps.mjs` (30 días, licencia) y el presupuesto de tamaño. |
| **DEP-2** | Toasts | **Aprobada (Javier, 2026-12-15 22:08): `@radix-ui/react-toast` 1.3.1** (default de Haru). Propuesta original: ninguna: `ToastProvider` propio (FR-022) | `@radix-ui/react-toast` (misma familia que los otros Radix de `packages/ui`) o `sonner`. |
| **DEP-3** | Gráficos | **Ninguna**: sparkline en SVG propio (96×24, una `polyline`) | No se propone ninguna (recharts, etc.). |

## Baselines visuales que cambian

**Solo Javier aprueba baselines.** La aprobación de otro agente (incluido este revisor) no las reemplaza. Las baselines de 020 todavía están pendientes de su aprobación al escribir esta spec; recomendación: si Javier acepta 020 y 021 como un solo lanzamiento, regenerar y aprobar **una vez** al final de 021 para no aprobar dos veces las mismas pantallas.

| Archivo (`apps/web/e2e/visual/…`) | Por qué cambia | Medido 2026-12-16 (tolerancia por defecto · umbral 0) |
| --- | --- | --- |
| `shell.spec.ts-snapshots/shell-light-linux.png` | FR-001 (lienzo/sidebar/card), 002, 006, 011, 024 | pasa (0,96 %) · cambia |
| `shell.spec.ts-snapshots/shell-dark-linux.png` | ídem en oscuro | pasa (0,94 %) · cambia |
| `shell.spec.ts-snapshots/home-dashboard-light-linux.png` | FR-016/017/018 (sparkline, insignias, avatares, tiempos relativos) | falla (1,56 %) · cambia |
| `home-card.spec.ts-snapshots/home-card-linux.png` | FR-016 | pasa (0 %) · idéntica |
| `patterns.spec.ts-snapshots/table-light-linux.png` | FR-003 (sombra, encabezado), 006, 008, 014 | pasa (0,70 %) · cambia |
| `patterns.spec.ts-snapshots/approvals-master-detail-dark-linux.png` | FR-002/003 (panel nivel 2), 006 (fila seleccionada) | falla (3,38 %) · cambia |
| `patterns.spec.ts-snapshots/create-section-light-linux.png` | FR-003 (sin borde, sombra), 022 | falla (2,06 %) · cambia  _Superseded by 022 (D-1): creation forms open in a modal dialog; see specs/022-form-modals/spec.md. The text above is kept as history._ |
| `layout.spec.ts-snapshots/mcp-tools-empty-light-linux.png` | FR-001 (lienzo), FR-011 (pastilla del PageHeader), FR-012 (pastilla del estado vacío); 021, enmienda: baseline agregada por 020 | falla (2,56 %) · cambia |
| `layout.spec.ts-snapshots/activity-mobile-dark-linux.png` | FR-001, FR-008 (insignias suaves), FR-014/015 (avatares), FR-018 (fecha relativa); 021, enmienda: baseline agregada por 020 | falla (1,83 %) · cambia |
| `layout.spec.ts-snapshots/login-light-linux.png` | FR-001 (lienzo), FR-003 (card con sombra); 021, enmienda: baseline agregada por 020 | pasa (0,36 %) · cambia |

(021, enmienda) El árbol tiene **10** baselines (020 agregó tres). Medición del 2026-12-16 (UTC-3) en `c2b8bdc`, tras las correcciones de la revisión, sin regenerar nada: con la tolerancia por defecto (umbral por píxel 0,2 y `maxDiffPixelRatio` 0,01) **fallan 5 de las 10**; las otras cinco pasan solo porque su cambio queda bajo el 1 % de los píxeles. Con umbral 0 **cambian 9 de las 10**; `home-card` es la única idéntica (su recorte no incluye nada que la 021 cambie). Ninguna se regenera sin la aprobación de Javier con sus propias palabras. (021, enmienda) **Aprobación:** el 2026-12-16 a las 15:42 (UTC-3) Javier respondió "Sí, regenera esas 9 y las 3 nuevas"; se regeneraron solo esas 9 existentes (todas menos `home-card`) y las 3 nuevas. `home-card`, `playwright.visual.config.ts` y los umbrales quedan sin cambios.

Baselines **nuevas** (opt-in en `fidelity-map.json`), **aprobadas por Javier el 2026-12-15 22:08: "Sí, súmalas"**: `toast-light` (toast visible), `empty-state-light` (solo si DV-2), `activity-avatars-dark` (Auditoría con avatares y insignias suaves).

## Fuera de alcance

- Cualquier cambio de API o contratos: historial real de estados, comparaciones contra la semana anterior, métricas agregadas (`/stats`), nombres/correos de usuarios para avatares y actor, imágenes de perfil o logo de cliente.
- Librería de gráficos, gráficos de barras/torta, páginas de métricas, centro de notificaciones, paleta de comandos, atajos de teclado.
- Ilustraciones, íconos coloridos, fotos, logotipo de marca, favicon, animaciones de página o de ruta, esqueletos con efecto shimmer, gradientes de cualquier tipo.
- Colapso del sidebar, cambio de ancho (240 px), cambio de altura de fila (40 px), densidad compacta.
- Rediseño de contenidos de formularios, copy fuera de los textos listados, tema "sistema" distinto de claro/oscuro.
- Cambios de paleta fuera de superficies, acento y semánticos; no se toca el matiz de `--primary` (272).

## Criterios de éxito *(obligatorio)*

- **SC-001**: tres tonos de superficie distinguibles en las 8 vistas (diferencia de luminosidad lienzo→card ≥ 0.035 en claro y ≥ 0.05 en oscuro).
- **SC-002**: 0 usos del acento fuera de los 4 lugares permitidos (gate `accent-scope`).
- **SC-003**: 100 % de ítems del sidebar y PageHeader con ícono de 16 px.
- **SC-004**: 0 textos "Cargando…" visibles; 100 % de mutaciones de crear/aprobar/rechazar/rotar con toast.
- **SC-005**: todos los pares de contraste de FR-009 pasan en claro y oscuro; axe en 9 pantallas × 2 temas × 2 anchos sin violaciones.
- **SC-006**: Javier aprueba las baselines regeneradas y las nuevas como "panel de administración sobrio y profesional, con más vida".

## Riesgos

- **R-1**: la tinta de marca y los avatares comparten matiz 272; si se ve demasiado "azul", el barrido AC-05 lo detecta. Mitigación: avatares en pastel (croma 0.05) y sin estado; si molesta, sacar 272 de la paleta de avatares (cambia solo un token).
- **R-2**: sombras en oscuro casi no se ven; el anillo de 1 px translúcido hace el trabajo de separación y debe revisarse en la baseline oscura.
- **R-3**: 5 peticiones de 100 elementos en Home aumentan carga; mitigación: `staleTime` 30 s, una sola petición por tarjeta, y degradar a solo número si Javier no aprueba DV-3.
- **R-4**: la serie "nuevos por día" puede confundirse con el estado actual; la insignia usa "nuevas/esta semana" y no "pendientes".
- **R-5**: tiempos relativos en Auditoría pueden chocar con la costumbre de auditar por fecha exacta; mitigación: fecha completa en `title` y absoluta pasadas 24 h (D-3).
- **R-6**: orden de integración: 021 usa componentes de 020; si 020 cambia de firma, 021 se ajusta. No implementar 021 antes de integrar 020.
- **R-7**: el recorte de gamut: los tonos `soft`/`ink` se redujeron de croma hasta quedar dentro de sRGB; los valores de la tabla ya están dentro de gamut (no dependen del mapeo del navegador).

## Supuestos

- 018, 019 y 020 integradas; el tema claro/oscuro sigue guardado en la cookie `agentlab_ui`.
- La zona horaria de presentación es `America/Santiago`.
- Los mockups usan datos de ejemplo (3 clientes, 6 herramientas, 8 eventos) y no representan datos reales.

## Decisiones pendientes del owner

| ID | Pregunta | Default conservador usado aquí | ¿Bloquea? |
| --- | --- | --- | --- |
| D-1 | ¿Aprueba DV-1 a DV-6? | **Resuelta: aprobadas DV-1 a DV-6 (Javier, 2026-12-15 22:08)** | Resuelta |
| D-2 | DEP-1/DEP-2: ¿librería de íconos o de toasts? | **Resuelta: "Sí, lucide-react y una librería de toasts" (Javier, 2026-12-15 22:08)** | Resuelta |
| D-3 | Auditoría: ¿tiempos relativos o siempre fecha absoluta? | Relativo < 24 h, absoluto después, `title` completo | No |
| D-4 | ¿Los enlaces de texto en prosa siguen en color de marca? | Sí (excepción de FR-006) | No |
| D-5 | Aprobación de baselines regeneradas y nuevas (una sola vez al cierre de 020+021) | Aprobada por Javier el 2026-12-16 15:42 (UTC-3): "Sí, regenera esas 9 y las 3 nuevas" (9 existentes que cambiaron y las 3 nuevas; home-card y los umbrales sin cambios) | Sí, antes del merge |
