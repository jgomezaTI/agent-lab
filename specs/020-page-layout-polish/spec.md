# Especificación de funcionalidad: Pulido de layout y UI de todas las vistas

**Feature Branch**: `020-page-layout-polish`
**Created**: 2026-12-14
**Status**: Spec del Revisor Front **aprobada por Javier el 2026-12-14 16:18 (UTC-3)**, con las decisiones de la sección "Decisiones de Javier". Implementada en la rama; las **9 baselines que cambiaron (6 regeneradas + 3 nuevas) aprobadas por Javier el 2026-12-15 21:47 (UTC-3)**: "Sí, el plan es cerrar la 020. Apruebo las 9 capturas de referencia y que, después de la revisión, la mergee a master y pushee master y testing." `home-card` quedó idéntica y sigue aprobada. Revisión del Revisor Front (2026-12-15): aprobada con condiciones; B1–B5 corregidos (sección "Correcciones de la revisión"), con `activity-mobile-dark` y `create-section-light` regeneradas y **aprobadas por Javier el 2026-12-16 12:01 (UTC-3)**: "dale la apruebo, mergea nomas y pasaas a la 021" El merge a master quedó autorizado. Reemplaza entero el borrador del WIP `237a8bd`.
**Stack**: `nestjs-react` (solo web: `apps/web` + `packages/ui`; sin cambios de API, contratos, base de datos, rutas ni permisos)
**Depends On**: `018-linear-style-design-tokens-and-shell` (tokens, shell, `PageLayout`, `PageHeader`, primitivas), `019-linear-style-page-patterns` (DataTable, FilterBar, Pager, EmptyState, CreateSection, MasterDetail)
**Input**: Queja de Javier (2026-12-14 15:40): la distribución de las vistas "se ve bastante mal... no se ve profesional". En Herramientas MCP las etiquetas Cliente, Estado y Contrato MAS van en línea a la izquierda de cada select, desalineadas y casi pegadas al select siguiente; el estado vacío es una caja punteada con una línea suelta. Base: auditoría de `master` `0c45dfe` (`audit.md`, 34 hallazgos: 5 M, 16 B, 13 N) con la pauta Refactoring UI, Nielsen y WCAG 2.2 AA.

> **Sobre el WIP `237a8bd`**: se usó como referencia. Esta spec adopta su idea de `PageSection`/`PageNote` y de la etiqueta arriba del control. El ancho máximo es 1280 px (no 1440). El ícono SVG del estado vacío del WIP **sí** se adopta, por decisión de Javier (ver "Decisiones de Javier"): reemplaza la regla de 019 FR-008 y obliga a ajustar el gate `empty-state-art`.

## Contrato de arquitectura y modularidad

- **Sin cambios de backend.** `apps/api`, `packages/contracts`, Prisma, OpenAPI, CASL, `routeTree.gen.ts` y las URLs quedan idénticos byte a byte. Sin dependencias nuevas.
- **Primero los componentes compartidos**, para que todas las vistas hereden; las vistas solo reemplazan su marcado local por estos componentes:
  1. Capa base de color de borde en `apps/web/src/index.css` y `border-border` explícito en `Card`, `Badge` y `Table` de `packages/ui`.
  2. `PageLayout` y `PageHeader` (`apps/web/src/shared/components/`), con medianiles y ritmo vertical fijos.
  3. `PageSection` y `PageNote` (nuevos, `shared/components/page-section.tsx`).
  4. `FilterBar` (extendido: búsqueda opcional, conteo, sin "Todos" en colas).
  5. `EmptyState` (rediseñado, con un ícono SVG propio, sutil y `aria-hidden`).
  6. `Table`/`DataTable` (densidad de 019 corregida y estrategia móvil) y `Pager` (oculto con total 0).
- Escala de espaciado permitida en el layout: **4, 8, 12, 16, 24, 32, 48 px** (`1, 2, 3, 4, 6, 8, 12` de Tailwind). El gate de diseño agrega una regla que rechaza `gap-5`, `gap-7`, `p-5`, `p-7`, `gap-0.5`… y valores arbitrarios `gap-[…]`/`p-[…]` en `shared/components`, `shell` y `features/*/components` (excepto alturas de control y anchos de layout listados en esta spec).
- Escala tipográfica permitida (018 FR-003): 12, 13, 14, 16, 24 px. Nada de `text-lg`, `text-xl` ni `text-[28px]` en `apps/web/src`.
- Nada de `eslint-disable`, `@ts-ignore`, `.skip` ni `.only`. Nada de gradientes, glassmorphism, glows ni emojis. Inter. Filas de 40 px. Sidebar de 240 px. Breadcrumbs + PageHeader. Detalle maestro de 480 px desde 1280 px.

## Escenarios de usuario y pruebas *(obligatorio)*

### Historia 1 - Cada vista con la misma estructura y aire (Prioridad: P1)

Como administrador, quiero que todas las vistas tengan el mismo encabezado, márgenes y separación entre secciones, para que el panel se sienta un solo producto profesional.

**Por qué esta prioridad**: es la causa principal de "no se ve profesional" (hallazgos T6, T7, T8, T10).

**Prueba independiente**: con la API mockeada, en las 8 rutas a 1440 px: el `main` tiene medianil de 32 px, el header queda a 24 px del cuerpo, las secciones a 32 px entre sí y el título de cada sección a 12 px de su contenido.

**Escenarios de aceptación**:

1. **Given** cualquier ruta autenticada a ≥ 768 px, **When** carga, **Then** `main` mide como máximo 1280 px de ancho, con 32 px de padding horizontal y 32 px vertical, y el PageHeader es su primer hijo.
2. **Given** una vista con varias secciones (Clientes, Herramientas MCP, Integraciones), **When** carga, **Then** cada sección es un `PageSection` con h2 de 16 px, a 32 px de la anterior.
3. **Given** un texto de contexto (Bóveda, Integraciones, Fábrica, Aprobaciones, servidores de conocimiento), **When** carga, **Then** es un `PageNote` en `muted-foreground` con ancho máximo de 65 caracteres.

---

### Historia 2 - Filtros que se leen de un vistazo (Prioridad: P1)

Como administrador, quiero ver cada filtro con su etiqueta encima del control y separado del filtro vecino, para saber qué estoy filtrando sin adivinar.

**Prueba independiente**: en Herramientas MCP a 1440 px: las etiquetas Cliente, Estado y Contrato MAS están arriba de su select a 4 px; cada campo mide 224 px; entre campos hay 16 px; los tres selects comparten el mismo borde superior e inferior.

**Escenarios de aceptación**:

1. **Given** una lista con filtros (Herramientas MCP, Auditoría, Fábrica, Aprobaciones, Bóveda, Clientes), **When** carga, **Then** se usa el `FilterBar` compartido y ninguna vista arma su barra con `Label` y `NativeSelect` hermanos.
2. **Given** un filtro activo, **When** se renderiza, **Then** aparece "Limpiar filtros" en el mismo eje inferior que los controles.
3. **Given** 375 px, **When** carga, **Then** cada campo ocupa el ancho completo, uno debajo del otro, con 12 px entre campos.

---

### Historia 3 - Estados vacíos diseñados (Prioridad: P1)

Como administrador, quiero que una lista vacía me diga claramente qué pasa y qué puedo hacer, con una presentación sobria y terminada, no una caja punteada.

**Prueba independiente**: en Herramientas MCP sin herramientas: aparece un bloque sin borde, con fondo `muted/50`, centrado, con un ícono SVG sutil `aria-hidden`, título, una frase y (con permiso) un botón; sin `img`; no aparece "Mostrando 0-0 de 0".

**Escenarios de aceptación**:

1. **Given** una lista vacía y el permiso de creación, **When** carga, **Then** se ve título + descripción + botón primario que abre la misma sección de creación que la acción del header (019 FR-008).
2. **Given** una lista vacía por filtros, **When** carga, **Then** el título es "No hay resultados con estos filtros", la descripción sugiere cambiar los filtros y la acción es "Limpiar filtros" (`outline`).
3. **Given** una tabla vacía (Repositorios, Conexiones Jira, Reglas, Entregas), **When** carga, **Then** no se renderiza el encabezado de la tabla, solo el `EmptyState`.

---

### Historia 4 - Tablas legibles en escritorio y en el teléfono (Prioridad: P1)

Como administrador, quiero tablas con filas de 40 px, buen padding y que en el teléfono se desplacen horizontalmente en vez de romperse.

**Prueba independiente**: en Auditoría a 375 px: las filas miden 40 px, la tabla se desplaza dentro de una región con nombre y la página no tiene scroll horizontal.

**Escenarios de aceptación**:

1. **Given** cualquier `DataTable` con datos, **When** se miden estilos, **Then** filas de 40 px, encabezado de 36 px y 16 px de padding horizontal (019 FR-001, AC-01).
2. **Given** 375 px, **When** carga Auditoría, **Then** ninguna celda se parte en varias líneas, las columnas secundarias se ocultan y la región de scroll es enfocable con teclado.

---

### Historia 5 - Superficies sobrias en claro y oscuro (Prioridad: P1)

Como administrador, quiero que bordes, tarjetas y badges usen el gris hairline del tema, para que el panel no se vea como una grilla negra (claro) o blanca (oscuro).

**Prueba independiente**: en Herramientas MCP e Integraciones, en ambos temas: el `border-color` computado de Card, Badge y `tr` es igual a `--border`.

**Escenarios de aceptación**:

1. **Given** cualquier elemento con borde, **When** se mide, **Then** su color es `var(--border)` salvo controles (`--input`) y estados (`--ring`, `--danger`).

---

### Historia 6 - Shell, Inicio y login con el mismo cuidado (Prioridad: P2)

Como administrador, quiero que la barra móvil, el pie del sidebar, el Inicio y el login sigan la misma jerarquía.

**Prueba independiente**: a 375 px la marca de la barra móvil está alineada a 16 px con el contenido; en el login cada etiqueta está a 4 px de su input y a 16 px del campo anterior.

**Escenarios de aceptación**:

1. **Given** 375 px, **When** carga cualquier ruta, **Then** la barra superior mide 56 px y la marca empieza a 16 px del borde.
2. **Given** el login, **When** carga, **Then** la marca está fuera de la tarjeta, el h1 dice "Ingresar" y los errores van en `danger` 13 px bajo su campo.

### Casos borde

- Un filtro con opciones muy largas (Tipo de evento): el select mide 224 px y el texto se corta con elipsis nativa; nunca crece la fila.
- Una cola sin "Todos" (Aprobaciones): `hasAll={false}`; ese campo nunca cuenta como filtro activo.
- Una lista dentro de otra superficie (servidores de conocimiento): `EmptyState` con `surface="plain"` (sin fondo) para no hacer caja dentro de caja.
- Texto muy largo en celdas (URL de repositorio, ruta de archivo): `max-w-[320px] truncate` + `title` con el valor completo.
- Pantallas ≥ 1600 px: el contenido queda centrado a 1280 px; el sidebar sigue pegado a la izquierda.
- 403 en una sección anidada: sigue la regla de 019 (solo esa sección muestra "No tienes acceso a esta sección").

## Requisitos *(obligatorio)*

### Requisitos funcionales

- **FR-001 (bordes)**: `apps/web/src/index.css` MUST declarar en `@layer base` `*, ::after, ::before, ::backdrop, ::file-selector-button { border-color: var(--color-border); }`. `Card` (`packages/ui/src/components/card.tsx:12`) usa `border border-border`; `Badge` base usa `border border-border` y la variante `outline` no cambia el color del borde; `TableRow` usa `border-b border-border` y `TableHeader` `[&_tr]:border-b [&_tr]:border-border`.
- **FR-002 (PageLayout)**: `PageLayout` MUST renderizar exactamente:
  ```tsx
  <main id="main-content" tabIndex={-1} className="mx-auto flex w-full max-w-[1280px] flex-col gap-6 px-4 py-6 outline-none md:px-8 md:py-8">
    <PageHeader {...header} />
    <div className="flex flex-col gap-8">{children}</div>
  </main>
  ```
  Medidas: medianil 16 px (< 768) / 32 px (≥ 768); padding vertical 24 / 32 px; header→cuerpo 24 px; entre bloques del cuerpo 32 px; ancho máximo 1280 px centrado.
- **FR-003 (PageHeader)**: estructura fija:
  ```tsx
  <header className="flex flex-col gap-2">
    <Breadcrumbs …/>                                  {/* 13 px, leading-5, muted */}
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex min-w-0 flex-col gap-1">
        <h1 className="text-2xl font-semibold leading-8">{title}</h1>
        <p className="max-w-[65ch] text-sm leading-5 text-muted-foreground">{description}</p>
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  </header>
  ```
  Breadcrumb→título 8 px; título→descripción 4 px; acciones alineadas al borde superior del h1 en ≥ 640 px y debajo de la descripción a 16 px en < 640 px; botones de acción 36 px (`h-9`); como máximo una primaria (018 FR-006).
- **FR-004 (PageSection y PageNote)**: nuevo `shared/components/page-section.tsx`:
  - `PageSection({ title?, level = 2, actions?, children })` → `<section aria-labelledby className="flex flex-col gap-3">`; fila de título `flex min-h-9 flex-wrap items-center justify-between gap-x-4 gap-y-2`; h2 `text-base font-semibold leading-6`, h3 `text-sm font-semibold leading-5`; acciones de sección `variant="outline"` `h-9`.
  - `PageNote({ children })` → `<p className="max-w-[65ch] text-sm leading-5 text-muted-foreground">`; solo como primer hijo del cuerpo o primer hijo de una sección.
  - Ninguna vista usa `text-lg` en títulos ni `<p>` sueltos de contexto en color de cuerpo.
- **FR-005 (FilterBar)**: todas las listas con filtros MUST usar `FilterBar`; se eliminan `ToolFilterBar` (`tool-filters.tsx:25-57`, se conservan `complianceOf`/`lifecycleOf`), `ActivityFilterBar` (`activity-filters.tsx:10-36`) y `StatusFilter` (`proposal-list.tsx:65-80`) como marcado propio; pasan a construir `fields`. Estructura:
  ```tsx
  <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between sm:gap-4">
    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:gap-4">
      {search && <Field className="sm:w-64" …/>}
      {fields.map(f => (
        <div className="flex w-full flex-col gap-1 sm:w-56">
          <Label className="text-[13px] font-medium leading-4 text-muted-foreground" htmlFor>{f.label}</Label>
          <NativeSelect className="h-9 w-full" …/>
        </div>
      ))}
      {isActive && <Button variant="ghost" className="h-9 self-start sm:self-end">Limpiar filtros</Button>}
    </div>
    {count && <div className="text-[13px] leading-5 text-muted-foreground sm:pb-2">{count}</div>}
  </div>
  ```
  Medidas: etiqueta **arriba** del control a 4 px; control 36 px de alto; campo 224 px (búsqueda 256 px) en ≥ 640 px, ancho completo en < 640 px; 16 px entre campos en horizontal, 12 px en vertical; la etiqueta no lleva `:` ni va en línea; el placeholder nunca reemplaza la etiqueta. Prop `hasAll?: boolean` (por defecto `true`) para colas sin "Todos". FilterBar→tabla 16 px (el FilterBar y la tabla van dentro del mismo `PageSection` o en un contenedor `flex flex-col gap-4`).
- **FR-006 (EmptyState, con ícono sutil)**: API `EmptyState({ title, description, action?, surface = "muted" | "plain" })`. Estructura exacta: *(Superseded by 021 (DV-2): the literal 20 px svg becomes an `<Icon>` in a 32 px `shadow-card` pill.)*
  ```tsx
  <div className={surface === "muted" ? "flex flex-col items-center gap-4 rounded-lg bg-muted/50 px-6 py-12 text-center" : "flex flex-col items-center gap-4 px-6 py-8 text-center"}>
    <svg aria-hidden="true" focusable="false" viewBox="0 0 20 20" width="20" height="20" className="text-muted-foreground" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">…</svg>
    <div className="flex max-w-[52ch] flex-col gap-1">
      <p className="text-sm font-semibold leading-5 text-foreground">{title}</p>
      <p className="text-sm leading-5 text-muted-foreground">{description}</p>
    </div>
    {action}  {/* Button h-9: default (crear) u outline (Limpiar filtros) */}
  </div>
  ```
  Sin borde (ni punteado ni sólido). **Decisión de Javier (D-4):** lleva un único ícono SVG propio de 20 px, trazo 1.5, `text-muted-foreground`, `aria-hidden`, sin tile de color; nunca `img`, emoji ni ilustración. Esto reemplaza la regla de 019 FR-008 ("no icon or illustration"); el gate `empty-state-art` se divide: `list-state` y `problem-message` siguen sin `svg`/`img`, y `empty-state.tsx` admite solo un `svg` con `aria-hidden="true"` en una línea y ningún `img` (reglas `empty-state-image` y `empty-state-svg-visible`). Altura mínima resultante ≈ 144 px sin acción y ≈ 196 px con acción. Título y descripción nuevos por lista (ver "Textos").
- **FR-007 (Tabla, densidad 019)**: `TableHead` `h-9 px-4 text-[13px] font-medium text-muted-foreground`; `TableCell` `h-10 px-4 py-0 align-middle`; filas de cuerpo 40 px y encabezado 36 px **medidos** (hoy 40/40 con 8 px de padding). Sin fondo en el encabezado; separador hairline `border-border`; hover `bg-accent`.
- **FR-008 (Tabla en pantallas angostas)**: `DataTable` MUST envolver la tabla en `<div role="region" aria-label={caption} tabIndex={0} className="overflow-x-auto">`, con la tabla en `min-w-[720px]` y celdas `whitespace-nowrap`; texto largo `max-w-[320px] truncate` + `title`. Cada columna acepta `priority?: "primary" | "secondary"`; las `secondary` llevan `hidden md:table-cell`. Auditoría marca como `secondary` "Actor" e "ID de correlación"; el ID se muestra `font-mono text-[13px]` truncado a 12 caracteres con `title`.
- **FR-009 (Tabla vacía)**: cuando `items.length === 0` las vistas MUST renderizar `EmptyState` en lugar de `DataTable` (Repositorios `clients-page.tsx:115-116`; Conexiones, Reglas y Entregas `integration-tables.tsx:97,118,140`).
- **FR-010 (Pager)**: `Pager` MUST no renderizar nada cuando `total === 0` (desviación DV-2). Con datos: tabla→paginador 12 px, botones `size="sm"` (32 px).
- **FR-011 (Shell)**: `Brand` acepta `className`; en `MobileNav` el header es `flex h-14 items-center justify-between border-b border-border bg-sidebar px-4` y la marca va sin padding (alineada a 16 px con el contenido); botón "Menú" `size="sm"`. Sidebar: nav `gap-4` entre grupos sin `pt-3`; título de grupo `flex h-6 items-center px-3 text-xs font-medium text-muted-foreground` a 4 px de sus ítems; enlaces se mantienen en 36 px (018). "Salir" `variant="ghost" size="sm" className="justify-start"`. El sidebar mantiene `sticky top-0 h-screen w-[240px]` y `border-r border-border` (ahora hairline gracias a FR-001).
- **FR-012 (Inicio)**: tarjetas de resumen como enlace completo (`<Link className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4 transition-colors hover:bg-accent">`), número `text-2xl leading-8 font-semibold tabular-nums` (24 px), sin "Ver" visible (nombre accesible = etiqueta + número); grilla `grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-5`; hint `hidden sm:block`. Actividad reciente: filas `min-h-10 items-center`. Tareas frecuentes: `text-foreground hover:bg-accent` (primario solo en foco/hover). Superficies de Inicio a 16 px de separación (`gap-4`) entre tarjetas y 24 px entre la fila de tarjetas y la de paneles. *(Superseded by 021 (DV-1, DV-3, DV-6): cards use `shadow-card` without border, add sparkline and trend badge; links stay neutral.)*
- **FR-013 (Clientes)**: la lista de clientes MUST ser un `DataTable` (Nombre; Identificador `font-mono text-[13px]`; Productos = conteo) con el buscador como `FilterBar` `search`; "Nuevo producto" se mueve a las acciones por fila del cliente (`RowActions`). Repositorios en su propio `PageSection` con "Nuevo repositorio" como acción de sección.
- **FR-014 (Herramientas MCP)**: `ToolFilterBar` → `FilterBar` (FR-005); lista con `EmptyState` (FR-006). Servidores de conocimiento: `PageSection` h2 "Servidores MCP de conocimiento" **sin Card**; las dos insignias pasan a una línea `text-[13px] text-muted-foreground` separada por "·"; la descripción es `PageNote`; "Registrar servidor de conocimiento" pasa de las acciones del header a las acciones de esa sección (`outline`).
- **FR-015 (Fábrica MCP y Aprobaciones)**: `StatusFilter` → `FilterBar` (Aprobaciones con `hasAll={false}`); h2 "Propuestas" `sr-only`; el texto `factory.branchPolicy` sale del cuerpo (D-3). MasterDetail sin cambios (480 px desde 1280 px, 019 FR-012).
- **FR-016 (Integraciones)**: secciones hermanas `PageSection` h2: "Almacén de secretos", "Conexiones Jira", "Reglas de enrutamiento", "Historial de entregas". El almacén es un `dl` `grid max-w-[640px] grid-cols-[160px_1fr] gap-x-4 gap-y-2` (`dt` 13 px muted) con estado en `StatusBadge`, sin Card ni Badge outline. La guía de Jira (`integrations-page.tsx:109-121`) pasa a `<details className="rounded-lg bg-muted/50 px-4 py-3">` con `<summary>` "Cómo responde AgentLab a Jira" (36 px de alto, cerrado por defecto). `integrations.intro` es `PageNote`.
- **FR-017 (Bóveda)**: `vault.writeOnly` es `PageNote`; CTA del vacío `h-9`.
- **FR-018 (Auditoría)**: `ActivityFilterBar` → `FilterBar`; exportaciones en un solo botón "Exportar" (`outline`) que abre el `DropdownMenu` existente con "CSV" y "JSONL" (mismos `href`, mismo `Can`).
- **FR-019 (Login)**: marca fuera de la tarjeta (`mb-6 text-center text-base font-semibold`); tarjeta `w-full max-w-100 rounded-lg border border-border bg-card p-6` con h1 "Ingresar" `text-base font-semibold leading-6` a 16 px del formulario; campos `flex flex-col gap-1`, entre campos `gap-4`, botón `h-9 w-full` a 24 px del último campo; errores `text-[13px] text-danger` enlazados con `aria-describedby` e `aria-invalid`.
- **FR-020 (Escala fija)**: el gate de diseño (`scripts/check-design-policy.mjs`) agrega la regla `layout-scale` (espaciados fuera de 4/8/12/16/24/32/48 y tamaños de texto fuera de 12/13/14/16/24 en `apps/web/src`), con fixtures `ok`/`bad` y `--self-test`.
- **FR-021 (Accesibilidad)**: axe sin violaciones en las 8 rutas + login, ambos temas, 1440 y 375; foco visible en todo control; objetivos ≥ 24 px; el orden del DOM sigue el orden visual (FilterBar antes de la tabla, conteo después de los filtros).
- **FR-022 (Trazabilidad)**: los tests citan `020 AC-NN`; se agrega `node scripts/check-spec-traceability.mjs --spec specs/020-page-layout-polish` a `verify` (ya está en `package.json` de master).

### Entidades clave

- **PageSectionProps**: `{ title?, level?: 2 | 3, actions?, children }`.
- **EmptyStateProps**: `{ title, description, action?, surface?: "muted" | "plain" }` (rompe la firma `{ message, action }` de 019; todos los llamados se actualizan).
- **FilterField**: `{ id, label, value, options, hasAll? }`; **FilterSearch**: `{ label, value, onChange }`.
- **DataColumn**: columna de TanStack + `meta.priority?: "primary" | "secondary"`.

## Tabla de medidas (referencia única para implementación y tests)

| Elemento | Medida | Clases |
| --- | --- | --- |
| Medianil de `main` | 16 px (< 768) / 32 px (≥ 768) | `px-4 md:px-8` |
| Padding vertical de `main` | 24 / 32 px | `py-6 md:py-8` |
| Ancho máximo de contenido | 1280 px centrado | `mx-auto max-w-[1280px]` |
| Header → cuerpo | 24 px | `gap-6` |
| Entre secciones | 32 px | `gap-8` |
| Título de sección → contenido | 12 px | `gap-3` |
| FilterBar → tabla | 16 px | `gap-4` |
| Tabla → paginador | 12 px | `gap-3` |
| Etiqueta de filtro → control | 4 px | `gap-1` |
| Entre campos de filtro | 16 px (horiz.) / 12 px (vert.) | `sm:gap-4` / `gap-3` |
| Ancho de campo de filtro | 224 px (búsqueda 256 px) | `sm:w-56` / `sm:w-64` |
| Inputs, selects, botones | 36 px | `h-9` |
| Botones de paginador / Menú móvil | 32 px | `size="sm"` |
| Filas de tabla / encabezado | 40 / 36 px | `h-10` / `h-9` |
| Padding horizontal de celda | 16 px | `px-4` |
| EmptyState | `py-12 px-6`, gap 16, texto ≤ 52ch | ver FR-006 |
| Texto de lectura | ≤ 65 caracteres | `max-w-[65ch]` |
| Formularios y datos clave-valor | ≤ 640 px | `max-w-[640px]` |
| Barra móvil | 56 px | `h-14` |
| Detalle maestro | 480 px desde 1280 px | sin cambios (019) |

## Matriz por vista

| Vista | Cambios | Hallazgos que cierra |
| --- | --- | --- |
| Shell | FR-001, FR-011 | T1, S1-S4 |
| Inicio | FR-002, FR-003, FR-012 | H1-H3, T7 |
| Clientes y Repositorios | FR-004, FR-005 (search), FR-009, FR-013 | C1-C3, T7, T8 |
| Herramientas MCP | FR-005, FR-006, FR-014 | T2, T3, MT1, MT2, T9 |
| Fábrica MCP | FR-005, FR-006, FR-015 | T2, F1, F2 |
| Aprobaciones y PR | FR-005 (`hasAll={false}`), FR-006, FR-015 | T2, F1, F2 |
| Integraciones | FR-004, FR-009, FR-016 | I1, I2, C2, T6 |
| Bóveda | FR-004, FR-006, FR-017 | V1, V2, T6 |
| Auditoría | FR-005, FR-008, FR-018 | T2, T4, A1, A2 |
| Login | FR-019 | L1-L3 |

## Criterios de aceptación

- **AC-01**: Given Card, Badge (todas las variantes) y `tr` de DataTable en claro y oscuro, when se lee `getComputedStyle(el).borderColor`, then es igual al valor resuelto de `--border`; ningún elemento fuera de controles (`--input`), foco (`--ring`) o error (`--danger`) tiene otro color de borde.
- **AC-02**: Given las 8 rutas a 1440 px, when se miden, then `main` tiene `padding-left/right = 32px`, `padding-top = 32px`, ancho ≤ 1280 px, y la distancia entre el borde inferior del `header` y el primer bloque del cuerpo es 24 px ± 1; a 375 px el padding horizontal es 16 px y no hay scroll horizontal de página (`scrollWidth === 375`).
- **AC-03**: Given el PageHeader, when se mide, then breadcrumb→h1 = 8 px, h1 = 24/32 px, h1→descripción = 4 px, descripción ≤ 65ch, y los botones de acción miden 36 px y su borde superior coincide con el del h1 (± 2 px) a ≥ 640 px.
- **AC-04**: Given Clientes, Herramientas MCP e Integraciones, when se miden, then entre secciones hay 32 px ± 1, título de sección→contenido 12 px ± 1, los h2 de sección miden 16 px con `font-weight: 600`, y no existe `text-lg`, `text-xl` ni `text-[28px]` en `apps/web/src` (gate `layout-scale`).
- **AC-05**: Given Herramientas MCP, Auditoría, Fábrica, Aprobaciones, Bóveda y Clientes a 1440 px, when se miden los filtros, then cada etiqueta está **encima** de su control (`label.bottom + 4 = select.top`, ± 1), todos los controles miden 36 px de alto y 224 px de ancho (búsqueda 256), la distancia horizontal entre campos es 16 px, los controles de una fila comparten `top` y `bottom`, y el código de esas vistas no contiene `<Label` hermano de `<NativeSelect` fuera de `FilterBar`.
- **AC-06**: Given los mismos filtros a 375 px, when se miden, then cada campo ocupa el ancho del contenedor y la distancia vertical entre campos es 12 px; "Limpiar filtros" solo existe con un filtro activo y en Aprobaciones el estado nunca lo activa.
- **AC-07**: Given cada lista vacía de la matriz (con y sin permiso de creación) y vacía por filtros, when carga, then el `EmptyState` no tiene borde (`border-style: none`), tiene fondo `muted/50` (o ninguno con `surface="plain"`), padding vertical de 48 px (32 px en `plain`), título en 14 px semibold, descripción en 14 px `muted-foreground` de ≤ 52ch, un botón de 36 px solo con permiso (o "Limpiar filtros" en el caso filtrado), contiene exactamente un `svg` de 20 px con `aria-hidden="true"` y ningún `img` ni emoji, y no se renderiza el Pager.
- **AC-08**: Given Repositorios, Conexiones Jira, Reglas y Entregas vacías, when carga, then no hay `table` en el DOM de esa sección y sí un `EmptyState`.
- **AC-09**: Given cualquier DataTable con datos en ambos temas, when se miden estilos, then filas de cuerpo 40 px, fila de encabezado 36 px, `padding-left` de `td` y `th` = 16 px, encabezado 13 px `muted-foreground`.
- **AC-10**: Given Auditoría a 375 px con 20 eventos, when carga, then cada fila mide 40 px, las columnas "Actor" e "ID de correlación" no se muestran, la tabla está dentro de un `role="region"` con nombre y `tabIndex=0`, la página no tiene scroll horizontal y el ID (a ≥ 1280 px) se muestra en monoespaciado con `title` completo.
- **AC-11**: Given la barra móvil a 375 px, when se mide, then mide 56 px y la marca empieza en x = 16 px (igual que el h1); el botón "Menú" mide 32 px; en el sidebar a 1440 la separación entre grupos es 16 px y "Salir" es un botón `ghost`.
- **AC-12**: Given Inicio a 1440 y 375, when carga, then cada tarjeta de resumen es un único enlace con nombre accesible (etiqueta + número), el número mide 24 px, no hay texto "Ver" visible, a 375 hay 2 columnas, y las filas de "Actividad reciente" miden ≥ 40 px.
- **AC-13**: Given Herramientas MCP, when carga, then "Registrar servidor de conocimiento" está en la fila de título de la sección "Servidores MCP de conocimiento", esa sección no es una `Card` (no tiene borde) y sus insignias son texto de 13 px `muted-foreground`.
- **AC-14**: Given Integraciones, when carga, then hay cuatro h2 de sección hermanos, el almacén es un `dl` de 2 columnas (160 px + resto) de ≤ 640 px, y la guía de Jira está en un `details` cerrado por defecto con `summary` de ≥ 36 px.
- **AC-15**: Given Auditoría con permiso de exportar, when se abre "Exportar", then el menú ofrece "CSV" y "JSONL" con los mismos `href` de hoy; sin permiso el botón no existe.
- **AC-16**: Given el login, when se mide, then la marca está fuera de la tarjeta, etiqueta→input = 4 px, entre campos 16 px, último campo→botón 24 px, y un error de credenciales aparece en 13 px color `danger` enlazado por `aria-describedby`.
- **AC-17**: Given las 8 rutas + login en claro y oscuro a 1440 y 375, when corre axe, then cero violaciones; un recorrido solo con teclado llega a filtros → tabla → paginador en ese orden, con foco visible.
- **AC-18**: Given el diff final contra `master`, nothing cambia bajo `apps/api`, `packages/contracts`, `prisma`, `routeTree.gen.ts` ni CASL; sin dependencias nuevas; `pnpm lint` (incluye `layout-scale` y las reglas del estado vacío ajustadas por D-4), `pnpm typecheck`, `pnpm i18n:check` y `pnpm test` pasan; las baselines de la sección "Baselines visuales" quedan regeneradas y **aprobadas por Javier**.

## Eventos de bitácora

Ninguno nuevo. Las mutaciones existentes siguen emitiendo los mismos eventos.

## Textos (es-CL)

| Contexto | Clave sugerida | Texto |
| --- | --- | --- |
| Vacío Herramientas MCP | `mcpCatalog.emptyTitle` / `mcpCatalog.empty` | "Aún no hay herramientas MCP" / "Este cliente no tiene herramientas catalogadas. Ejecuta un escaneo o genera la primera herramienta." |
| Vacío conocimiento | `knowledgeMcp.emptyTitle` / `knowledgeMcp.empty` | "Aún no hay servidores de conocimiento" / "Registra uno para que los agentes consulten manuales y PRD del cliente." |
| Vacío propuestas | `factory.emptyTitle` | "Aún no hay propuestas" (descripción existente) |
| Vacío aprobaciones | `prGovernance.emptyTitle` | "Nada por revisar" (descripción existente) |
| Vacío secretos | `vault.emptyTitle` | "Aún no hay secretos" (descripción existente) |
| Vacío auditoría | `audit.emptyTitle` | "Sin actividad registrada" (descripción existente) |
| Vacío repositorios / conexiones / reglas / entregas | `repos.emptyTitle`, `integrations.*.emptyTitle` | "Aún no hay repositorios" / "Aún no hay conexiones con Jira" / "Aún no hay reglas" / "Aún no hay entregas" |
| Vacío filtrado | `empty.filteredTitle` / `empty.filtered` | "No hay resultados con estos filtros" / "Prueba con otros filtros o límpialos para ver todo." |
| Secciones | `knowledgeMcp.sectionTitle`, `integrations.vault.sectionTitle`, `integrations.jira.guideSummary` | "Servidores MCP de conocimiento" / "Almacén de secretos" / "Cómo responde AgentLab a Jira" |
| Exportar | `audit.actions.export` | "Exportar" (opciones "CSV", "JSONL") |
| Login | `auth.title` | "Ingresar" |

## Desviaciones de 018/019 (requieren aprobación explícita de Javier)

| ID | Spec y regla afectada | Qué propone 020 | Alternativa conservadora si Javier no aprueba |
| --- | --- | --- | --- |
| **DV-1** | 019 FR-008 / criterio 1 de la historia 3: el vacío es "one guiding sentence" | El vacío pasa a **título + una frase** (+ acción). Lleva un ícono SVG sutil (D-4), sin ilustración. | Solo la frase, centrada y sin borde, con el mismo contenedor de FR-006. |
| **DV-2** | 019 FR-004: "the count line stays" aunque quepa en una página | `Pager` no se renderiza con `total === 0` (el vacío ya comunica el cero); con datos se mantiene igual. | Mantener "Mostrando 0-0 de 0". |
| **DV-3** | 018 FR-007 / 019: acción del header | En Herramientas MCP la única acción ("Registrar servidor de conocimiento") baja a su sección; el header queda sin acción. | Dejarla en el header como `outline`. |
| **DV-4** | 019 FR-008 (firma `EmptyState({ message, action })`) | Firma nueva `{ title, description, action?, surface? }`. | Ninguna (consecuencia de DV-1). |
| **DV-ícono (resuelta, D-4)** | 019 FR-008 "no icon or illustration" y gate `empty-state-art` | **Aprobada por Javier:** el estado vacío lleva un ícono SVG propio, `aria-hidden`, sutil (20 px, trazo 1.5, muted, sin tile). El gate `empty-state-art` se divide como indica FR-006. | — |

## Baselines visuales que cambian

Solo **Javier** aprueba baselines; la aprobación de otro agente (incluido este revisor) no las reemplaza. Todas las de `apps/web/e2e/visual/fidelity-map.json` cambian:

| Archivo | Por qué cambia |
| --- | --- |
| `apps/web/e2e/visual/shell.spec.ts-snapshots/shell-light-linux.png` | FR-001 (bordes), FR-002 (medianil 32 px), FR-011 (sidebar, "Salir"), Bóveda con PageNote y vacío nuevo |
| `apps/web/e2e/visual/shell.spec.ts-snapshots/shell-dark-linux.png` | Igual que la anterior, en oscuro |
| `apps/web/e2e/visual/shell.spec.ts-snapshots/home-dashboard-light-linux.png` | FR-002, FR-012 (tarjetas enlace, número 24 px, sin "Ver") |
| `apps/web/e2e/visual/home-card.spec.ts-snapshots/home-card-linux.png` | FR-012 |
| `apps/web/e2e/visual/patterns.spec.ts-snapshots/table-light-linux.png` | FR-001, FR-005, FR-007 (padding 16 px, encabezado 36 px) |
| `apps/web/e2e/visual/patterns.spec.ts-snapshots/approvals-master-detail-dark-linux.png` | FR-001, FR-005 (`hasAll={false}`), FR-015 |
| `apps/web/e2e/visual/patterns.spec.ts-snapshots/create-section-light-linux.png` | FR-001, FR-002, FR-004 |

Baselines **nuevas** (aprobadas por Javier para sumarse, 2026-12-14 16:18; sus IMÁGENES aprobadas el 2026-12-15 21:47): `mcp-tools-empty-light` (filtros + vacío, la captura de la queja), `activity-mobile-dark` (375 px), `login-light`; opt-in en `fidelity-map.json`. Las del WIP (`layout.spec.ts-snapshots/clients-dark-linux.png`, `mcp-tools-empty-light-linux.png`) se descartan y se regeneran con esta spec.

## Decisiones de Javier (2026-12-14 16:18, hora de Chile)

Textuales, vía el agente principal:

- **"Apruebo la spec 020 con los 4 cambios a la 019"**: aprueba las desviaciones DV-1 a DV-4 (D-1 resuelta).
- **"Empty state con un ícono SVG sutil"**: resuelve D-4 a favor del ícono: SVG propio, `aria-hidden`, sutil. Ajusta FR-006, AC-07 y el gate, y **reemplaza la regla de 019 FR-008** ("no icon or illustration").
- **"Sí, suma las 3 capturas de referencia nuevas"**: se suman `mcp-tools-empty-light`, `activity-mobile-dark` y `login-light` a `fidelity-map.json`. Las IMÁGENES quedaban pendientes de su aprobación una vez generadas (resuelto en D-5, ver abajo).

D-2 y D-3 siguen con el default conservador de la spec (acción por fila para "Nuevo producto"; `factory.branchPolicy` reescrito como `PageNote` solo en Fábrica MCP). D-5 resuelta el 2026-12-15 21:47 (ver la sección siguiente).

## Decisión de Javier (2026-12-15 21:47, hora de Chile)

Textual, vía el agente principal:

- **"Sí, el plan es cerrar la 020. Apruebo las 9 capturas de referencia y que, después de la revisión, la mergee a master y pushee master y testing."**: aprueba las 9 baselines que cambiaron: 6 regeneradas (shell-light, shell-dark, home-dashboard-light, table-light, create-section-light, approvals-master-detail-dark) y 3 nuevas (mcp-tools-empty-light, activity-mobile-dark, login-light). `home-card` se regeneró idéntica y sigue aprobada. El merge a master y el push de master y testing quedan autorizados **después de la revisión** del Revisor Front.

## Correcciones de la revisión del Revisor Front (2026-12-15)

La revisión de `118c256` dio **APROBADO CON CONDICIONES** con 5 hallazgos medios. Se corrigen en la rama; los 11 bajos (N1–N11) quedan para después.

| Hallazgo | Corrección | Ajusta | Tests |
| --- | --- | --- | --- |
| B1 · acciones recortadas por scroll en escritorio | La columna `actions` de `DataTable` queda fija a la derecha (`sticky right-0`, `border-l`, fondo de fila); nueva prioridad `wide` (`hidden 2xl:table-cell`) para ramas y archivos escaneados de Repositorios, corpus de servidores de conocimiento y "Modo" de propuestas; URL de repositorio ≤ 240 px, ruta de herramienta ≤ 240 px; en Entregas la propuesta y la correlación van cortas (`ShortId`); "Probar escaneo estático" → "Escanear", "Sincronizar corpus" → "Sincronizar"; la celda de contrato de un servidor deja solo la insignia (los controles fallidos en su `title` y en texto para lector). A 1280 y 1440 px ninguna tabla con datos se desplaza. | FR-007, FR-008, FR-013, FR-014 | `e2e/layout-overflow.spec.ts` (AC-09), `data-table.test.tsx` (AC-09) |
| B2 · columnas clave fuera de pantalla a 375 px | La tabla solo exige 720 px desde 768 px (`md:min-w-[720px]`) y bajo 768 px las celdas usan 12 px de padding; en Auditoría la fecha va corta (`15-12 21:34`) y el tipo se trunca a 120 px con `title`; en Clientes "Productos" y en Repositorios "Rol" pasan a `secondary`. Fecha, Tipo y Resultado caben en 343 px. | FR-007, FR-008, FR-018 | `e2e/layout-overflow.spec.ts` y `e2e/layout-lists.spec.ts` (AC-10), `format.spec.ts`, `short-id.test.tsx` (AC-10) |
| B3 · "Cancelar" lejos del envío | `FormActions` compartido: el botón de envío y "Cancelar" (`outline`, 36 px) en una sola fila a 8 px, 24 px bajo el último campo, con el mensaje "Guardado" en la misma fila; `CreateSection` ya no pinta su pie. Lo usan los ocho formularios de creación y el de rotación de Bóveda. | FR-004, FR-017 | `create-section.test.tsx`, `form-actions.test.tsx` (AC-04)  _Superseded by 022 (D-1): creation forms open in a modal dialog; see specs/022-form-modals/spec.md. The text above is kept as history._ |
| B4 · descripciones que repiten el título | Textos nuevos en `es-CL.json`: `integrations.connections.empty`, `integrations.rules.empty`, `integrations.deliveries.empty`, `repos.empty` (redacción de la revisión). | FR-006 | `integration-tables.test.tsx` |
| B5 · almacén de secretos desborda a 375 px | El `dl` es de una columna bajo 640 px (etiqueta encima de su valor, 4 px) y `160px minmax(0,1fr)` desde 640 px; `dd` con `min-w-0 break-words`. | FR-016 | `e2e/layout-overflow.spec.ts` (AC-14) |

Baselines que cambian por estas correcciones (**aprobadas por Javier el 2026-12-16 12:01 (UTC-3)**: "dale la apruebo, mergea nomas y pasaas a la 021"): `activity-mobile-dark` (B2) y `create-section-light` (B3). Las demás siguen dentro de su tolerancia y no se regeneraron.

## Fuera de alcance

- Cualquier cambio de API, contratos, permisos, rutas o paginación del servidor (incluido mostrar nombre/correo del actor en vez de "anonymous"/UUID: requiere backend).
- Búsqueda de texto fuera de Clientes (019 D-9).
- Rediseño del detalle de propuesta (019 FR-012) y del contenido de los formularios de creación (solo heredan FR-001/FR-004).
- Nuevos íconos en el sidebar (el único ícono nuevo es el del estado vacío, D-4).
- Modo compacto/denso, tema "sistema" distinto, cambios de paleta o tokens de color (solo se corrige el uso de `--border`).
- Reescritura del copy técnico más allá de los textos listados; `factory.branchPolicy` queda a decisión D-3.

## Criterios de éxito *(obligatorio)*

- **SC-001**: 100 % de las barras de filtros usan `FilterBar` (hoy 1 de 4).
- **SC-002**: 0 elementos con borde en `currentColor` (hoy: Card, Badge, filas de tabla).
- **SC-003**: 0 estados vacíos con borde punteado; 0 tablas vacías con encabezado.
- **SC-004**: 0 filas de tabla > 40 px a 375 px (hoy 117 px en Auditoría).
- **SC-005**: axe 0 violaciones en 9 pantallas × 2 temas × 2 anchos.
- **SC-006**: Javier aprueba las 7 baselines regeneradas y las 3 nuevas como "panel de administración sobrio y profesional".

## Riesgos

- **R-1**: la capa base de borde (FR-001) afecta todo lo que hoy depende del `currentColor` (por ejemplo, la forma `neutral` de `StatusBadge` usa `border-muted-foreground` explícito, no se ve afectada; revisar `[data-tone-shape]` en forced-colors). Mitigación: AC-01 y las baselines.
- **R-2**: cambiar la firma de `EmptyState` toca ~9 llamados y sus tests de 019 (`019 AC-07`). Mitigación: tests de 019 se actualizan sin `.skip`.
- **R-3**: `min-w-[720px]` en tablas puede generar scroll horizontal en 1024–1280 px con master-detail abierto (lista de 360/480 px). Mitigación: en MasterDetail la lista usa columnas `primary` solamente y `min-w-0`.
- **R-4**: mover "Nuevo producto" a RowActions cambia un flujo conocido (C3). Mitigación: si Javier prefiere, queda como acción de sección (D-2).

## Supuestos

- `master` `0c45dfe` es la base; 018 y 019 están integradas.
- La API local con 1 cliente y sin herramientas/propuestas/secretos representa el estado típico de demo; las vistas con datos se prueban con la API mockeada de `apps/web/e2e/api-mock.ts`.
- Inter Variable ya se sirve desde `@fontsource-variable/inter` (sin cambios).

## Decisiones pendientes del owner

| ID | Pregunta | Default conservador usado aquí | ¿Bloquea? |
| --- | --- | --- | --- |
| D-1 | ¿Aprueba DV-1..DV-4? | Propuestas como están; si no, se usa la alternativa de la tabla de desviaciones | Sí, antes de implementar EmptyState/Pager |
| D-2 | "Nuevo producto": ¿acción por fila (RowActions) o acción de sección? | Acción por fila | No |
| D-3 | `factory.branchPolicy` ("Rama feature creada desde master → …"): ¿se elimina de la UI, va como `PageNote` o se reescribe ("Cada propuesta abre una solicitud de cambio hacia testing para QA manual")? | Se reescribe y va como `PageNote` solo en Fábrica MCP | No |
| D-4 | ¿Quiere ícono en el estado vacío? | **Resuelta 2026-12-14 16:18: sí**, "Empty state con un ícono SVG sutil" | No |
| D-5 | Aprobación de las baselines regeneradas y las 3 nuevas | **Resuelta 2026-12-15 21:47 (decidido por Javier)**: "Sí, el plan es cerrar la 020. Apruebo las 9 capturas de referencia y que, después de la revisión, la mergee a master y pushee master y testing." (6 regeneradas + 3 nuevas; `home-card` idéntica) | No |
