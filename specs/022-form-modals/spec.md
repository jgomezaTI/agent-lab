# Especificación de funcionalidad: Formularios en modal (reemplaza la decisión D-7 de 019)

**Feature Branch**: `022-form-modals` (no creada; esta spec es solo documento)
**Created**: 2026-12-16
**Status**: Aprobada por Javier el 2026-12-16 16:30 (UTC-3): "Apruebo la spec 022 con las decisiones por defecto" (D-1..D-9). D-10 resuelta el 2026-12-16 16:50 y 16:56 y confirmada el 18:04. Baselines aprobadas el 2026-12-17 09:08. Implementada en `022-form-modals`; en revisión.
**Stack**: `nestjs-react` (solo web: `apps/web` + `packages/ui`; sin cambios de API, contratos, base de datos, rutas ni permisos)
**Depends On**: `018-linear-style-design-tokens-and-shell` (tokens, shell), `019-linear-style-page-patterns` (CreateSection, ConfirmDialog, FormActions, EmptyState), `020-page-layout-polish` (ritmo de formulario `form-stack`, FormActions B3), `021-depth-and-color` (`shadow-dialog`, toasts, `transition-ui`, movimiento reducido). Se implementa sobre `master` `40c9f3f` (021 ya integrada).
**Input**: Javier (2026-12-16 16:17): "Ahora tenemos que hacer un refactor a las funciones, a las que abre el formulario, porque se están abriendo en la misma página y no es bueno ese diseño. Habría que intentar hacerlos todos en modal o algo así. Yo prefiero modal porque me encuentro que es mejor." Le gustó el refactor visual de la 021.

> **Mockups**: `mockups/<formulario>-<antes|despues>-claro-<1440|375>.png`. Los "antes" son capturas reales de la app servida en `http://127.0.0.1:4173` (tema claro, 1440 px, sesión de administrador, datos locales). Los "después" son **una aproximación**: se obtuvieron moviendo en el navegador el `<form>` real a un contenedor `role="dialog"` con los tokens de `index.css` (`--popover`, `--overlay`, `--shadow-dialog-value`, `--muted`) y un botón de cierre de 32 px; no hay código de la app modificado y no representan animación, foco ni la confirmación de descarte.

## Contexto y cambio de decisión

- **Decisión que se reemplaza (2026-12-13, Javier, 019 D-7)**: "los formularios de creación son una sección desplegable dentro de la página, sobre la lista, abierta o enfocada por la acción del encabezado o el CTA del estado vacío (sin Dialog, sin páginas dedicadas); `ConfirmDialog` solo para acciones destructivas". Quedó escrita en 019 (`Decisiones resueltas 2026-12-13`, `Clarifications`, **FR-010**, **AC-08**, tabla de decisiones **D-7**) y en 020 (B3: "Cancelar" junto al envío) y 021 (DV-4: toast al guardar).
- **Decisión nueva (2026-12-16, Javier)**: los formularios que hoy se abren en la misma página pasan a **modal**. Javier la aprobó formalmente el 2026-12-16 16:30 (D-1, ver "Decisiones del owner"): 019 FR-010/AC-08 quedan reemplazadas por esta spec.
- **Por qué la sección en la página no funciona (verificado en 4173 y en código)**: (1) abrir el formulario desplaza la página: `CreateSection` llama a `scrollIntoView({ block: "start" })` (`use-create-section.ts:27`) y el título y el encabezado de la vista quedan fuera de pantalla (ver `mockups/nuevo-cliente-antes-claro-1440.png`); (2) el formulario empuja la lista hacia abajo (en Fábrica MCP el formulario mide ≈ 770 px y la lista queda bajo el pliegue: `nueva-propuesta-antes-claro-1440-pagina.png`); (3) hay dos estados de "oculto" (`Ocultar` conserva valores, `Cancelar` los borra), difíciles de predecir (Nielsen 5, prevención de errores; 4, consistencia); (4) un formulario que flota sobre la lista compite en jerarquía con la tarea principal de la vista (Refactoring UI: una sola cosa enfatizada a la vez); (5) el ancho de 640 px deja el formulario pegado a la izquierda con ≈ 500 px vacíos a la derecha en 1440 px.
- **Qué mantiene esta spec**: Radix Dialog ya está instalado (`@radix-ui/react-dialog` en `packages/ui`; `DialogContent` en `packages/ui/src/components/dialog.tsx:30`, ya con `bg-popover`, `shadow-dialog` y `bg-overlay` sin desenfoque), así que **no hay dependencias nuevas**. Los campos, validaciones (zod), mutaciones, permisos (`Can`), textos y toasts de éxito no cambian; cambia el contenedor y el ciclo de vida (abrir, descartar, guardar, devolver el foco).

## Inventario de formularios (resumen; detalle en `inventario.md`)

Se revisaron las 8 vistas en 4173 y todo el código bajo `apps/web/src/features` y `shared` (`CreateSection`, `Dialog`, `Sheet`, `<form>`, `useMutation`). **No existen formularios de edición** (las mutaciones del front son crear, borrar, rotar, revocar, probar, escanear, sincronizar, aprobar, rechazar y publicar). No existe `Sheet`. Los únicos Dialog actuales son `ConfirmDialog` (3 usos, acciones destructivas) y el menú móvil.

| # | Vista | Acción | Hoy | Campos | Decisión |
| --- | --- | --- | --- | --- | --- |
| F1 | Clientes y Repositorios | Nuevo cliente | `CreateSection` `clients-page.tsx:144` | 2 | **Modal** (480 px) |
| F2 | Clientes y Repositorios | Nuevo producto (menú de fila) | `CreateSection` `clients-page.tsx:147` | 4 | **Modal** (480 px) |
| F3 | Clientes y Repositorios | Nuevo repositorio | `CreateSection` `clients-page.tsx:152` | 7 | **Modal** (560 px, scroll interno) |
| F4 | Bóveda de Secretos | Nuevo secreto | `CreateSection` `vault-page.tsx:193` | 5 | **Modal** (480 px) |
| F5 | Bóveda de Secretos | Rotar secreto (menú de fila) | sección inline `vault-page.tsx:37,143` | 1 | **Modal** (480 px) |
| F6 | Integraciones | Nueva conexión Jira | `CreateSection` `integrations-page.tsx:61` | 4 | **Modal** (480 px) |
| F7 | Integraciones | Nueva regla de enrutamiento | `CreateSection` `integrations-page.tsx:76` | 6 | **Modal** (560 px) |
| F8 | Fábrica MCP | Nueva propuesta | `CreateSection` `mcp-factory-page.tsx:27` | 6 + 1 condicional | **Modal** (560 px, scroll interno) |
| F9 | Herramientas MCP | Registrar servidor de conocimiento | `CreateSection` `knowledge-servers.tsx:90` | 4 | **Modal** (480 px) |
| X1 | Aprobaciones y PR | Aprobar / Rechazar con motivo | inline en el panel de detalle maestro `decision-panel.tsx:53` | 1 | **Excepción: no pasa a modal** (ver FR-028) |
| — | Vault, Integraciones, Aprobaciones | Revocar, borrar regla/conexión, rechazar | `ConfirmDialog` (`vault-page.tsx:98`, `integration-tables.tsx:42`, `decision-panel.tsx:62`) | 0 | Ya son modal; **sin cambio** |
| — | Shell | Menú móvil | Dialog lateral `sidebar.tsx:39` | 0 | Sin cambio |

Auditoría, Inicio y la lista de aprobaciones/propuestas no tienen formularios de creación o edición.

## Contrato de arquitectura y modularidad

- **Sin cambios de backend.** `apps/api`, `packages/contracts`, Prisma, OpenAPI, CASL, rutas y URLs idénticos (ningún formulario cambia de URL: el modal no se refleja en la URL). **Sin dependencias nuevas** (Radix Dialog ya está; `check-new-deps.mjs` debe pasar).
- Componentes compartidos (feature-agnósticos, `apps/web/src/shared/`): **`FormDialog`** (nuevo, sobre `@agentlab/ui/components/dialog`), **`useFormDialog`** (nuevo, reemplaza `useCreateSection`), **`FormDialogTrigger`** (reemplaza `CreateTrigger`). Modificados: `DialogContent` de `packages/ui` (variantes de tamaño y botón de cierre de 32 px), `ConfirmDialog` (etiquetas configurables para "Seguir editando" / "Descartar"), `FormActions` (pasa a ser el pie del modal). **Se eliminan**: `CreateSection`, `useCreateSection`, `CreatedAnnouncer`, el texto `createSection.hide` ("Ocultar") y sus pruebas.
- Los 9 formularios de feature (`CustomerForm`, `ProductForm`, `RepositoryForm`, `SecretForm`, `RotateSecretForm` —extraído de `RotateSection`—, `ConnectionForm`, `RuleForm`, `ProposalForm`, `KnowledgeServerForm`) siguen dentro de su feature y conservan esquema, campos y mutación; solo cambian el contenedor y cómo avisan el éxito.
- Restricciones fijas intactas: sin gradientes, glassmorphism, glows ni emojis decorativos; Inter; filas de 40 px; sidebar de 240 px agrupado; breadcrumbs + PageHeader; detalle maestro de 480 px desde 1280 px; escala de espaciado 4/8/12/16/24/32/48; sombras solo `shadow-card/popover/dialog`; nada de comentarios que desactiven ESLint, directivas que ignoren errores de TypeScript, `.skip` ni `.only`. El overlay es `bg-overlay` liso (sin `backdrop-blur`: el gate `backdrop` lo rechaza).

## Escenarios de usuario y pruebas *(obligatorio)*

### Historia 1 - Crear sin perder el lugar (Prioridad: P1)
Como administrador, quiero que "Nuevo cliente" (o secreto, repositorio…) abra una ventana encima de la vista, sin mover la página ni empujar la lista, para completar el formulario con la vista de fondo intacta y volver exactamente donde estaba.
**Prueba independiente**: en cada una de las 8 acciones de creación, al activar el disparador aparece un `role="dialog"` con el título de la acción, el foco está en el primer campo, el `scrollY` de la página no cambia y la lista no se desplaza; al cerrar, el foco vuelve al disparador.

### Historia 2 - Cerrar sin miedo (Prioridad: P1)
Como administrador, quiero poder cerrar el modal con Escape, con la X, con "Cancelar" o haciendo clic fuera, y que no se me pierda lo escrito por accidente.
**Prueba independiente**: con el formulario vacío, Escape cierra de inmediato; con algo escrito, Escape, clic fuera, X y Cancelar piden confirmar ("¿Descartar los cambios?"), "Seguir editando" conserva todo y devuelve el foco, "Descartar" cierra y al reabrir el formulario está vacío.

### Historia 3 - Guardar con respuesta clara (Prioridad: P1)
Como administrador, quiero ver que se está guardando, que no puedo enviar dos veces y, si falla, un mensaje dentro del modal con mis datos intactos; si sale bien, que el modal se cierre, la lista se actualice y un toast lo confirme.
**Prueba independiente**: con una respuesta lenta simulada el botón principal queda inactivo con "Guardando…" y se envía una sola petición; con un 409 el modal sigue abierto con los valores y un mensaje `role="alert"`; con un 201 el modal se cierra, aparece el toast "Cliente creado" y el foco vuelve al disparador.

### Historia 4 - Con teclado y lector de pantalla (Prioridad: P1)
Como usuario de teclado o lector de pantalla, quiero que el modal anuncie su título, atrape el foco, se envíe con Enter y no deje el resto de la página accesible mientras está abierto.
**Prueba independiente**: `role="dialog"`, `aria-modal="true"`, `aria-labelledby` al título; Tab y Shift+Tab ciclan dentro; Enter envía desde un campo de texto; el contenido de fondo está `aria-hidden`/inert; axe sin violaciones.

### Historia 5 - En el celular (Prioridad: P2)
Como administrador en un teléfono, quiero que el formulario ocupe casi toda la pantalla, con las acciones siempre a la vista, sin cortar campos.
**Prueba independiente**: a 375 px el modal ocupa el ancho completo anclado abajo (16 px libres arriba), el cuerpo se desplaza y el pie con "Cancelar" y el botón principal está siempre visible.

### Casos borde
- **Formulario largo en pantalla baja** (Nuevo repositorio ≈ 723 px y Nueva propuesta ≈ 777 px de alto en 1440×900): con viewport de 1280×720 el modal mide como máximo `100dvh − 64 px` (656 px); el cuerpo se desplaza; encabezado y pie quedan fijos.
- **Estado vacío con CTA** (Bóveda sin secretos): el CTA abre el mismo modal; al guardar, el estado vacío desaparece y el foco vuelve al botón del encabezado (el CTA ya no existe).
- **Menú de fila** (Nuevo producto, Rotar): el menú se cierra al elegir; el modal abre; al cerrar, el foco vuelve al botón "Acciones" de esa fila.
- **Fábrica MCP**: tras crear la propuesta, el modal se cierra y el detalle maestro de esa propuesta se abre a la derecha (comportamiento actual de `onCreated`); el toast "Propuesta creada" se anuncia.
- **Dependencias entre selects** (cliente → producto → repositorio): se mantienen; al abrir de nuevo el formulario vuelve a su estado inicial.
- **Sin permiso**: el disparador sigue oculto con `Can`; no existe forma de abrir el modal por URL.
- **Pérdida de sesión (401) con el modal abierto**: sigue el flujo actual de sesión; el modal se desmonta con la ruta y no se conservan valores.
- **Datos sensibles**: el valor de un secreto (`type="password"`, `autoComplete="off"`) no se conserva al descartar ni al cerrar con éxito; no queda en el DOM tras cerrar.

## Requisitos *(obligatorio)*

### Componente compartido y geometría

- **FR-001 (`FormDialog`)**: componente en `apps/web/src/shared/components/form-dialog.tsx` sobre `Dialog/DialogContent/DialogTitle/DialogDescription` de `@agentlab/ui/components/dialog`. Props: `dialog` (estado de `useFormDialog`), `title`, `description?` (una línea), `size: "sm" | "md"` (480 | 560 px), `children` (el formulario). Controlado (no usa `DialogTrigger`: los disparadores son botones normales o ítems de menú). No hay lógica de negocio dentro.
- **FR-002 (`useFormDialog(id)`)**: reemplaza `useCreateSection`. Devuelve `{ id, isOpen, open(trigger), requestClose(), close(), isDirty, setDirty }`. `open` guarda el disparador para devolver el foco; `requestClose` aplica FR-010; `close` cierra sin preguntar (tras éxito o "Descartar").
- **FR-003 (geometría)**: `DialogContent` de `FormDialog` usa: ancho `w-[calc(100vw-32px)]` con `max-w-[480px]` (`sm`) o `max-w-[560px]` (`md`); alto máximo `max-h-[calc(100dvh-64px)]`; `flex flex-col`, `gap-0`, `p-0` (el padding lo ponen encabezado, cuerpo y pie); `rounded-lg` (8 px); `bg-popover text-popover-foreground`; `shadow-dialog` (021 FR-002, nivel 3); **sin borde** (separación por fondo y sombra; en `forced-colors: active` lleva `border: 1px solid`, 021 AC-02); centrado vertical y horizontal; `z-50`.
- **FR-004 (encabezado)**: `px-6 pt-4 pb-4` (24 px laterales, 16 px arriba y abajo); título `<h2>` (`DialogTitle`) `text-base font-semibold leading-6 tracking-title` (16/24, igual que el `h2` de `CreateSection` de hoy) con el texto de la acción ("Nuevo cliente"); descripción opcional `text-sm text-muted-foreground` a 4 px bajo el título; botón de cierre `size-8` (32×32) `variant="ghost"` `rounded-md` con ícono `X` de 16 px, `aria-label` "Cerrar", alineado a la derecha y centrado verticalmente con el título. (El botón de cierre actual de `dialog.tsx:45` mide ≈ 16×16 px: **no cumple 24 px, WCAG 2.5.8**; se corrige para todos los diálogos.)
- **FR-005 (cuerpo)**: `px-6 pt-2 pb-6 overflow-y-auto min-h-0 flex-1`. Los campos usan el ritmo vigente (`form-stack`: 8 px etiqueta-control-error, 24 px entre campos; 020 FR-005) con `max-width: none` dentro del modal. Controles de 36 px (`h-9`). El anillo de foco (2 px) no se recorta (el padding lateral de 24 px lo contiene). Cuando el cuerpo tiene scroll, el encabezado y el pie muestran un filo de 1 px `border-border` (único borde permitido, solo mientras hay scroll).
- **FR-006 (pie de acciones)**: `bg-muted px-6 py-4 flex items-center justify-end gap-2` (separación por fondo, no por borde), dentro del `<form>` (o con el atributo `form=` si el pie vive fuera: el mecanismo lo decide el plan; el contrato observable es: botón `type="submit"` asociado al formulario). **Orden en el DOM y en pantalla: "Cancelar" (`outline`) a la izquierda, acción principal (`default`) a la derecha**, a 8 px, ambos `h-9` (36 px). La etiqueta principal es el verbo de hoy (`Crear cliente`, `Registrar repositorio`, `Guardar secreto`, `Generar propuesta`…); nunca "Aceptar"/"Enviar". El pie sigue visible aunque el cuerpo se desplace.
- **FR-007 (overlay)**: `bg-overlay` vigente (`oklch(0 0 0 / 0.5)` claro, `/ 0.6` oscuro), sin `backdrop-blur`, sin gradiente; cubre la ventana completa; el contenido de fondo queda inerte (Radix `hideOthers`) y el scroll de la página bloqueado.
- **FR-008 (animación)**: apertura 150 ms (`--duration-fast`) `ease-out`: opacidad 0→1 y escala `0.98`→1 (`animate-in fade-in-0 zoom-in-[0.98]` del estilo existente, **sin** el desplazamiento `slide-in-from-top-[48%]` de hoy); cierre 100 ms solo opacidad. En `<640 px`: opacidad y `translate-y-2`→0. Con `prefers-reduced-motion: reduce` no hay escala ni traslado ni duración mayor a 0,01 ms (se hereda el `*` global de `index.css`, 021 FR-023); solo cambia la opacidad de forma instantánea.

### Comportamiento

- **FR-009 (foco)**: al abrir, el foco va al primer campo editable (`input, select, textarea` no deshabilitado; un campo puede marcarse `data-autofocus`), **no** al botón de cierre. El foco queda atrapado (Radix `FocusScope`): Tab desde el último control (acción principal) lleva al botón de cierre y de ahí al primer campo; Shift+Tab hace el camino inverso. Al cerrar por cualquier vía, el foco vuelve al disparador guardado por `open(trigger)`. Si el disparador ya no existe (CTA del estado vacío que desaparece al guardar, ítem de menú ya cerrado): al botón "Acciones" de la fila de origen (`use-row-focus-return`); si tampoco existe, al disparador del encabezado de la vista (`data-form-dialog-fallback`); si tampoco, al `<h1>`.
- **FR-010 (cierre y descarte)**: "sucio" = `formState.isDirty` de react-hook-form (valor distinto del inicial). Escape, clic en el overlay, botón X y "Cancelar" ejecutan `requestClose()`: **si no está sucio, cierra de inmediato; si está sucio, abre una confirmación anidada** (`ConfirmDialog`, `role="alertdialog"`) con título "¿Descartar los cambios?", descripción "Lo que escribiste no se guardará." y dos botones: "Seguir editando" (`outline`, **foco inicial**) y "Descartar" (`destructive`). "Seguir editando" cierra solo la confirmación y devuelve el foco al control que lo tenía; "Descartar" cierra ambos diálogos y descarta los valores (el formulario se desmonta: al reabrir está en su estado inicial). Cerrar un modal **nunca conserva valores** (revierte el "Ocultar conserva valores" de 019 FR-010).
- **FR-011 (envío)**: el formulario es un `<form noValidate>` con zod como hoy. **Enter** en un campo de texto envía; Enter en un `select` no; en un `textarea` (Fábrica MCP) Enter inserta salto de línea y **Ctrl/Cmd + Enter** envía. Con errores de validación: mensajes es-CL enlazados por `aria-describedby`, foco al primer campo inválido (desplazando el cuerpo si hace falta) y el modal sigue abierto.
- **FR-012 (cargando)**: mientras la petición está en curso: el botón principal queda `aria-disabled="true"` (sigue enfocable, no `disabled`, para no perder el foco) y cambia su texto a "Guardando…" (o al texto de progreso propio del formulario, como "Verificando contrato…" en F9) (`aria-busy="true"`); los clics y Enter adicionales no envían una segunda petición; Escape, clic fuera, X y "Cancelar" no cierran (como `ConfirmDialog` con `isBusy`); el cuerpo lleva `aria-busy="true"`.
- **FR-013 (error)**: si la API responde error (409, 422, 5xx, red), el modal **se mantiene abierto con los valores**; el mensaje es-CL del mapeo `problemKey` aparece en un `<p role="alert" class="text-sm text-danger">` al final del cuerpo (24 px sobre el pie) y el botón principal vuelve a estar activo. **No** se lanza el toast de fallo (`useFailureToast`) mientras el modal esté abierto: el resto de la página está `aria-hidden` y el toast quedaría bajo el overlay (021 plan R8); el toast de fallo se mantiene en las acciones sin modal.
- **FR-014 (éxito)**: con 2xx: se invalida la lista como hoy, el modal se cierra (`close()`, sin confirmación), los valores se descartan, **el toast de éxito de 021 FR-022 se emite después del cierre** (`useAfterClose`: "Cliente creado", "Producto creado", "Repositorio creado", "Secreto creado", "Conexión creada", "Regla creada", "Propuesta creada", "Servidor de conocimiento registrado"; claves `toast.created.<entidad>` existentes) y el foco sigue FR-009. Una sola petición por envío.
- **FR-015 (disparadores)**: se mantienen donde están hoy, con el mismo texto y permisos: acción primaria del `PageHeader` (Nuevo cliente, Nuevo secreto, Nueva conexión Jira, Nueva propuesta), botón de `PageSection` (Nuevo repositorio, Nueva regla de enrutamiento, Registrar servidor de conocimiento), ítems del menú de fila (Nuevo producto, Rotar) y CTA del estado vacío. Dejan de llevar `aria-expanded`/`aria-controls` y llevan `aria-haspopup="dialog"`. Reutilizan `Button` (primario o `outline` según la jerarquía vigente: una sola primaria por vista).
- **FR-016 (estado vacío)**: el estado vacío con acción (hoy solo Bóveda de Secretos, `vault-page.tsx:139`) conserva su estructura de 020/021; su CTA abre el mismo modal que el botón del encabezado (misma instancia de `useFormDialog`, no dos modales). 020/021 no agregan CTA a otros estados vacíos y esta spec tampoco.
- **FR-017 (responsive)**: ≥ 640 px: modal centrado de FR-003. < 640 px: hoja inferior sobria (`inset-x-0 bottom-0 top-auto`, `w-full`, `max-h-[calc(100dvh-16px)]`, `rounded-t-lg rounded-b-none`, sin barra de arrastre ni gestos), 16 px de la página visibles arriba; encabezado y pie fijos con `pb-[env(safe-area-inset-bottom)]` en el pie; el cuerpo se desplaza; los dos botones del pie `flex-1` (mismo alto de 36 px); si una etiqueta larga ("Agregar regla de enrutamiento Jira", "Registrar servidor de conocimiento") no cabe, el pie apila los botones en columna (`flex-col-reverse`: acción principal arriba, "Cancelar" abajo), ambos de ancho completo. Sin desborde horizontal a 320 px; usable con zoom 200 %.
- **FR-018 (accesibilidad WCAG 2.2 AA)**: `role="dialog"` y `aria-modal="true"` explícitos (Radix no pone `aria-modal` por sí solo); `aria-labelledby` → id del título; `aria-describedby` → descripción si existe (si no, `aria-describedby={undefined}` sin advertencias); fondo inerte; orden de foco lógico (FR-009); todos los objetivos ≥ 24 px (cierre 32, botones y controles 36); anillo de foco visible ≥ 3:1 (`--ring`, 021); contraste de texto de 021 FR-009; el texto del pie y del encabezado nunca es gris sobre color; errores con ícono o texto además del color; `prefers-reduced-motion` (FR-008). La confirmación de descarte es `role="alertdialog"` con foco en "Seguir editando".

### Un FR por formulario

- **FR-019 (F1 Nuevo cliente)**: `clients-page.tsx:142` (disparador primario del PageHeader, `Can clients:crear`) abre `FormDialog size="sm" title="Nuevo cliente"` con `CustomerForm` (`clients/components/customer-form.tsx:13`): Identificador (`slug`), Nombre (`displayName`); acción "Crear cliente"; éxito: toast "Cliente creado", la tabla de clientes incluye el nuevo registro.
- **FR-020 (F2 Nuevo producto)**: el ítem "Nuevo producto" del menú de fila de cada cliente (`clients-page.tsx:83`, `Can productos:crear`) abre `FormDialog size="sm" title="Nuevo producto"` con `ProductForm` (`product-form.tsx:14`): Cliente, Identificador, Nombre, Stack; acción "Crear producto". **Con D-5 aprobada, el Cliente llega preseleccionado** con el de la fila (editable); el foco inicial va al Identificador. Éxito: toast "Producto creado"; la columna "Productos" de ese cliente se actualiza; foco al botón "Acciones" de la fila.
- **FR-021 (F3 Nuevo repositorio)**: botón `outline` de la sección Repositorios (`clients-page.tsx:150`, `Can repositorios:crear`) abre `FormDialog size="md" title="Nuevo repositorio"` con `RepositoryForm` (`repository-form.tsx:40`): Cliente, Producto (dependiente), Rol, URL Git (https), Rama de producción, Rama de integración, Rutas prohibidas (separadas por coma); acción "Registrar repositorio". Con 7 campos mide ≈ 723 px (1440×900): con viewport bajo el cuerpo se desplaza (FR-005). Éxito: toast "Repositorio creado". Sin pasos: una sola pantalla.
- **FR-022 (F4 Nuevo secreto)**: acción primaria del PageHeader de Bóveda (`vault-page.tsx:190`) y CTA del estado vacío (`vault-page.tsx:139`, FR-016) abren `FormDialog size="sm" title="Nuevo secreto"` con `SecretForm` (`secret-form.tsx:17`): Cliente, Nombre, Proveedor, Host Git permitido (opcional), Valor (`type="password"`, `autoComplete="off"`, solo escritura); acción "Guardar secreto". El valor no se conserva al cerrar (FR-010) ni queda en el DOM tras el cierre.
- **FR-023 (F5 Rotar secreto)**: el ítem "Rotar" del menú de fila (`vault-page.tsx:92`, solo secretos activos, `Can secretos:rotar`) abre `FormDialog size="sm"` con título "Rotar {{nombre}}" (clave `vault.rotateTitle` existente) y `RotateSecretForm` (extraído de `RotateSection`, `vault-page.tsx:37`): un campo "Nuevo valor" (`type="password"`, validado con `secretRotateSchema` de `@agentlab/contracts/vault` en vez de la lectura directa del `input` de hoy); acción "Rotar"; éxito: toast "Secreto rotado" (`toast.rotated`) y la versión sube en la tabla. Reemplaza la sección inline que hoy aparece sobre la tabla (`vault-page.tsx:143`).
- **FR-024 (F6 Nueva conexión Jira)**: acción primaria del PageHeader de Integraciones (`integrations-page.tsx:132`, `Can integraciones:configurar`) abre `FormDialog size="sm" title="Nueva conexión Jira"` con `ConnectionForm` (`connection-form.tsx:28`): Cliente, Sitio Jira, Credencial API de Jira (secretos `jira_api_token` activos del cliente), Secreto del webhook (`jira_webhook_secret`); acción "Agregar conexión"; éxito: toast "Conexión creada". Solo se envían referencias a secretos. Los selects de secretos se llenan al elegir cliente (como hoy).
- **FR-025 (F7 Nueva regla)**: botón `outline` de la sección Reglas (`integrations-page.tsx:74`) abre `FormDialog size="md" title="Nueva regla de enrutamiento"` con `RuleForm` (`rule-form.tsx:30`): Cliente, Proyecto Jira, Etiqueta, Producto, Repositorio, Modo; acción "Agregar regla de enrutamiento Jira" (texto actual, `integrations.jira.addRule`); éxito: toast "Regla creada".
- **FR-026 (F8 Nueva propuesta)**: acción primaria del PageHeader de Fábrica MCP (`mcp-factory-page.tsx:24`, `Can mcp_factory:crear`) abre `FormDialog size="md" title="Nueva propuesta"` con `ProposalForm` (`proposal-form.tsx:88`): Cliente, Producto, Modo, Repositorio, Nombre de la herramienta (solo si Modo = herramienta personalizada), Nivel de riesgo, Describe el cambio (`textarea` de 4 filas; Ctrl/Cmd+Enter envía); acción "Generar propuesta". Éxito: el modal se cierra, el toast "Propuesta creada" se emite y se abre el detalle maestro de la propuesta nueva (`onCreated` → `proposalId`). La propuesta puede tardar en generarse: el modal no espera la generación, solo la aceptación (202).
- **FR-027 (F9 Registrar servidor de conocimiento)**: botón `outline` de la sección (`knowledge-servers.tsx:82`, `Can servidores_mcp:registrar`) abre `FormDialog size="sm" title="Registrar servidor de conocimiento"` con `KnowledgeServerForm` (`knowledge-server-form.tsx:32`): Cliente, ID de cliente (CLIENT_ID), URL interna (con ayuda `baseUrlHint`), Token de servicio (bóveda); acción "Registrar servidor de conocimiento". Esta petición **verifica el contrato del servidor** y puede tardar: mientras dura el botón conserva su texto actual "Verificando contrato…" (`knowledgeMcp.probing`) en lugar de "Guardando…" (FR-012). Éxito: toast "Servidor de conocimiento registrado". `mcp-tools-page.tsx:42` ya no necesita elevar el estado de la sección.
- **FR-028 (X1 Decisión de aprobación: excepción documentada)**: el motivo de aprobación/rechazo (`decision-panel.tsx:53`, un campo) **permanece en el panel de detalle maestro** de 480 px (019 D-6). No pasa a modal porque: (a) la persona decide mirando el diff, los gates y el historial del panel — un modal taparía justo esa evidencia (Nielsen 6, reconocer antes que recordar; Refactoring UI: no ocultar el contexto que justifica la decisión); (b) es un único campo opcional con dos acciones, no un formulario; (c) el flujo ya usa el detalle maestro, que 021 FR-002 eleva a nivel 2. **Sí** conserva la confirmación modal de rechazo (`ConfirmDialog`, `decision-panel.tsx:62`). Sin cambio visible en esta spec.
- **FR-029 (retiro de lo viejo)**: se eliminan `create-section.tsx`, `use-create-section.ts`, `create-section.test.tsx`, el `section#create-*` (ids `create-customer`, `create-product`, `create-repository`, `create-secret`, `create-jira-connection`, `create-routing-rule`, `create-proposal`, `create-knowledge-server`), la sección `RotateSection` inline y las claves `createSection.hide`/`createSection.cancel`; `FormActions` queda como pie del modal. `scrollIntoView` ya no se usa para formularios.
- **FR-030 (textos es-CL)**: claves nuevas: `formDialog.close` "Cerrar", `formDialog.saving` "Guardando…", `formDialog.discard.title` "¿Descartar los cambios?", `formDialog.discard.description` "Lo que escribiste no se guardará.", `formDialog.discard.keep` "Seguir editando", `formDialog.discard.confirm` "Descartar", `formDialog.cancel` "Cancelar". Los títulos y verbos de cada formulario son los actuales. Todo pasa `check-i18n.mjs`.
- **FR-031 (pruebas y gates)**: se reescriben las pruebas que dependían de la sección (ver "Pruebas afectadas"); se agregan pruebas de componente de `FormDialog` (cierre, descarte, cargando, error) y e2e por formulario (abrir, foco, Enter, éxito); pasan `lint`, `check-design-policy` (`backdrop`, `blur`, `gradient`, `large-shadow`, `shadow-allowlist`), `check-colors`, `check-new-deps` (cero nuevas) y `check-spec-traceability` con cada AC mapeado.

## Tabla de medidas (referencia única)

| Elemento | Medida |
| --- | --- |
| Ancho del modal (`sm` / `md`) | 480 / 560 px; máx. `100vw − 32 px` |
| Alto máximo | `100dvh − 64 px` (< 640 px: `100dvh − 16 px`, anclado abajo) |
| Radio | 8 px (`rounded-lg`); < 640 px solo arriba |
| Encabezado | `px-6 pt-4 pb-4`; título 16/24 semibold; cierre 32×32 |
| Cuerpo | `px-6 pt-2 pb-6`; etiqueta→control 8 px; campo→campo 24 px |
| Pie | `px-6 py-4`, `bg-muted`, botones 36 px, separación 8 px, a la derecha |
| Sombra / overlay | `shadow-dialog` (021 FR-002) / `bg-overlay` sin desenfoque |
| Transición | 150 ms apertura, 100 ms cierre; sin movimiento con reducción de movimiento |

## Criterios de aceptación

- **AC-01** (FR-001, 003, 007): Given cada uno de los 9 disparadores, when se activan, then existe exactamente un `[role="dialog"][aria-modal="true"]`; su ancho calculado es 480 px (`sm`) o 560 px (`md`) con viewport 1440×900; `box-shadow` igual a `--shadow-dialog-value`; `backdrop-filter` del overlay es `none` y su color de fondo es `--overlay`; el `scrollY` de la página no cambió y no existe ningún `section[id^="create-"]` visible.
- **AC-02** (FR-003, 005): Given Nuevo repositorio y Nueva propuesta con viewport 1280×720, when se abren, then la altura del modal es ≤ 656 px, el cuerpo tiene `scrollHeight > clientHeight`, y el encabezado y el pie siguen visibles (dentro del viewport) tras desplazar el cuerpo al final.
- **AC-03** (FR-004, 006): Given cualquier modal, when se miden, then el botón de cierre mide ≥ 32×32 px y tiene nombre accesible "Cerrar"; el pie contiene "Cancelar" y luego la acción principal, a la derecha, con 8 px entre ellos y ambos de 36 px de alto; el título es un `h2` de 16 px/600.
- **AC-04** (FR-009): Given cualquier modal, when se abre, then `document.activeElement` es el primer campo editable (en Nuevo producto desde una fila: el Identificador); Tab repetido 30 veces nunca sale del modal; Shift+Tab desde el primer campo llega al botón de cierre.
- **AC-05** (FR-009): Given cada disparador (encabezado, botón de sección, menú de fila, CTA de estado vacío), when se cierra el modal por Escape, X, Cancelar y por guardado exitoso, then el foco está en el disparador; para el CTA de Bóveda que desaparece tras guardar y para los ítems de menú, el foco queda en el destino de respaldo de FR-009.
- **AC-06** (FR-010): Given un modal sin cambios, when se pulsa Escape, hace clic en el overlay, pulsa X o "Cancelar", then se cierra de inmediato (sin `alertdialog`).
- **AC-07** (FR-010): Given un modal con un valor escrito, when se pulsa Escape, hace clic en el overlay, X o "Cancelar", then aparece un `[role="alertdialog"]` "¿Descartar los cambios?" con el foco en "Seguir editando", el modal de fondo sigue abierto con los valores; "Seguir editando" devuelve el foco al campo previo; "Descartar" cierra ambos y, al reabrir, todos los campos están vacíos (el valor del secreto incluido).
- **AC-08** (FR-011): Given un formulario válido, when se pulsa Enter en un campo de texto, then se envía una sola petición; Enter en un `select` no envía; en el `textarea` de propuesta Enter inserta salto y Ctrl+Enter envía; con campos vacíos obligatorios se muestran errores es-CL enlazados por `aria-describedby` y el foco va al primer inválido.
- **AC-09** (FR-012): Given una respuesta simulada de 800 ms, when se envía, then el botón principal tiene `aria-disabled="true"` y texto "Guardando…" mientras dura; hacer clic dos veces o pulsar Enter dos veces produce una sola petición; Escape, clic fuera, X y "Cancelar" no cierran; al terminar el modal se cierra.
- **AC-10** (FR-013): Given un 409 simulado, when se envía, then el modal sigue abierto con los mismos valores, aparece un `[role="alert"]` dentro del modal con el mensaje es-CL, el botón principal vuelve a estar activo y **no** aparece el toast de fallo.
- **AC-11** (FR-014): Given un 201 simulado, when se envía, then ocurre exactamente una petición; el modal desaparece; el toast `toast.created.<entidad>` correspondiente aparece **después** del cierre (`role="status"` visible, no `aria-hidden`); la lista refrescada contiene el registro; al reabrir el formulario está vacío.
- **AC-12** (FR-015, 016): Given los 9 disparadores y el CTA del estado vacío, when se inspeccionan, then ninguno tiene `aria-expanded` ni `aria-controls`; los de botón tienen `aria-haspopup="dialog"`; sin el permiso correspondiente (`Can`) no existen; la Bóveda vacía muestra el CTA y abre el mismo modal que el botón del encabezado.
- **AC-13** (FR-017): Given viewport 375×812, when se abre Nueva propuesta (≈ 777 px), then el modal mide 375 px de ancho, está anclado abajo con 16 px libres arriba, su alto ≤ 796 px, el pie es visible sin desplazar la página, el cuerpo se desplaza, los dos botones miden 36 px de alto y no hay desborde horizontal (`scrollWidth ≤ clientWidth`).
- **AC-14** (FR-018): Given cada modal abierto en claro y oscuro a 1440 y 375 px, when corre axe (wcag2a, wcag2aa, wcag22aa), then 0 violaciones; el contenido de fondo es inerte (`aria-hidden`/`inert`); todos los objetivos interactivos del modal miden ≥ 24×24 px.
- **AC-15** (FR-008): Given `prefers-reduced-motion: reduce` emulado, when se abre y se cierra un modal, then la `animation-duration` y `transition-duration` calculadas son ≤ 0,01 ms y no hay `transform` animado; sin la preferencia, la apertura dura 150 ms.
- **AC-16** (FR-019 a 027): Given cada formulario F1–F9, when se abre, then muestra exactamente los campos de FR-019…027 con sus etiquetas es-CL enlazadas por `htmlFor`/`id`, el título y el verbo de acción indicados, y cada mutación llama al mismo endpoint y cuerpo que antes (las pruebas de contrato de `api-mock` no cambian).
- **AC-17** (FR-020): Given el menú de la fila de un cliente, when se elige "Nuevo producto", then el menú se cierra, el modal abre con el Cliente preseleccionado y el foco en Identificador; al guardar, el foco vuelve al botón "Acciones" de esa fila.
- **AC-18** (FR-023): Given un secreto activo, when se elige "Rotar", then el modal se titula "Rotar <nombre>", el campo es `type="password"`, un valor vacío muestra error de validación, el valor enviado no aparece en el DOM tras cerrar y el toast "Secreto rotado" aparece tras el cierre.
- **AC-19** (FR-026): Given Nueva propuesta con Modo "herramienta personalizada", when se completa y envía (202 simulado), then el campo "Nombre de la herramienta" estaba presente; el modal se cierra, el toast aparece y el panel de detalle maestro de la propuesta nueva queda abierto (`proposalId` en la URL).
- **AC-20** (FR-028): Given una propuesta pendiente en Aprobaciones, when se abre el detalle, then el campo de motivo y los botones Aprobar/Rechazar están dentro del panel de 480 px y no existe `role="dialog"` hasta pulsar Rechazar, que abre el `alertdialog` de confirmación actual.
- **AC-21** (FR-029, 031): Given el repositorio, when se buscan `CreateSection`, `useCreateSection`, `createSection.hide` y `Ocultar` en `apps/web/src` y `apps/web/e2e`, then no hay coincidencias; `pnpm lint` pasa (`backdrop`, `blur`, `gradient`, `large-shadow`, `shadow-allowlist`, `check-colors`, `check-new-deps` con 0 dependencias nuevas, `check-i18n`).
- **AC-22** (FR-031): Given la suite visual de `apps/web/e2e/visual` después del cambio, when corre, then cambian solo las baselines marcadas como "cambia" o "nueva" en la sección "Baselines visuales"; las demás pasan sin diferencia, salvo `toast-light`, que Javier mandó regenerar el 2026-12-17 09:08 (el modal se cierra al guardar y la sección en línea ya no aparece detrás del toast; el toast no cambió).

## Matriz de formulario contra FR

| Formulario | FR propio | FR comunes | AC |
| --- | --- | --- | --- |
| F1 Nuevo cliente | 019 | 001–018, 029–031 | 01–16 |
| F2 Nuevo producto | 020 | ídem | 01–16, 17 |
| F3 Nuevo repositorio | 021 | ídem | 01–16, 02 |
| F4 Nuevo secreto | 022 | ídem | 01–16, 12 |
| F5 Rotar secreto | 023 | ídem | 01–16, 18 |
| F6 Nueva conexión Jira | 024 | ídem | 01–16 |
| F7 Nueva regla | 025 | ídem | 01–16 |
| F8 Nueva propuesta | 026 | ídem | 01–16, 02, 13, 19 |
| F9 Servidor de conocimiento | 027 | ídem | 01–16 |
| X1 Decisión de aprobación | 028 | — (sin cambio) | 20 |

## Textos (es-CL)

Ver FR-030. Títulos, etiquetas de campo, verbos de acción, mensajes de validación y toasts de éxito **no cambian**; se reutilizan `actions.new*`, `toast.created.*`, `toast.rotated`, `vault.rotateTitle`.

## Eventos de bitácora

Ninguno nuevo (los eventos de auditoría los emite la API, sin cambios).

## Pruebas afectadas (se reescriben en la implementación)

- `apps/web/e2e/patterns-forms.spec.ts` (los 8 formularios: `aria-expanded`, `#create-*`, "Ocultar"), `shell.spec.ts:58-70` (foco en `#create-secret`, destinos `#create-*` de la acción primaria), `primitives.spec.ts:40` (`#create-secret input`), `mcp-factory.spec.ts:15-19` (formulario oculto / "Ocultar"), `visual/patterns.spec.ts:40-47` (baseline `create-section-light`), `src/shared/components/create-section.test.tsx` y `src/features/mcp-catalog/components/knowledge-servers.test.tsx`, `src/dependency-scope.spec.ts:35` y `e2e/visual/fidelity-map.json:9` (lista de baselines).
- Nuevas: `form-dialog.test.tsx` (descarte, cargando, error, éxito, foco), `form-dialog.spec.ts` e2e (AC-01…19, axe).

## Desviaciones de 018/019/020/021 (requieren aprobación explícita de Javier)

| ID | Regla afectada | Qué propone 022 | Alternativa conservadora si no se aprueba |
| --- | --- | --- | --- |
| **DV-1** | 019 **D-7**, FR-010, AC-08 y "Decisiones resueltas 2026-12-13" (sección desplegable en la página; "no Dialog") | Los 9 formularios en modal (FR-001…027). Es el pedido de Javier del 2026-12-16. | Mantener 019 como está (sin cambios). |
| **DV-2** | 019 FR-010: "`Ocultar` conserva los valores" | Cerrar siempre descarta valores, con confirmación si hay cambios (FR-010). | Conservar los valores del último intento al reabrir (estado en el padre); no recomendado para el secreto. |
| **DV-3** | 019 D-7: "`ConfirmDialog` solo para acciones destructivas" | `ConfirmDialog` también para descartar cambios no guardados (FR-010). | Cerrar sin preguntar (riesgo de pérdida de datos, Nielsen 5). |
| **DV-4** | 021 FR-022 (el fallo al guardar lanza un toast danger además del mensaje en línea) | Con modal abierto, el fallo se muestra solo en línea (FR-013): el toast quedaría bajo el overlay y fuera del árbol accesible. | Mantener ambos (el toast se vería detrás del overlay). |
| **DV-5** | 021 FR-002 / DialogContent (`slide-in-from-top-[48%]`, `duration-200`, cierre de 16 px) | `FormDialog` usa 150 ms, fundido + escala 0,98 y cierre de 32 px (FR-004, 008); `ConfirmDialog` hereda el botón de cierre de 32 px. | Dejar los diálogos como están (el cierre de 16 px incumple WCAG 2.5.8 de todas formas: corregirlo no es opcional). |

## Dependencias (decide Javier)

| ID | Qué | Por defecto | Si se aprueba |
| --- | --- | --- | --- |
| **DEP-1** | Librería de modales o de hojas (p. ej. vaul, shadcn Sheet) | **Ninguna**: Radix Dialog ya instalado cubre modal y hoja inferior (FR-017) | No se propone ninguna. |

## Baselines visuales que cambian

**Solo Javier aprueba baselines.** La aprobación de otro agente (incluido este revisor) no las reemplaza. Las demás baselines vigentes no cambian, con una excepción: `toast-light` se regeneró porque el flujo ahora abre y cierra el modal (la sección en línea ya no aparece detrás del toast). **Resultado real (2026-12-17)**: Javier aprobó el 09:08 "Aprobar las 3 de los modales y regenerar toast-light"; la suite visual da 15/15.

| Archivo (`apps/web/e2e/visual/…`) | Por qué | Estado |
| --- | --- | --- |
| `patterns.spec.ts-snapshots/create-section-light-linux.png` | La sección desplegable deja de existir (FR-029); se **reemplaza** por `form-dialog-light-linux.png` (Nuevo cliente, 1440 px, claro, foco en el primer campo) | **Eliminada** (`git rm`) y reemplazada (nombre nuevo; se actualizaron `dependency-scope.spec.ts` y `fidelity-map.json`). Aprobado 2026-12-17 09:08 |
| `form-dialog.spec.ts-snapshots/form-dialog-light-linux.png` | Modal corto sobre la lista de clientes | **Nueva**. Aprobada 2026-12-17 09:08 |
| `form-dialog.spec.ts-snapshots/form-dialog-scroll-dark-linux.png` | Nueva propuesta en oscuro a 1280×720: cuerpo con scroll, encabezado y pie fijos, filos mientras hay scroll | **Nueva**. Aprobada 2026-12-17 09:08 |
| `form-dialog.spec.ts-snapshots/form-dialog-mobile-light-linux.png` | Hoja inferior a 375×812 (Nueva propuesta) | **Nueva**. Aprobada 2026-12-17 09:08 |
| `depth.spec.ts-snapshots/toast-light-linux.png` | El flujo abre el modal y lo cierra al guardar; el toast no cambió | **Regenerada** con aprobación de Javier (2026-12-17 09:08) |
| Resto (`shell-*`, `home-*`, `activity-*`, `approvals-master-detail-dark`, `table-light`, `login-light`, `mcp-tools-empty-light`, `empty-state-light`, `home-card`) | Sin formularios abiertos | Sin cambio (AC-22) |

## Fuera de alcance

- Formularios de **edición** (no existen hoy; si se agregan, usarán `FormDialog` sin más decisiones).
- Rediseño de `ConfirmDialog` más allá del botón de cierre y las etiquetas configurables; su título de 18 px (`DialogTitle`) se alinea con la escala en otra spec.
- Asistentes de varios pasos, páginas dedicadas, cajones laterales (`Sheet`), arrastrar para cerrar, enrutamiento del modal en la URL (`?nuevo=cliente`).
- Cambios de campos, validaciones, contratos, permisos, API o textos de campos.
- CTA nuevos en otros estados vacíos (Clientes, Repositorios, Conexiones, Reglas).
- Tamaño de fuente de 16 px en móvil para evitar el zoom de iOS al enfocar (se deja como riesgo).
- Menú móvil (`sidebar.tsx:39`).

## Criterios de éxito *(obligatorio)*

- **SC-001**: 0 formularios de creación que desplacen la página o empujen la lista (los 9 en modal).
- **SC-002**: 100 % de los modales con foco inicial en el primer campo, foco devuelto al disparador y 0 violaciones axe en 2 temas × 2 anchos.
- **SC-003**: 0 pérdidas de datos por cierre accidental (Escape/clic fuera) en las pruebas de AC-07.
- **SC-004**: 100 % de los guardados exitosos con toast anunciado y 1 sola petición.
- **SC-005**: Javier aprueba las baselines nuevas como "modal sobrio, panel de administración".

## Riesgos

- **R1 Foco y menús**: abrir el modal desde un ítem de `DropdownMenu` choca con el retorno de foco del menú (carrera entre `onCloseAutoFocus` de ambos). Mitigación: `shouldMoveFocus` y `use-row-focus-return` existentes; AC-05 y AC-17 lo cubren; probar con teclado y ratón.
- **R2 Diálogo anidado**: la confirmación de descarte es un Dialog sobre otro Dialog; Radix lo soporta, pero el foco, `aria-hidden` y Escape deben probarse (Escape en la confirmación cierra solo la confirmación).
- **R3 Toast bajo overlay**: por eso el éxito se emite tras el cierre (`useAfterClose`, 021 R8) y el fallo va en línea (DV-4).
- **R4 Pantallas bajas**: en 1280×720 los formularios de 7 campos se desplazan; es aceptable (FR-005) pero hay que cuidar que el anillo de foco y los errores no queden bajo el pie (`scroll-padding-bottom` de 80 px en el cuerpo).
- **R5 iOS**: los campos de 14 px provocan zoom automático al enfocar; fuera de alcance, pero visible en la hoja inferior.
- **R6 Gestores de contraseñas**: el campo de valor del secreto no debe disparar autocompletado (`autoComplete="off"`, `name` no genérico); verificar en Chrome y Firefox.
- **R7 Migración de pruebas**: ~6 archivos de pruebas e2e y componente asumen secciones con `id`; hay que migrarlos sin `.skip` ni comentarios que desactiven ESLint.
- **R8 Dirty falso**: `isDirty` con campos que usan `setValueAs` (host Git, nombre de herramienta, rutas) puede marcar sucio un campo vacío; AC-06 debe cubrir "abrir y cerrar sin tocar nada".

## Supuestos

- 018 a 021 integradas en `master` (`40c9f3f`); tema claro/oscuro en la cookie `agentlab_ui`; zona horaria `America/Santiago`.
- Los mockups usan la app local en 4173 con un único cliente (HABITAT) y sin repositorios; no son datos de producción.
- La auditoría del inventario se hizo sobre el código de `40c9f3f` y capturas en 4173 de Clientes, Fábrica MCP y Bóveda; Integraciones y Herramientas MCP se verificaron en código.

## Decisiones del owner (todas resueltas)

| ID | Pregunta | Default conservador usado aquí | ¿Bloquea? |
| --- | --- | --- | --- |
| **D-1** | ¿Aprueba formalmente **reemplazar la decisión del 13-dic (019 D-7: sección desplegable) por modal** para los 9 formularios (DV-1)? | **Sí, modal** (pedido de Javier 2026-12-16 16:17). **Aprobada 2026-12-16 16:30**: "Apruebo la spec 022 con las decisiones por defecto" (vale para D-1..D-9) | No (resuelta) |
| **D-2** | ¿Aprueba la **excepción** de Aprobar/Rechazar con motivo (queda en el panel de detalle, FR-028)? | Sí, queda en el panel | No |
| **D-3** | Descarte: ¿confirmar también al pulsar "Cancelar" con cambios (como Escape, clic fuera y X)? | Sí, las cuatro vías confirman si hay cambios; alternativa: "Cancelar" descarta sin preguntar | No |
| **D-4** | En celular: ¿hoja inferior casi a pantalla completa (16 px libres arriba) o pantalla completa? | Hoja inferior de `100dvh − 16 px` | No |
| **D-5** | "Nuevo producto" desde la fila de un cliente: ¿el Cliente llega preseleccionado? | Sí (editable) | No |
| **D-6** | ¿"Rotar secreto" también pasa a modal? (hoy es una sección inline sobre la tabla) | Sí (F5) | No |
| **D-7** | Cerrar descarta los valores (DV-2) en vez de conservarlos como hace "Ocultar" | Descartar, con confirmación | No |
| **D-8** | Baselines: eliminar `create-section-light`, agregar `form-dialog-light`, `form-dialog-scroll-dark`, `form-dialog-mobile-light` (solo Javier aprueba) | Aprobación al cierre, una sola vez. **Aprobada 2026-12-17 09:08**: "Aprobar las 3 de los modales y regenerar toast-light" (las 3 nuevas, y `toast-light` regenerada) | No (resuelta) |
| **D-9** | Dependencias (DEP-1): ninguna nueva | Ninguna | No |
| **D-10** | Navegación Atrás/Adelante, recarga y cierre de pestaña con el modal abierto | **Resuelta 2026-12-16 16:50 y 16:56, decidido por Javier.** 16:50: "el punto dos me gustaria que si lo pregunte": con cambios sin guardar, Atrás/Adelante pide la misma confirmación de descarte; sin cambios, la navegación sigue. 16:56: "No, para recargar igual, también te quería preguntar, y y no, si se aprieta antes, o sea atrás y adelante, ¿debería esperar a que termine el guardado? Porque se está guardando, debería esperar a que se termine el guardado y ahí re, y cuando termine hacer la redirección.": recargar o cerrar la pestaña con cambios sin guardar (o con un guardado en curso) muestra el aviso nativo del navegador; Atrás/Adelante durante un guardado espera a que termine y, si tiene éxito, navega. Si el guardado falla, no navega y el modal queda con los valores y el error en línea: confirmado por Javier el 2026-12-16 18:04 ("si dale, que quede en el modal"). Un 401 no cambia (caso borde "Pérdida de sesión"); el modal no va en la URL. Sin nuevos FR/AC. | No |

## Desviaciones justificadas

- **Toast: Escape solo con el foco dentro (commit `0b6f340`, `apps/web/src/shared/components/toast.tsx`)**: esta spec declara "solo web, sin cambios en componentes ajenos", pero el cierre de un modal deja la capa del toast como la más alta y Radix Toast cerraba el toast con un Escape desde cualquier lugar, lo que rompía `depth-a11y` (021 AC-18) en `verify:e2e` (2 de 10 corridas locales). El toast ahora cancela un Escape cuyo destino queda fuera de él (10 líneas y una prueba en `toast.test.tsx`). Es una corrección mínima de una regresión que provoca esta spec; no cambia texto, estilos ni contratos.
- **Icono `loader` (revisión B1)**: el indicador de guardado necesita un icono de carga; se añade `loader` al módulo central de iconos (21 en total; 021 AC-07 aprobó 20). Sin dependencias nuevas (`lucide-react` ya instalada).
- **Revisión B2 (no hecha)**: `aria-invalid`/`aria-describedby` por campo en los errores de validación afectaría a ~29 sitios de 9 formularios y al inicio de sesión, y el texto "Revisa los campos marcados." se comparte fuera de los modales; queda como seguimiento.
