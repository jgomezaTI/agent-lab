# Inventario de formularios y paneles de creación/edición (spec 022)

Base: `master` `40c9f3f` (021 integrada). Código revisado: todo `apps/web/src/features/**` y `shared/**` (búsqueda de `CreateSection`, `Dialog`, `Sheet`, `<form>`, `useMutation`) y `packages/ui/src/components/dialog.tsx`. Vistas recorridas en `http://127.0.0.1:4173` (claro, 1440 px): Clientes y Repositorios, Fábrica MCP y Bóveda (con formulario abierto, capturas en `mockups/*-antes-*`); Inicio, Auditoría, Aprobaciones, Integraciones y Herramientas MCP por código (no tienen más formularios que los de la tabla).

Hallazgos generales: no existen formularios de **edición**; no existe `Sheet`; los 8 formularios de creación usan `CreateSection` (`shared/components/create-section.tsx:50`, estado `use-create-section.ts:18`, `scrollIntoView` en la línea 27, `Ocultar`/`Cancelar` en `form-actions.tsx`); la rotación de secretos es una sección inline propia (`vault-page.tsx:37`). Los Dialog existentes son `ConfirmDialog` (`shared/components/confirm-action.tsx:21`) y el menú móvil (`shell/sidebar.tsx:39`).

## Formularios que pasan a modal

| # | Vista | Acción | Disparador (archivo:línea) | Sección / formulario (archivo:línea) | Cómo se abre hoy | Campos | Pasos / datos largos | Decisión | Motivo |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| F1 | Clientes y Repositorios | Crear cliente | Botón primario del PageHeader `clients-page.tsx:142` (`Can clients:crear`) | `clients-page.tsx:144` → `customer-form.tsx:13` | Sección desplegable #create-customer sobre la lista (`aria-expanded`), con scroll a la sección | 2 (identificador, nombre) | No | **Modal 480** | Formulario corto; el modal no mueve la página. |
| F2 | Clientes y Repositorios | Crear producto | Ítem "Nuevo producto" del menú de fila `clients-page.tsx:83` (`Can productos:crear`) | `clients-page.tsx:147` → `product-form.tsx:14` | Misma sección #create-product, abierta desde un menú de fila: el contexto (qué cliente) se pierde al saltar arriba | 4 (cliente, identificador, nombre, stack) | No | **Modal 480** (con cliente preseleccionado, D-5) | Acción originada en una fila: el modal conserva la lista a la vista y permite preseleccionar el cliente (Nielsen 6). |
| F3 | Clientes y Repositorios | Registrar repositorio | Botón `outline` de la sección `clients-page.tsx:150` (`Can repositorios:crear`) | `clients-page.tsx:152` → `repository-form.tsx:40` | Sección #create-repository | 7 (cliente, producto, rol, URL Git, rama prod., rama integración, rutas prohibidas) | Largo (≈ 723 px en 1440×900) pero **una sola pantalla**, sin pasos, sin datos de fondo necesarios | **Modal 560** con scroll interno | No es multi-paso ni necesita ver el fondo; un formulario largo se resuelve con encabezado y pie fijos y cuerpo con scroll. Si en el futuro se vuelve asistente de pasos, reevaluar. |
| F4 | Bóveda de Secretos | Crear secreto | PageHeader `vault-page.tsx:190`; CTA del estado vacío `vault-page.tsx:139` (`Can secretos:crear`) | `vault-page.tsx:193` → `secret-form.tsx:17` | Sección #create-secret | 5 (cliente, nombre, proveedor, host Git opcional, valor) | No; el valor es solo escritura | **Modal 480** | El modal vacía el valor al cerrar (no queda un secreto escrito en una sección "oculta": hoy `Ocultar` lo conserva en el DOM). |
| F5 | Bóveda de Secretos | Rotar secreto | Ítem "Rotar" del menú de fila `vault-page.tsx:92` (`Can secretos:rotar`) | `vault-page.tsx:37` (`RotateSection`, render en `143`) | Sección inline sobre la tabla, sin id propio, con foco manual | 1 (nuevo valor) | No | **Modal 480** | Hoy aparece encima de la tabla, lejos de la fila rotada; en modal el título nombra el secreto y se evita que el valor quede en el DOM. |
| F6 | Integraciones | Crear conexión Jira | PageHeader `integrations-page.tsx:132` (`Can integraciones:configurar`) | `integrations-page.tsx:61` → `connection-form.tsx:28` | Sección #create-jira-connection | 4 (cliente, sitio Jira, credencial API, secreto del webhook) | No (los selects de secretos dependen del cliente) | **Modal 480** | Corto; selects nativos, sin problemas dentro del modal. |
| F7 | Integraciones | Crear regla de enrutamiento | Botón `outline` de sección `integrations-page.tsx:74` | `integrations-page.tsx:76` → `rule-form.tsx:30` | Sección #create-routing-rule | 6 (cliente, proyecto Jira, etiqueta, producto, repositorio, modo) | No (cadena cliente → producto → repositorio) | **Modal 560** | 6 campos con selects de nombres largos: 560 px evita truncados. |
| F8 | Fábrica MCP | Crear propuesta | PageHeader `mcp-factory-page.tsx:24` (`Can mcp_factory:crear`) | `mcp-factory-page.tsx:27` → `proposal-form.tsx:88` | Sección #create-proposal sobre el maestro-detalle (≈ 770 px: empuja la lista bajo el pliegue) | 6 + 1 condicional (cliente, producto, modo, repositorio, [nombre de herramienta], nivel de riesgo, descripción `textarea`) | Largo (≈ 777 px); una sola pantalla; tras crear abre el detalle de la propuesta | **Modal 560** con scroll interno | Mismo razonamiento que F3. El modal se cierra al aceptar (202) y abre el detalle maestro existente (no se pierde el flujo). |
| F9 | Herramientas MCP | Registrar servidor de conocimiento | Botón `outline` de sección `knowledge-servers.tsx:82` (`Can servidores_mcp:registrar`) | `knowledge-servers.tsx:90` → `knowledge-server-form.tsx:32` (estado elevado en `mcp-tools-page.tsx:42`) | Sección #create-knowledge-server entre la tabla de herramientas y la de servidores | 4 (cliente, CLIENT_ID, URL interna, token de servicio) | No; **la petición verifica el contrato** y puede tardar ("Verificando contrato…") | **Modal 480** | Corto; el estado de espera y el error van dentro del modal (FR-012/013). |

## Excepción (no pasa a modal)

| # | Vista | Acción | Archivo:línea | Cómo se abre hoy | Campos | Decisión | Motivo |
| --- | --- | --- | --- | --- | --- | --- | --- |
| X1 | Aprobaciones y PR | Aprobar / Rechazar con motivo; Publicar | `pr-governance/components/decision-panel.tsx:53` (formulario), `62` (ConfirmDialog de rechazo), `84` (Publicar) | Siempre visible dentro del panel de detalle maestro de 480 px de la propuesta (019 D-6), sin apertura | 1 (motivo, opcional) | **No modal** (sin cambio) | (1) La decisión se toma mirando el diff, los gates y el historial del propio panel: un modal taparía esa evidencia (Nielsen 6, reconocer antes que recordar; Refactoring UI, no esconder el contexto de la decisión). (2) Es un campo y dos acciones, no un formulario de creación. (3) Ya vive en el flujo maestro-detalle que Javier eligió el 2026-12-13 (D-6). El rechazo ya pide confirmación en modal. |

## Ya son modal (sin cambio)

| Dónde | Archivo:línea | Qué |
| --- | --- | --- |
| Bóveda, revocar secreto | `vault-page.tsx:98` | `ConfirmDialog` (`alertdialog`) |
| Integraciones, borrar regla/conexión | `integration-tables.tsx:42` | `ConfirmDialog` |
| Aprobaciones, rechazar | `decision-panel.tsx:62` | `ConfirmDialog` |
| Shell, menú móvil | `sidebar.tsx:39` | Dialog lateral de 280 px |

## Acciones directas sin formulario (no aplica)

Escanear repositorio (`clients-page.tsx:47`), Probar secreto (`vault-page.tsx:70`), Sincronizar servidor de conocimiento (`knowledge-servers.ts:40`), Publicar (`decision-panel.tsx:84`): botón directo, sin campos.

## Piezas compartidas que cambian

| Archivo | Hoy | Con 022 |
| --- | --- | --- |
| `shared/components/create-section.tsx` | Sección `hidden` con "Ocultar", ancho 640 | Se elimina → `form-dialog.tsx` |
| `shared/hooks/use-create-section.ts` | Disclosure + `scrollIntoView` + foco | Se elimina → `use-form-dialog.ts` |
| `shared/components/form-actions.tsx` | Fila "Crear + Cancelar" bajo los campos | Pie del modal (Cancelar a la izquierda del principal, a la derecha) |
| `packages/ui/src/components/dialog.tsx:30,45` | `max-w-lg`, `p-6`, entrada con deslizamiento de 48 %, cierre de 16×16 px (incumple WCAG 2.5.8) | Variantes `sm/md`, animación 150 ms, cierre de 32×32 px |
| `shared/components/confirm-action.tsx` | Etiquetas fijas "Cancelar"/confirmar | Etiquetas configurables para "Seguir editando"/"Descartar" |
