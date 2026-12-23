# Especificación de funcionalidad: Errores claros, QR de TOTP y acciones directas en tablas

**Feature Branch**: \`026-ux-errors-actions\` (base \`origin/master\` \`a744f07\`, que ya incluye 023 CSP con nonce)
**Created**: 2026-12-23
**Status**: Aprobada por Javier Gómez el 2026-12-23 (vía Haru) con todos los defaults recomendados (`D-1(a)`..`D-13(a)`), desviaciones `DV-1`..`DV-4` y alcance de baselines visuales (5 existentes + 4 nuevas; regeneración final en el PC de Javier para aprobación visual). En Fase 2 (Plan y Tareas).
**Stack**: \`nestjs-react\` (web: \`apps/web\` + \`packages/ui\`; API: \`apps/api\` en escáner de repositorios y \`CsrfGuard\`; contratos: \`packages/contracts\` en escáner y, según D-8, en problem details; despliegue: \`deploy/web-server.mjs\`; documentación: \`README.md\`. Sin cambios de base de datos, rutas ni permisos)
**Depends On**: \`019-linear-style-page-patterns\` (RowActions "..." FR-005/AC-05, ConfirmDialog, mensajes de problema), \`020-page-layout-polish\` (escala fija \`layout-scale\`, columna Acciones fija a la derecha), \`021-depth-and-color\` (módulo de íconos \`lucide-react\`, toasts, \`shadow-*\`), \`022-form-modals\` (FormDialog, ConfirmDialog de descarte, seguimiento B2), \`023-csp-style-nonce\` (CSP \`style-src 'self' 'nonce-...'\` sin \`'unsafe-inline'\`).
**Input**: Seis hallazgos de Javier probando AgentLab en vivo en \`http://localhost:8080\` (\`master\` \`a744f07\`), registrados en el borrador de hallazgos del 2026-12-23 y pedidos vía Haru.

## Contexto y hallazgos

| # | Hallazgo de Javier | Qué pasa hoy (verificado en \`a744f07\`) |
| --- | --- | --- |
| 1 | Enrolamiento TOTP sin código QR escaneable | \`mfa-enrollment-page.tsx:28-35\` muestra la clave Base32 y la URI \`otpauth://\` completa en dos bloques \`<code>\`. No hay QR, ni botón para copiar, ni pasos para cargarla en una app autenticadora. La etiqueta dice "Enlace para aplicación autenticadora (otpauth)", lo que invita a abrirlo en el navegador. El backend ya entrega \`secret\` y \`otpauthUri\` (\`auth.service.ts:138\`, \`totp.token.ts:107-112\`); no hace falta cambiar la API. No hay ninguna librería QR instalada (ni directa ni en \`pnpm-lock.yaml\`). |
| 2 | "Nuevo secreto" muestra "Revisa los campos marcados." sin marcar el campo ni explicar el formato | \`secret-form.tsx:58\` muestra un único \`<p role="alert">{t("form.invalid")}</p>\` al final del formulario. Ningún campo de los modales tiene \`aria-invalid\` ni \`aria-describedby\`; solo login y enrolamiento TOTP los usan. Es el seguimiento B2 de 022, que quedó fuera de esa spec. El patrón de Nombre es \`^[a-z0-9]+(?:[_-][a-z0-9]+)*$\`, de 2 a 80 caracteres (\`packages/contracts/src/vault/index.ts:15-16\`). |
| 3 | Error genérico al escanear un repositorio privado sin secreto (\`clone_failed\`) | \`git-checkout.service.ts\` y \`git-host-dns.token.ts\` convierten cualquier fallo (autenticación, rama inexistente, DNS, tiempo agotado, host no permitido) en \`clone_failed\`, y el \`catch\` descarta la salida de git. Si \`secretRefId\` es \`null\`, el escáner clona sin credencial (\`repo-scanner.service.ts\` \`credential()\`). La UI traduce cualquier \`status: "failed"\` a "El escaneo falló. Revisa la rama, la URL o el secreto asociado." (\`labels.ts:15\`, \`repos.scan.failed\`) e ignora \`diagnostics.code\`. Además, ni "Nuevo repositorio" ni ninguna otra pantalla permiten elegir o asignar un secreto: el formulario fija \`secretRefId: null\` (\`repository-form.tsx:36\`), aunque la API sí acepta \`secretRefId\` al crear y en \`PATCH /api/v1/repositories/:id\` (\`repositorios:editar\`). |
| 4 | \`403\` del \`CsrfGuard\` en el login cuando falta \`CORS_ORIGIN\`, indistinguible de credenciales inválidas | \`deploy/web-server.mjs\` no reenvía \`Host\` (\`HOP_BY_HOP\` lo incluye, línea 31), así que la API ve como \`Host\` el del upstream (p. ej. \`127.0.0.1:3001\`). \`originAllowed\` (\`csrf.guard.ts:22-29\`) compara \`Origin: http://localhost:8080\` con ese \`Host\`; si no coincide y \`CORS_ORIGIN\` está vacío, responde \`403\`. El proxy de Vite usa \`changeOrigin: false\`, por eso \`dev\` y \`preview\` no fallan. \`login-page.tsx\` trata cualquier error del login como "Correo o contraseña incorrectos." El cuerpo problem+json no incluye \`reason\`, así que la UI no puede saber si el \`403\` fue por origen, por CSRF o por permisos. |
| 5 | Reemplazar el menú "..." de la columna Acciones por íconos directos con tooltip (global) | \`RowActions\` (\`row-actions.tsx\`) dibuja un botón de 36 px con "..." que abre un \`DropdownMenu\`. Se usa en 4 tablas (inventario abajo). 019 FR-005/AC-05 exige justamente ese menú "...", así que este pedido lo reemplaza (desviación DV-2). |
| 6 | Errores de acción o escaneo dentro de la celda de la tabla | \`clients-page.tsx:44-54\`: el resultado del escaneo (éxito o fallo) se pinta dentro de la celda Acciones y puede partirse en varias líneas (\`whitespace-normal\`), lo que agranda la fila de 40 px. Pasa lo mismo con el resultado de "Probar conexión" y el error de revocar en Secretos (\`vault-page.tsx:73-74\`) y con el error de eliminar en Conexiones (\`integration-tables.tsx:51\`). |

### Inventario de tablas y acciones (hallazgos 5 y 6)

| Vista / tabla | Archivo | Acciones por fila hoy | ¿Menú "..."? | Resultado o error dentro de la celda |
| --- | --- | --- | --- | --- |
| Bóveda de Secretos | \`features/vault/components/vault-page.tsx:36-75\` | Rotar (abre modal), Probar conexión, Revocar (destructiva, ConfirmDialog); solo secretos activos y según permiso | **Sí** | Sí: resultado de la prueba (\`role="status"\`) y \`vault.revokeBlocked\` (\`role="alert"\`) |
| Clientes y Repositorios › Clientes | \`features/clients/components/clients-page.tsx:83-89\` | Nuevo producto (abre modal con el cliente elegido) | **Sí** | No |
| Clientes y Repositorios › Repositorios | \`clients-page.tsx:42-55\` | Escanear (botón de texto \`outline\` \`sm\`) | No | **Sí**: resumen del escaneo o "El escaneo falló…" |
| Integraciones › Conexiones Jira | \`features/integrations/components/integration-tables.tsx:37-53, 86-101\` | Eliminar (destructiva, ConfirmDialog) | **Sí** | Sí: \`integrations.connections.deleteBlocked\` |
| Integraciones › Reglas de enrutamiento | \`integration-tables.tsx:72-83, 103-122\` | Eliminar (destructiva, ConfirmDialog) | **Sí** | No |
| Integraciones › Entregas | \`integration-tables.tsx:125-144\` | Ninguna | No | Muestra \`errorCode\` como dato de la entrega, no como resultado de una acción |
| Herramientas MCP › Servidores de conocimiento | \`features/mcp-catalog/components/knowledge-servers.tsx:25-36, 67\` | Sincronizar (botón de texto) | No | No: usa toast de éxito y toast de fallo |
| Herramientas MCP › catálogo | \`features/mcp-catalog/components/mcp-tools-page.tsx\` | Ninguna | No | No |
| Fábrica MCP › propuestas | \`features/mcp-factory/components/proposal-list.tsx:53-58\` | Ver (botón de texto que abre el detalle) | No | No |
| Aprobaciones y PR | \`features/pr-governance/components/approvals-page.tsx\` | Acciones en el panel de detalle (excepción X1 de 022) | No | No |
| Actividad | \`features/audit/components/activity-page.tsx\` | Ninguna por fila; el menú de exportar CSV/JSONL está en el encabezado y **no** es acción de fila | No | No |

No hay pantallas de Usuarios ni de Agentes en \`apps/web\`. \`DropdownMenu\` también se usa en el exportar de Actividad (\`activity-filters.tsx\`), que queda fuera del alcance.

### Formularios alcanzados por el hallazgo 2

| Formulario | Archivo | Cómo muestra hoy el error de validación |
| --- | --- | --- |
| F1 Nuevo cliente | \`clients/components/customer-form.tsx:31-34\` | \`FieldError\` bajo cada campo, pero sin \`id\`, sin \`aria-invalid\` y sin foco al primer inválido; el mensaje cae en "Revisa los campos marcados." si la clave no existe |
| F2 Nuevo producto | \`clients/components/product-form.tsx:36-39\` | Igual que F1; \`displayName\` no tiene \`FieldError\` |
| F3 Nuevo repositorio | \`clients/components/repository-form.tsx:68-74\` | Todos los \`FieldError\` juntos al final, lejos de sus campos; no cubre \`productionBranch\` |
| F4 Nuevo secreto | \`vault/components/secret-form.tsx:58\` | Un solo "Revisa los campos marcados." al final (el caso de Javier) |
| F5 Rotar secreto | \`vault/components/rotate-secret-form.tsx:32\` | "Revisa los campos marcados." bajo el campo, sin marcarlo |
| F6 Registrar servidor de conocimiento | \`mcp-catalog/components/knowledge-server-form.tsx:60\` | Un solo "Revisa los campos marcados." al final |
| F7 Nueva conexión Jira, F8 Nueva regla | \`integrations/components/form-parts.tsx:29-36\` (\`FormAlerts\`) | Un solo "Revisa los campos marcados." al final |
| F9 Nueva propuesta | \`mcp-factory/components/proposal-form.tsx:113\` | Un solo "Revisa los campos marcados." al final |
| X1 Aprobar/Rechazar (panel) | \`pr-governance/components/decision-panel.tsx:56\` | Mensaje bajo el motivo, sin \`aria-invalid\` |
| Login y enrolamiento TOTP | \`auth/components/login-page.tsx\`, \`mfa-enrollment-page.tsx\` | Ya marcan el campo con \`aria-invalid\` y \`aria-describedby\`; sirven de referencia |

La validación del servidor responde **422** (no 400) con \`errors[] = { path, code, message }\` (\`apps/api/src/http/problem.ts\`, \`ValidationProblem\`). \`useModalSubmit\` hoy convierte cualquier error del servidor en un mensaje de \`root\`.

## Contrato de arquitectura y modularidad

- Estilo Linear sobrio: sin gradientes, glassmorphism, glows ni emojis decorativos; Inter; filas de 40 px (\`h-10\`); sidebar de 240 px agrupada; breadcrumbs + PageHeader; detalle maestro de 480 px desde 1280 px. Escala fija (\`layout-scale\`): espaciado 4/8/12/16/24/32/48 px y texto 12/13/14/16/24 px. **\`gap-1.5\` (6 px) no está permitido por esa regla**; se usa \`gap-1\` (4 px) o \`gap-2\` (8 px).
- CSP de 023: ningún atributo \`style="..."\` en JSX ni en el HTML, ningún \`<style>\` propio, nada de \`'unsafe-inline'\`. Los SVG generados (QR) usan atributos de presentación (\`fill\`, \`shape-rendering\`), que no son estilos. La suite CSP (\`apps/web/e2e/csp\`) debe seguir con 0 violaciones.
- Íconos solo desde \`apps/web/src/icons/index.ts\` (021 FR-010/FR-013). Los íconos nuevos que hagan falta se agregan ahí, sin dependencias nuevas.
- Componentes compartidos nuevos en \`apps/web/src/shared/components/\`: \`RowActions\` reescrito (íconos), \`Tooltip\`, \`FieldShell\`/\`FieldError\` común, \`ActionResultDialog\`, \`TotpQrCode\`.
- Sin dependencias nuevas salvo que Javier apruebe lo contrario (D-1, D-5). Nada de comentarios que desactiven ESLint, directivas que ignoren errores de TypeScript, ni pruebas omitidas o exclusivas. No se leen ni modifican \`.env*\` ni \`.agentlab/\`.
- Seguridad (\`.specify/memory/security-guidelines.md\`): nunca se devuelven ni registran tokens, valores de secretos, salida cruda de git, rutas internas del servidor ni cabeceras \`Origin\`/\`Host\` en respuestas o mensajes. El secreto TOTP ya se muestra en pantalla durante el enrolamiento; el QR no agrega exposición, pero tampoco se guarda en almacenamiento del navegador ni se registra.

## Escenarios de usuario y pruebas *(obligatorio)*

### Historia 1 - Activar TOTP escaneando un QR (Prioridad: P1)

Como administrador que activa TOTP, quiero escanear un código QR con mi app autenticadora, o copiar la clave si no puedo escanear, para terminar la configuración sin interpretar la URI.

**Prueba independiente**: abrir el enrolamiento, comprobar que aparece el QR, que la clave se copia y que la URI no se presenta como enlace.

### Historia 2 - Saber qué campo está mal y cómo corregirlo (Prioridad: P1)

Como usuario que crea un secreto, quiero ver marcado el campo Nombre con una explicación en español del formato, visible antes de equivocarme, para corregirlo sin adivinar.

**Prueba independiente**: escribir \`personal acces token\` en Nombre y enviar; el campo queda marcado y muestra la ayuda de formato.

### Historia 3 - Entender por qué falló un escaneo (Prioridad: P1)

Como usuario que escanea un repositorio, quiero que un fallo me diga la causa real (por ejemplo, que es privado y no tiene secreto asignado) en una alerta fuera de la tabla, con la acción para resolverlo.

**Prueba independiente**: escanear un repositorio privado sin secreto y comprobar el código y el mensaje.

### Historia 4 - Distinguir un bloqueo de origen de una contraseña incorrecta (Prioridad: P1)

Como quien levanta AgentLab en local detrás de \`web-server.mjs\`, quiero que el login diga cuando el servidor rechazó la solicitud por su origen, y que la documentación explique la configuración, para no pensar que la contraseña está mala.

**Prueba independiente**: servir la web en \`:8080\` sin \`CORS_ORIGIN\`, intentar ingresar y leer el mensaje; revisar el README.

### Historia 5 - Ver y usar las acciones de cada fila sin abrir un menú (Prioridad: P1)

Como usuario de cualquier tabla, quiero ver las acciones de la fila como íconos directos con tooltip, para usarlas en un clic y saber qué hace cada una.

**Prueba independiente**: recorrer las 4 tablas con menú "...", con mouse, teclado y a 375 px.

### Historia 6 - Resultados de acciones fuera de la tabla (Prioridad: P1)

Como usuario, quiero que los errores y resultados de las acciones de fila aparezcan en una alerta dedicada y no dentro de la celda, para que las filas se mantengan limpias y de 40 px.

**Prueba independiente**: provocar cada fallo de acción de fila y medir la altura de la fila.

### Casos borde

- Enrolamiento: el portapapeles no está disponible o se rechaza (contexto no seguro): se informa "No se pudo copiar" y la clave sigue seleccionable.
- Enrolamiento: la URI supera la capacidad del QR elegido: no debería ocurrir con el emisor \`AgentLab\` y un correo normal; si ocurre, se oculta el QR y queda la clave manual.
- Validación: varios campos inválidos a la vez; el foco va al primero en orden del formulario.
- Validación: el servidor responde 422 con un \`path\` que no corresponde a ningún campo visible: se muestra como mensaje general del formulario, sin resumen de "campos marcados".
- Validación: 409 (duplicado): se asocia al campo identificador cuando el contrato lo permite (slug, nombre); si no, mensaje general.
- Escaneo: repositorio público sin secreto (debe funcionar); repositorio con secreto revocado; secreto de otro host.
- Escaneo: dos escaneos seguidos en filas distintas: cada alerta corresponde a su repositorio.
- Login: \`401\` real, \`403\` por origen, \`403\` por permisos, \`429\`, \`5xx\`, \`502/504\` del proxy y sin red.
- Acciones: fila sin acciones permitidas (no se dibuja nada); secreto revocado (sin acciones); usuario con un solo permiso.
- Acciones a 375 px: la columna Acciones sigue fija a la derecha y la tabla no desborda la página.
- Alerta de resultado: se abre mientras hay un toast visible; Escape cierra solo la alerta.

## Requisitos *(obligatorio)*

### H1 - QR en el enrolamiento TOTP

- **FR-001**: Tras "Generar clave TOTP", la pantalla DEBE mostrar un código QR que codifique \`enrollment.otpauthUri\` tal cual la entrega la API, generado en el navegador (D-1), como \`<svg>\` con \`<path>\`/\`<rect>\` o \`<canvas>\`, sin atributos de estilo inline y sin recursos externos.
- **FR-002**: El QR DEBE medir 176×176 px (160 px de código más zona de silencio de 4 módulos), con módulos oscuros sobre fondo blanco en tema claro y oscuro (los lectores necesitan ese contraste), dentro de un contenedor \`rounded-lg border border-border bg-white p-2\` centrado. Lleva \`role="img"\` y nombre accesible "Código QR para configurar la app autenticadora".
- **FR-003**: Sobre el QR DEBE haber una guía numerada de tres pasos: "1. Abre tu app autenticadora (por ejemplo, Google Authenticator, Microsoft Authenticator o 1Password). 2. Elige agregar una cuenta y escanea este código QR. 3. Escribe abajo el código de 6 dígitos que muestra la app."
- **FR-004**: La clave Base32 DEBE mostrarse bajo el QR como alternativa manual, en \`<code>\` monoespaciado agrupado de a 4 caracteres, con un botón "Copiar clave" (ícono + texto) y confirmación \`role="status"\` "Clave copiada." o "No se pudo copiar la clave."
- **FR-005**: La URI \`otpauth://\` NO DEBE mostrarse como texto principal ni como enlace. Queda, si D-2 lo aprueba, dentro de un \`<details>\` "¿No puedes escanear? Configuración manual" junto con los parámetros (tipo: basada en tiempo; 6 dígitos; 30 segundos), en un bloque \`<code>\` no clicable con botón "Copiar enlace".
- **FR-006**: El QR y la clave NO DEBEN persistirse en \`localStorage\`, \`sessionStorage\` ni registrarse en consola o bitácora.
- **FR-007**: A 375 px la tarjeta NO DEBE desbordar; el QR se mantiene en 176 px o baja a 160 px si el ancho disponible es menor.

### H2 - Validación por campo (cierra B2 de 022)

- **FR-008**: DEBE existir un componente común de campo (\`FieldShell\` + \`FieldError\` en \`shared/components\`) que una etiqueta, control, ayuda y error. Cada campo con error DEBE: tener \`aria-invalid="true"\`; borde \`border-danger\` (y \`focus-visible\` con anillo \`danger\`); un mensaje \`<p id="{campo}-error" class="text-[13px] leading-5 text-danger">\` justo debajo del control, enlazado con \`aria-describedby\`. Si hay ayuda de formato, \`aria-describedby\` incluye también el \`id\` de la ayuda.
- **FR-009**: Este patrón DEBE aplicarse a F1-F9, a X1 (motivo de rechazo) y mantenerse en login y enrolamiento TOTP. \`features/clients/components/field-error.tsx\` y los bloques \`FormAlerts\` se reemplazan por el componente común.
- **FR-010**: Los campos con formato DEBEN mostrar una ayuda permanente bajo el control (\`text-xs text-muted-foreground\`), visible antes de enviar, con el formato en español claro (tabla de textos). Como mínimo: Nombre de secreto, Identificador de cliente y producto, Clave de cliente del servidor de conocimiento, URL git, ramas, host permitido, sitio y clave de proyecto Jira, etiqueta, nombre de herramienta.
- **FR-011**: El mensaje de error DEBE ser específico del campo y de la regla (obligatorio, formato, largo mínimo o máximo), nunca "Revisa los campos marcados."
- **FR-012**: Al enviar con errores de validación del cliente, el foco DEBE ir al primer campo inválido en orden del formulario, y ese campo DEBE quedar visible dentro del cuerpo desplazable del modal (022 \`scroll-padding-top\`).
- **FR-013**: Cuando la API responde 422 con \`errors[]\`, cada \`path\` que corresponda a un campo visible DEBE marcar ese campo con el mensaje específico; el modal sigue abierto con los valores. \`useModalSubmit\` DEBE mapear \`problem.errors\` a \`setError(path)\` en vez de \`root\`. Los \`path\` sin campo visible se muestran como mensaje general del formulario.
- **FR-014**: El resumen "Revisa los campos marcados." solo PUEDE aparecer si hay al menos un campo marcado y visible, por ejemplo cuando hay 2 o más errores (D-3). Con un solo error basta el mensaje del campo. Si no hay campos marcados, NO DEBE aparecer.
- **FR-015**: Al corregir un campo, su error DEBE desaparecer al volver a validar (al salir del campo después del primer envío, o al escribir si ya hubo un envío), sin esperar otro envío.
- **FR-016**: Los errores generales del servidor (409 sin campo, 5xx, red) siguen mostrándose como hoy en el mensaje general del modal (022 AC-10), sin marcar campos.

### H3 - Causas reales del escaneo

- **FR-017**: El escáner DEBE clasificar la causa del fallo de clonado a partir del código de salida, de si el proceso fue terminado por tiempo y de patrones conocidos de la salida de error de git (\`LC_ALL=C\`), sin devolver ni registrar esa salida. \`packages/contracts/src/scanner/index.ts\` agrega a \`SCAN_DIAGNOSTIC_CODES\`: \`repo_auth_required\`, \`git_auth_failed\`, \`branch_not_found\`, \`repository_not_found\`, \`git_host_unreachable\`, \`clone_timeout\`, \`git_host_not_allowed\`. \`clone_failed\` queda como último recurso.
- **FR-018**: Clasificación mínima:
  - sin \`secretRefId\` y el remoto pide credenciales o responde "repository not found" → \`repo_auth_required\`;
  - con secreto y el remoto rechaza la credencial → \`git_auth_failed\`;
  - con secreto y "repository not found" → \`repository_not_found\` (no existe o el secreto no tiene acceso);
  - "Remote branch ... not found in upstream" → \`branch_not_found\`;
  - nombre que no resuelve, conexión rechazada o TLS → \`git_host_unreachable\`;
  - proceso terminado por \`CLONE_TIMEOUT_MS\` → \`clone_timeout\`;
  - URL no https, host privado o IP privada (protección SSRF) → \`git_host_not_allowed\`.
- **FR-019**: \`secret_unavailable\` y \`secret_host_mismatch\` se mantienen y reciben mensaje propio en la UI.
- **FR-020**: La respuesta DEBE seguir siendo \`ScanSnapshotView\` con \`diagnostics.code\`; no se agregan campos con URL, host resuelto, usuario ni salida de git. El cambio de contrato es aditivo (códigos nuevos en un enum).
- **FR-021**: La tabla Repositorios DEBE mostrar si cada repositorio tiene secreto: una columna o dato "Secreto" con "Asignado" / "Sin secreto" (texto \`text-[13px] text-muted-foreground\` para "Sin secreto", sin color de alarma, porque un repositorio público no lo necesita).
- **FR-022**: "Nuevo repositorio" DEBE permitir elegir un secreto del cliente (select "Secreto para clonar (opcional)", con los secretos activos del cliente y la opción "Sin secreto (repositorio público)"), enviado como \`secretRefId\`. Así deja de ser imposible asignarlo desde la UI.
- **FR-023**: DEBE existir la acción de fila "Editar repositorio" (D-6) en un modal \`FormDialog\` que permita cambiar el secreto asociado mediante \`PATCH /api/v1/repositories/:id\`, visible solo con \`repositorios:editar\`.
- **FR-024**: La clasificación NO DEBE debilitar la protección SSRF: los hosts privados siguen rechazados y el mensaje no revela si un host interno existe.

### H4 - 403 por origen en el login

- **FR-025**: \`deploy/web-server.mjs\` DEBE reenviar a la API la cabecera \`Host\` original del navegador (D-7), igual que el proxy de Vite con \`changeOrigin: false\`, para que una instalación same-origin funcione sin \`CORS_ORIGIN\`. No cambia la validación de \`X-Forwarded-For\` ni \`TRUST_UPSTREAM_PROXY\`.
- **FR-026**: El \`403\` del \`CsrfGuard\` DEBE poder distinguirse en el cliente por un código estable \`origin_rejected\` o \`csrf_rejected\` (D-8), sin incluir el valor de \`Origin\`, \`Host\` ni \`CORS_ORIGIN\`. El \`403\` por permisos sigue igual.
- **FR-027**: La pantalla de login DEBE mostrar mensajes distintos:
  - \`401\`: "Correo o contraseña incorrectos." (como hoy);
  - \`403\` \`origin_rejected\` o \`csrf_rejected\`: aviso de configuración, sin marcar los campos como inválidos por credenciales;
  - \`429\`: "Demasiados intentos. Espera un momento.";
  - red, \`502\`, \`503\`, \`504\` o \`5xx\`: "No se pudo conectar con el servidor. Intenta de nuevo."
  Ningún campo recibe \`aria-invalid\` por un error que no es de credenciales ni de formato.
- **FR-028**: El aviso de configuración del login DEBE ser un bloque \`role="alert"\` sobre el formulario, con ícono \`alert\` de 16 px, fondo \`bg-muted\`, texto \`text-foreground\` y el código de seguimiento copiable (como \`ProblemMessage\`). Sin rojo de error de campo, para no sugerir que el usuario escribió algo mal.
- **FR-029**: \`README.md\` DEBE tener una sección "Servir la web con \`deploy/web-server.mjs\` en local" con el comando, \`API_UPSTREAM\`, la diferencia con el proxy de Vite y cuándo hace falta \`CORS_ORIGIN\`. \`deploy/web-server.mjs\` DEBE escribir al arrancar una línea con el upstream y, si la API responde \`403\` \`origin_rejected\`, una advertencia en su registro con la causa probable (sin valores sensibles).
- **FR-030**: Las demás mutaciones que reciben \`403\` \`origin_rejected\`/\`csrf_rejected\` (guardar en modales, revocar, escanear) DEBEN mostrar el mismo texto de configuración en su mensaje general, no "No tienes acceso a esta sección."

### H5 - Acciones de fila como íconos directos

- **FR-031**: \`RowActions\` DEBE dejar de mostrar el botón "..." y el \`DropdownMenu\`. En su lugar muestra un botón de ícono por acción permitida, en el mismo orden actual (destructivas al final), dentro de un \`role="group"\` con nombre accesible "Acciones para {nombre}".
- **FR-032**: Cada botón DEBE medir 32×32 px (\`size-8\`; mínimo WCAG 2.2 AA: 24×24), con ícono \`lucide-react\` de 16 px, \`variant="ghost"\`, \`rounded-md\`, separación \`gap-1\` (4 px) y \`focus-visible\` con el anillo vigente. Cabe en la fila de 40 px y la fila conserva \`h-10\`.
- **FR-033**: Íconos por acción (agregados al módulo central si no existen): Rotar → \`rotate-cw\`; Probar conexión → \`plug-zap\`; Revocar → \`ban\`; Eliminar → \`trash-2\`; Nuevo producto → \`package-plus\`; Escanear → \`scan-search\`; Editar repositorio → \`pencil\`; Sincronizar → \`refresh-cw\`.
- **FR-034**: Cada botón DEBE tener \`aria-label\` "{Acción} {nombre}" (por ejemplo "Revocar enaex-github") y un tooltip visible con el nombre de la acción al pasar el mouse y al recibir foco por teclado. El tooltip se oculta con Escape sin mover el foco (WCAG 1.4.13).
- **FR-035**: El tooltip DEBE implementarse según D-5. Con el default (CSS/JS propio), se dibuja en un portal a \`document.body\` con posición \`fixed\` calculada y aplicada por CSSOM (\`element.style.setProperty\`), nunca con atributo \`style="..."\`, para no quedar recortado por el \`overflow-x-auto\` de la tabla. Estilo: \`bg-popover text-popover-foreground shadow-popover rounded-md px-2 py-1 text-xs\`, a 4 px del botón, sin flecha, sin animación o con \`transition-ui\` y respetando movimiento reducido. Aparece tras ~400 ms con mouse y de inmediato con foco de teclado.
- **FR-036**: Orden de tabulación: los botones de una fila se recorren con Tab en orden visual; no se usa roving tabindex.
- **FR-037**: Acción destructiva: el ícono es \`text-muted-foreground\` en reposo y \`hover:bg-danger/10 hover:text-danger focus-visible:text-danger\` (D-10); siempre abre el \`ConfirmDialog\` actual antes de ejecutar. Al cerrar el diálogo o el modal que abrió, el foco vuelve al botón de ícono de esa acción.
- **FR-038**: Mientras una acción de fila está en curso (Probar conexión, Escanear, Sincronizar), su botón muestra el ícono \`loader\` girando (sin giro con movimiento reducido), queda \`aria-disabled="true"\` y \`aria-busy="true"\`, y un segundo clic no envía otra petición.
- **FR-039**: A 375 px los íconos siguen visibles, sin volver al menú "..." (D-9); la columna Acciones sigue fija a la derecha y la página no tiene desborde horizontal.
- **FR-040**: Las acciones de texto de Repositorios (Escanear), Servidores de conocimiento (Sincronizar) y Fábrica MCP (Ver) pasan a ícono con tooltip solo si D-4 lo aprueba; el default es que sí, por consistencia.
- **FR-041**: Una fila sin acciones permitidas no dibuja botones ni grupo.

### H6 - Alerta de resultado fuera de la tabla

- **FR-042**: DEBE existir \`ActionResultDialog\` en \`shared/components\`, basado en \`Dialog\` de \`packages/ui\` con \`role="alertdialog"\`, tamaño \`confirm\` (\`max-w-[400px]\`, \`max-sm:w-[calc(100vw-32px)]\`), \`bg-popover\`, \`shadow-dialog\`, overlay \`bg-overlay\` liso, sin dependencias nuevas y sin imitar la estética de SweetAlert (sin círculos grandes de colores, sin animaciones de rebote).
- **FR-043**: Contenido: ícono de estado de 16 px en una pastilla \`size-8 rounded-lg bg-muted\` ( \`alert\` en \`text-danger\` para error, \`check\` en \`text-success\` para éxito, \`info\` para aviso); título \`text-base font-semibold\` que nombra la acción y el objeto ("No se pudo escanear {repositorio}"); descripción \`text-[13px] leading-5 text-muted-foreground\` con la causa en español; bloque discreto "Detalle técnico" con el código (\`clone_failed\`, etc.) y el código de seguimiento si existe, en \`font-mono text-xs\`; pie con una acción contextual opcional y "Cerrar".
- **FR-044**: Foco: al abrir va a "Cerrar" (o a la acción contextual si es segura); Escape y "Cerrar" cierran; al cerrar, el foco vuelve al botón de ícono que disparó la acción. Tab queda dentro.
- **FR-045**: DEBEN salir de las celdas y pasar a \`ActionResultDialog\`: el fallo de escaneo; el fallo de "Probar conexión"; \`vault.revokeBlocked\`; \`integrations.connections.deleteBlocked\`; el fallo de eliminar regla si ocurre con el diálogo ya cerrado.
- **FR-046**: El éxito del escaneo y de "Probar conexión" se informa con toast (D-11). El resumen de éxito del escaneo ("Escaneo completo: N archivos…") va en la descripción del toast o, si D-11 elige alerta, en \`ActionResultDialog\` con tono de éxito.
- **FR-047**: Ninguna celda de tabla DEBE renderizar mensajes de resultado o error; todas las filas miden 40 px antes y después de una acción.
- **FR-048**: Acción contextual en el fallo de escaneo: "Asignar secreto" cuando el código es \`repo_auth_required\` o el repositorio no tiene secreto y el usuario tiene \`repositorios:editar\` (abre el modal de FR-023); "Reintentar" en \`git_host_unreachable\`, \`clone_timeout\` y \`clone_failed\`; ninguna en \`git_host_not_allowed\`.
- **FR-049**: Los errores de carga de listas siguen usando \`ProblemMessage\`/\`ListState\`; los toasts de guardado de 021/022 no cambian.

### Transversales

- **FR-050**: Todos los textos nuevos van en \`apps/web/src/locales/es-CL.json\` (único idioma presente) y pasan \`check-i18n\`.
- **FR-051**: La suite CSP de 023 (\`apps/web/e2e/csp\`) DEBE recorrer enrolamiento TOTP, un modal con errores por campo, un tooltip visible por mouse y por teclado, y la alerta de resultado, con 0 violaciones.
- **FR-052**: Los gates \`check-design-policy\` (incluidas \`layout-scale\`, \`shadow-allowlist\`, \`pictograph\`), \`check-colors\`, \`check-new-deps\` y \`check-gate-gaming\` DEBEN pasar sin cambios de umbrales.

## Tabla de medidas (referencia única)

| Elemento | Medida / clases |
| --- | --- |
| Botón de ícono de fila | \`size-8\` (32 px), ícono 16 px, \`gap-1\` entre botones, fila \`h-10\` |
| Tooltip | \`px-2 py-1 text-xs rounded-md bg-popover shadow-popover\`, separación 4 px, retardo ~400 ms con mouse |
| QR | 176×176 px, zona de silencio 4 módulos, \`bg-white p-2 rounded-lg border border-border\` |
| Error de campo | \`text-[13px] leading-5 text-danger\`, borde \`border-danger\`, 4 px bajo el control |
| Ayuda de formato | \`text-xs text-muted-foreground\`, 4 px bajo el control |
| \`ActionResultDialog\` | \`max-w-[400px]\`, \`max-sm:w-[calc(100vw-32px)]\`, pastilla de ícono \`size-8\`, botones 36 px |

## Criterios de aceptación

- **026 AC-01** (FR-001, 002): Given el enrolamiento TOTP iniciado, when se muestra la clave, then hay un QR \`role="img"\` de 176×176 px con fondo blanco en claro y oscuro; decodificado con un lector de prueba (por ejemplo \`BarcodeDetector\` de Chromium o un decodificador en la prueba), su contenido es igual a \`otpauthUri\`; el DOM no tiene atributos \`style\`.
- **026 AC-02** (FR-003, 004): Given la misma pantalla, when se inspecciona, then aparece la guía de tres pasos y la clave Base32 agrupada con "Copiar clave"; al pulsarla, el portapapeles contiene la clave sin espacios y se anuncia "Clave copiada."
- **026 AC-03** (FR-005): Given la misma pantalla, when se inspecciona, then no hay ningún \`<a>\` con \`href\` \`otpauth:\` y la URI no aparece fuera del bloque de configuración manual (según D-2).
- **026 AC-04** (FR-007): Given 375×812, when se muestra el QR, then \`document.documentElement.scrollWidth <= clientWidth\`.
- **026 AC-05** (FR-008, 011): Given "Nuevo secreto" con Nombre \`personal acces token\`, when se envía, then el input Nombre tiene \`aria-invalid="true"\` y borde de error, debajo aparece "Usa solo minúsculas, números, guiones (-) o guiones bajos (_), sin espacios." enlazado por \`aria-describedby\`, y el foco está en Nombre.
- **026 AC-06** (FR-010): Given cada formulario F1-F9 recién abierto, when se inspeccionan los campos con formato, then cada uno muestra su ayuda en español bajo el control antes de cualquier envío.
- **026 AC-07** (FR-009, 012): Given cada formulario F1-F9 y X1 con dos campos inválidos, when se envía, then ambos campos tienen \`aria-invalid="true"\` y su mensaje propio debajo, y el foco está en el primero en orden del formulario.
- **026 AC-08** (FR-013): Given una respuesta 422 simulada con \`errors: [{ path: "name", ... }]\` en "Nuevo secreto", when se envía, then Nombre queda marcado con su mensaje, el modal sigue abierto con los valores y no aparece un mensaje general.
- **026 AC-09** (FR-014): Given un error de servidor sin campos marcados, when se muestra, then no aparece "Revisa los campos marcados."; given dos campos marcados, then el resumen puede aparecer solo según D-3.
- **026 AC-10** (FR-015): Given Nombre marcado con error, when se corrige a \`github-pat\`, then \`aria-invalid\` y el mensaje desaparecen sin volver a enviar.
- **026 AC-11** (FR-017, 018, 020): Given un repositorio privado sin secreto cuyo clon falla por autenticación, when se escanea, then la respuesta trae \`diagnostics.code = "repo_auth_required"\`; pruebas de API cubren además \`git_auth_failed\`, \`branch_not_found\`, \`repository_not_found\`, \`git_host_unreachable\`, \`clone_timeout\` y \`git_host_not_allowed\`, y ninguna respuesta ni registro contiene salida de git, tokens ni rutas.
- **026 AC-12** (FR-021, 022): Given la tabla Repositorios, when carga, then cada fila indica "Asignado" o "Sin secreto"; given "Nuevo repositorio", when se elige un secreto del cliente y se registra, then la petición incluye ese \`secretRefId\`.
- **026 AC-13** (FR-023): Given un repositorio sin secreto y un usuario con \`repositorios:editar\`, when usa "Editar repositorio", elige un secreto y guarda, then \`PATCH /api/v1/repositories/:id\` envía \`secretRefId\` y la fila pasa a "Asignado"; sin el permiso, la acción no existe.
- **026 AC-14** (FR-025): Given la web servida por \`deploy/web-server.mjs\` en \`:8080\` con \`API_UPSTREAM\` en otro puerto y \`CORS_ORIGIN\` vacío, when se hace login con credenciales válidas, then la respuesta no es 403 por origen.
- **026 AC-15** (FR-026): Given un \`POST /api/v1/auth/login\` con \`Origin\` no permitido, when la API responde 403, then el cuerpo trae el código \`origin_rejected\` (según D-8) y no contiene el valor de \`Origin\` ni de \`Host\`.
- **026 AC-16** (FR-027, 028): Given el login, when la API responde 401, then aparece "Correo o contraseña incorrectos."; when responde 403 \`origin_rejected\`, then aparece el aviso de configuración y no el de credenciales, y ningún campo queda \`aria-invalid\` por eso; when hay error de red o 5xx, then aparece el mensaje de conexión.
- **026 AC-17** (FR-029): Given el repositorio, when se lee \`README.md\`, then existe la sección de \`deploy/web-server.mjs\` en local con \`API_UPSTREAM\` y \`CORS_ORIGIN\`.
- **026 AC-18** (FR-031, 041): Given las tablas Secretos, Clientes, Conexiones y Reglas, when cargan, then no existe ningún botón con nombre "Acciones para …" que abra menú ni texto "..."; cada fila muestra un botón por acción permitida; una fila sin acciones permitidas no muestra botones.
- **026 AC-19** (FR-032, 039): Given cada tabla con acciones a 1280, 1440 y 375 px, when se miden, then cada botón mide ≥ 32×32 px, la separación es 4 px, cada fila mide 40 px y la página no tiene desborde horizontal.
- **026 AC-20** (FR-034, 035): Given un botón de acción, when recibe el mouse o el foco por teclado, then aparece un tooltip visible con el nombre de la acción, no recortado por la tabla; Escape lo oculta y el foco sigue en el botón; el botón tiene \`aria-label\` "{Acción} {nombre}".
- **026 AC-21** (FR-036, 037): Given Secretos, when se recorre con Tab, then el foco pasa por Rotar, Probar conexión y Revocar en ese orden; Revocar abre el \`ConfirmDialog\` y al cancelar el foco vuelve al ícono Revocar; Rotar abre su modal y al cerrar el foco vuelve al ícono Rotar.
- **026 AC-22** (FR-038): Given "Probar conexión" con respuesta simulada de 800 ms, when se pulsa, then el botón muestra el indicador de carga, queda \`aria-busy="true"\` y dos clics producen una sola petición.
- **026 AC-23** (FR-042, 043, 045, 047): Given un escaneo fallido, when termina, then se abre un \`[role="alertdialog"]\` de hasta 400 px con título, causa en español y código técnico; la celda Acciones de esa fila no contiene texto de error y la fila mide 40 px. Lo mismo para prueba de conexión fallida, revocar bloqueado y eliminar conexión bloqueado.
- **026 AC-24** (FR-044): Given la alerta abierta, when se abre, then el foco está dentro; Escape la cierra y el foco vuelve al botón de la acción.
- **026 AC-25** (FR-046): Given un escaneo exitoso, when termina, then el resultado aparece según D-11 y la fila mide 40 px.
- **026 AC-26** (FR-048): Given un fallo \`repo_auth_required\` y permiso \`repositorios:editar\`, when se abre la alerta, then ofrece "Asignar secreto", que abre "Editar repositorio" de ese repositorio.
- **026 AC-27** (FR-049): Given un error de carga de lista, when ocurre, then sigue mostrándose con \`ProblemMessage\`, sin alerta modal.
- **026 AC-28** (FR-051): Given la app servida por \`deploy/web-server.mjs\` con la CSP estricta, when se recorren enrolamiento TOTP con QR, un modal con errores por campo, tooltips y la alerta de resultado, then hay 0 eventos \`securitypolicyviolation\`.
- **026 AC-29** (FR-052): Given el repositorio, when corre \`pnpm lint\` y los gates, then pasan sin cambios de umbrales y sin dependencias nuevas (salvo aprobación de D-1/D-5).
- **026 AC-30** (accesibilidad): Given cada pantalla tocada, en claro y oscuro, a 1440 y 375 px, when corre axe (wcag2a, wcag2aa, wcag22aa), then 0 violaciones.
- **026 AC-31** (baselines): Given la suite visual, when corre sin \`--update-snapshots\`, then solo difieren las baselines listadas en "Baselines visuales que cambian", y ninguna se regenera sin aprobación explícita de Javier.

## Textos (es-CL)

| Clave propuesta | Texto |
| --- | --- |
| \`auth.mfa.steps.1\` | Abre tu app autenticadora (por ejemplo, Google Authenticator, Microsoft Authenticator o 1Password). |
| \`auth.mfa.steps.2\` | Elige agregar una cuenta y escanea este código QR. |
| \`auth.mfa.steps.3\` | Escribe abajo el código de 6 dígitos que muestra la app. |
| \`auth.mfa.qrAlt\` | Código QR para configurar la app autenticadora |
| \`auth.mfa.copySecret\` / \`auth.mfa.copied\` / \`auth.mfa.copyFailed\` | Copiar clave / Clave copiada. / No se pudo copiar la clave. |
| \`auth.mfa.manualSummary\` | ¿No puedes escanear? Configuración manual |
| \`auth.originRejected\` | El servidor rechazó la solicitud por su origen. Si administras esta instalación, revisa la configuración del proxy o de CORS_ORIGIN. |
| \`auth.connectionError\` | No se pudo conectar con el servidor. Intenta de nuevo. |
| \`auth.tooMany\` | Demasiados intentos. Espera un momento. |
| \`vault.hint.name\` | Solo minúsculas, números, guiones (-) o guiones bajos (_), sin espacios. Por ejemplo: github-pat. |
| \`clients.hint.slug\` | Solo minúsculas, números, guiones (-) o guiones bajos (_), sin espacios. Entre 2 y 64 caracteres. |
| \`validation.required\` | Completa este campo. |
| \`validation.secretName\` | Usa solo minúsculas, números, guiones (-) o guiones bajos (_), sin espacios. |
| \`repos.fields.secret\` | Secreto |
| \`repos.secret.assigned\` / \`repos.secret.none\` | Asignado / Sin secreto |
| \`repos.fields.secretRef\` | Secreto para clonar (opcional) |
| \`repos.secretRef.public\` | Sin secreto (repositorio público) |
| \`repos.actions.edit\` | Editar repositorio |
| \`scan.failed.title\` | No se pudo escanear {repository} |
| \`scan.error.repo_auth_required\` | El repositorio parece privado y no tiene un secreto asignado. Asigna un secreto con acceso de lectura e intenta de nuevo. |
| \`scan.error.git_auth_failed\` | El servidor Git rechazó el secreto asignado. Puede estar vencido, revocado o sin permiso de lectura. |
| \`scan.error.repository_not_found\` | No se encontró el repositorio. Revisa la URL o si el secreto asignado tiene acceso. |
| \`scan.error.branch_not_found\` | La rama {branch} no existe en el repositorio. |
| \`scan.error.git_host_unreachable\` | No se pudo conectar con el servidor Git. Revisa la URL o intenta más tarde. |
| \`scan.error.clone_timeout\` | El servidor Git tardó demasiado en responder. Intenta de nuevo. |
| \`scan.error.git_host_not_allowed\` | La URL apunta a un host que no está permitido para escaneos. |
| \`scan.error.secret_unavailable\` | El secreto asignado no está disponible o fue revocado. |
| \`scan.error.secret_host_mismatch\` | El secreto asignado no corresponde al host del repositorio. |
| \`scan.error.clone_failed\` | No se pudo clonar el repositorio y no se identificó la causa. Revisa la URL y la rama. |
| \`scan.error.file_limit_exceeded\` / \`byte_limit_exceeded\` | El repositorio supera el límite de archivos / tamaño permitido para el escaneo. |
| \`scan.succeeded.toast\` | Escaneo completo: {files} archivos, {endpoints} endpoints y {tools} herramientas MCP. |
| \`actionResult.close\` / \`actionResult.retry\` / \`actionResult.assignSecret\` / \`actionResult.detail\` | Cerrar / Reintentar / Asignar secreto / Detalle técnico |
| \`rowActions.group\` | Acciones para {name} |
| \`rowActions.item\` | {action} {name} |

## Desviaciones de 019/021/022 (requieren aprobación explícita de Javier)

- **DV-1 (021, módulo de íconos)**: \`apps/web/src/icons/index.ts\` dice que "the label always stays visible". Los botones de solo ícono de FR-031 rompen esa regla: la etiqueta pasa al tooltip y al \`aria-label\`. Se pide aprobar esta excepción solo para acciones de fila.
- **DV-2 (019 FR-005 y AC-05)**: el menú "..." por fila se reemplaza por íconos directos. 019 AC-05 y las pruebas que abren \`menuitem\` se reescriben.
- **DV-3 (022 AC-05, AC-17)**: el retorno de foco al cerrar "Nuevo producto" y "Rotar" pasa del botón "..." o del ítem de menú al botón de ícono de esa acción.
- **DV-4 (022, fuera de alcance "cambios de validaciones")**: 026 cambia cómo se presentan los errores de validación (no las reglas).

## Dependencias (decide Javier)

- QR: default sin dependencia nueva (D-1).
- Tooltip: default sin dependencia nueva (D-5). \`@radix-ui/react-tooltip\` sería una dependencia nueva (Radix ya está presente con dialog, dropdown-menu, select, toast y label, pero \`react-tooltip\` no).

## Baselines visuales que cambian

**Solo Javier aprueba baselines.** La aprobación de otro agente no la reemplaza. No se regenera ninguna sin su aprobación explícita.

| Archivo (\`apps/web/e2e/visual/…-snapshots/\`) | Qué muestra | Impacto previsto |
| --- | --- | --- |
| \`patterns.spec.ts-snapshots/table-light-linux.png\` | Bóveda con 3 filas y botones "..." | **Cambia** (íconos en lugar de "...") |
| \`shell.spec.ts-snapshots/shell-light-linux.png\` | Bóveda vacía | Sin cambio previsto (no hay filas) |
| \`shell.spec.ts-snapshots/shell-dark-linux.png\` | Bóveda vacía, oscuro | Sin cambio previsto |
| \`depth.spec.ts-snapshots/toast-light-linux.png\` | Clientes con toast; la fila de Enaex tiene "..." | **Cambia** |
| \`form-dialog.spec.ts-snapshots/form-dialog-light-linux.png\` | Nuevo cliente sobre Clientes; la fila de Enaex tiene "..." | **Cambia** |
| \`form-dialog.spec.ts-snapshots/form-dialog-scroll-dark-linux.png\` | Nueva propuesta sobre Fábrica MCP ("Ver" con texto) | Cambia solo si D-4 pasa "Ver" a ícono |
| \`form-dialog.spec.ts-snapshots/form-dialog-mobile-light-linux.png\` | Nueva propuesta a 375 px | Cambia solo si D-4 pasa "Ver" a ícono y la lista asoma tras la hoja |
| \`layout.spec.ts-snapshots/login-light-linux.png\` | Login sin errores | Sin cambio (los avisos nuevos solo aparecen tras un error) |
| \`layout.spec.ts-snapshots/mcp-tools-empty-light-linux.png\`, \`activity-mobile-dark-linux.png\` | Sin acciones de fila "..." | Sin cambio previsto; "Sincronizar" solo si hay servidores y D-4 aplica (esta baseline está vacía) |
| \`depth.spec.ts-snapshots/empty-state-light-linux.png\`, \`activity-avatars-dark-linux.png\`, \`patterns.spec.ts-snapshots/approvals-master-detail-dark-linux.png\`, \`shell.spec.ts-snapshots/home-dashboard-light-linux.png\`, \`home-card.spec.ts-snapshots/home-card-linux.png\` | Sin acciones de fila | Sin cambio previsto |

Baselines nuevas propuestas (opcionales, D-12): \`row-actions-icons-dark-linux.png\` (Secretos en oscuro con tooltip visible por foco), \`action-result-dialog-light-linux.png\` (fallo de escaneo \`repo_auth_required\`), \`mfa-qr-light-linux.png\` (enrolamiento con QR), \`form-field-error-light-linux.png\` (Nuevo secreto con Nombre marcado).

## Pruebas afectadas (se reescriben en la implementación)

- E2E que abren el menú: \`patterns-tables.spec.ts\`, \`patterns-forms.spec.ts\`, \`form-dialog-fixtures.ts\`, \`form-dialog.spec.ts\`, \`form-dialog-lifecycle.spec.ts\`, \`toast.spec.ts\`, \`depth-surfaces.spec.ts\`, \`csp/csp-nonce.spec.ts\`, \`csp/csp-views.spec.ts\`. Pasan de \`getByRole("menuitem", { name })\` a \`getByRole("button", { name: "{Acción} {nombre}" })\`.
- Componentes: \`row-actions.test.tsx\`, \`vault-page.test.tsx\`, \`confirm-action.test.tsx\`, \`clients-page.test.tsx\`, \`integration-tables.test.tsx\`, \`secret-form.test.tsx\`, \`login-page.test.tsx\`, \`mfa-enrollment-page.test.tsx\`.
- API: \`repo-scanner.spec.ts\`, \`guards.spec.ts\`, pruebas de \`deploy/web-server.mjs\` (\`web-server-csp.spec.ts\`, \`proxy.spec.ts\`).
- \`api-snapshots\` solo si D-8 agrega un campo al problem details o si cambian los códigos del escáner y hay snapshot de ese contrato.

## Fuera de alcance

- Cambiar las reglas de validación de los contratos (solo cambia cómo se muestran).
- Recuperación de TOTP, códigos de respaldo o cambiar de app autenticadora.
- Edición de repositorios más allá del secreto (URL, ramas, rutas), salvo que Javier lo pida.
- Menú de exportar de Actividad.
- Rediseño de toasts o de \`ConfirmDialog\`.
- Cambiar el mecanismo CSRF o pasar a tokens.

## Criterios de éxito *(obligatorio)*

- Un administrador activa TOTP escaneando el QR, sin leer la URI.
- Un error de formulario siempre señala el campo y dice cómo corregirlo.
- Un escaneo fallido dice la causa y ofrece cómo resolverla, fuera de la tabla.
- Un 403 por origen en el login no se confunde con una contraseña incorrecta, y la instalación local same-origin funciona sin \`CORS_ORIGIN\`.
- Las acciones de fila se ven y se usan en un clic, con nombre accesible y tooltip, y ninguna fila supera 40 px por un mensaje.

## Riesgos

- **R1 QR propio**: un codificador QR mal implementado genera códigos ilegibles. Mitigación: AC-01 decodifica el QR en la prueba; vectores conocidos.
- **R2 Clasificación por salida de git**: los mensajes de git pueden variar entre versiones o servidores. Mitigación: patrones conservadores y \`clone_failed\` como último recurso.
- **R3 Tooltip recortado o mal ubicado**: el portal y el cálculo de posición deben respetar bordes de pantalla y scroll. Mitigación: prueba a 375 px y con la tabla desplazada.
- **R4 Reenviar \`Host\`**: detrás de un proxy real, \`Host\` debe ser el público. Es lo que ya espera \`CsrfGuard\`; se documenta.
- **R5 Ancho de la columna Acciones**: hasta 4 íconos (Secretos con Editar no aplica; Repositorios con Escanear + Editar) ocupan ~140 px. Revisar a 375 px.
- **R6 Muchos diálogos**: alerta de resultado, ConfirmDialog y FormDialog pueden encadenarse ("Asignar secreto"). Mitigación: la alerta se cierra antes de abrir el modal y el foco queda definido.

## Supuestos

- El enrolamiento TOTP sigue siendo una tarjeta centrada fuera del shell, como hoy.
- Los permisos actuales bastan: \`repositorios:editar\` ya existe.
- Javier quiere los íconos también a 375 px (D-9).

## Decisiones del owner (aprobadas 2026-12-23)

Javier Gómez aprobó el 2026-12-23 (vía Haru) **todos los defaults recomendados (`D-1(a)`..`D-13(a)`)**: 0 dependencias nuevas (QR SVG propio en TypeScript y tooltip propio con portal y CSSOM sin atributo de estilo inline), `Escanear`/`Sincronizar`/`Ver` como botones de ícono, selector de secreto al crear + acción «Editar repositorio», reenvío de `Host` en `deploy/web-server.mjs`, campo opcional `code` en problem details para 403 de origen/CSRF, ayuda de formato permanente y 4 baselines nuevas sujetas a aprobación visual final en el PC de Javier.

| Id | Decisión | Opciones | Default recomendado |
| --- | --- | --- | --- |
| **D-1** | Cómo generar el QR | (a) codificador QR propio en TypeScript (modo byte, corrección M, versiones 1-10), render \`<svg>\` con un \`<path>\`, 0 dependencias; (b) librería \`qrcode-generator\` o \`qrcode\` (dependencia nueva) | (a). Sin dependencias nuevas, compatible con la CSP y verificable decodificando (AC-01). (b) solo si Javier prefiere una librería mantenida. |
| **D-2** | URI \`otpauth://\` | (a) ocultarla en "¿No puedes escanear? Configuración manual" (\`<details>\`), no clicable y copiable; (b) quitarla del todo y dejar solo la clave Base32 | (a). |
| **D-3** | Resumen "Revisa los campos marcados." | (a) eliminarlo: cada campo tiene su mensaje; (b) mostrarlo solo con 2 o más campos marcados, sobre el pie | (a). Menos texto repetido; el foco ya lleva al primer error. |
| **D-4** | Acciones de texto en filas (Escanear, Sincronizar, Ver) | (a) pasarlas a ícono con tooltip, por consistencia; (b) dejarlas como botones de texto | (a). |
| **D-5** | Tooltip bajo la CSP de 023 | (a) componente propio: portal a \`body\`, posición \`fixed\` por CSSOM, sin estilos inline, 0 dependencias; (b) \`@radix-ui/react-tooltip\` (dependencia nueva; usa Popper, que aplica estilos por CSSOM y según 023 no lo bloquea la CSP, pero suma peso); (c) solo \`title\` nativo + \`aria-label\` (sin tooltip visible por teclado ni estilo propio) | (a). Cumple CSP, teclado y estilo Linear sin dependencias. |
| **D-6** | Asignar secreto a un repositorio | (a) selector de secreto en "Nuevo repositorio" + acción "Editar repositorio" para cambiarlo; (b) solo selector al crear; (c) ninguno, solo el mensaje | (a). Hoy no hay forma de asignarlo desde la UI, y los repositorios ya creados quedarían sin arreglo. |
| **D-7** | \`Host\` en \`deploy/web-server.mjs\` | (a) reenviar el \`Host\` original, como Vite; (b) no tocar el proxy y exigir \`CORS_ORIGIN\` con documentación | (a) más la documentación de FR-029. |
| **D-8** | Cómo informa la API el 403 de origen/CSRF | (a) campo nuevo opcional \`code\` en problem details (\`origin_rejected\`, \`csrf_rejected\`); (b) usar \`detail\` con ese código; (c) cabecera propia | (a). Explícito y aditivo; cambia el contrato problem y quizás \`api-snapshots\`. |
| **D-9** | Acciones a 375 px | (a) íconos directos también en móvil; (b) volver al menú "..." bajo 768 px | (a). |
| **D-10** | Énfasis de acciones destructivas | (a) neutras en reposo, rojo suave solo en hover/foco; (b) rojas siempre | (a). Evita una columna llena de rojo (Refactoring UI: acentos con moderación). |
| **D-11** | Éxito de escaneo y de prueba de conexión | (a) toast; (b) \`ActionResultDialog\` de éxito | (a). Un éxito no necesita interrumpir. |
| **D-12** | Baselines nuevas | (a) agregar las 4 propuestas; (b) ninguna nueva | (a), sujetas a aprobación de Javier. |
| **D-13** | Ayuda de formato | (a) ayuda permanente bajo los campos con formato; (b) solo al fallar | (a). Previene el error (Nielsen 5). |

## Desviaciones justificadas

Aprobadas explícitamente por Javier Gómez el 2026-12-23 (vía Haru):

- **DV-1**: aprobada la excepción a la regla de `apps/web/src/icons/index.ts` solo para acciones de fila (la etiqueta pasa al tooltip y al `aria-label`).
- **DV-2**: aprobada la sustitución del menú `...` de 019 FR-005/AC-05 por íconos directos con tooltip y la reescritura de las pruebas que abrían `menuitem`.
- **DV-3**: aprobado el retorno de foco de 022 AC-05/AC-17 hacia el botón de ícono de la acción correspondiente.
- **DV-4**: aprobado el cambio en la presentación de errores de validación por campo respecto al fuera de alcance de 022 (sin alterar reglas de contrato).
