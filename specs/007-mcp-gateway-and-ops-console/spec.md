# Feature Specification: Unified MCP Gateway, Tool Registry & Governance Operations Console

**Feature Branch**: `007-mcp-gateway-and-ops-console`

**Created**: 2026-12-08

**Status**: Draft

**Input**: User description: "Definir el MCP Gateway y Tool Registry unificado de AgentLab (descubrimiento controlado de servidores MCP, allowlist explícita, abstracción común entre MCP/REST/adaptadores internos y cuotas centralizadas por agente, usuario y tenant), una consola operativa mínima para aprobación humana de herramientas, revisión de manuales en cuarentena/OCR y visor forense de trazas por trace_id, más empaquetado de despliegue y exportación de observabilidad/alertas SIEM."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - MCP Gateway y Tool Registry unificado con descubrimiento controlado y allowlist (Priority: P1)

Como arquitecto de plataforma y responsable de seguridad, quiero un Gateway MCP y un Registro de Capacidades unificado donde cada agente consuma conocimiento y herramientas operacionales mediante un único catálogo estable —sin saber si detrás hay un servidor Knowledge MCP, un servidor Operational MCP, un servicio REST o un adaptador interno— y donde únicamente los servidores y herramientas explícitamente incluidos en la lista permitida (*allowlist*) puedan descubrirse e invocarse.

**Why this priority**: Sin un punto único de gobierno, el crecimiento de servidores MCP y conectores genera duplicación de políticas, servidores no autorizados (*shadow MCP*) y acoplamiento directo de los agentes al transporte.

**Independent Test**: Registrar dos servidores MCP (conocimiento y operaciones) y un adaptador REST en el Gateway; intentar descubrir e invocar una herramienta permitida, una herramienta de un servidor no listado en allowlist y una herramienta deshabilitada; verificar que el agente consume las tres fuentes permitidas a través de la misma interfaz mientras el servidor no autorizado y la herramienta deshabilitada se rechazan por defecto con registro auditable.

**Acceptance Scenarios**:

1. **Given** un agente autorizado que solicita su catálogo de capacidades para un cliente y producto determinados, **When** consulta el Gateway MCP unificado, **Then** recibe únicamente el subconjunto de herramientas activas y aprobadas cuya política coincide con su identidad, rol, cliente y producto, independientemente de si el respaldo es MCP, REST o interno.
2. **Given** un servidor MCP externo o una nueva herramienta publicada que no ha sido aprobada explícitamente en la allowlist del Gateway, **When** un agente intenta descubrirla o invocarla, **Then** el Gateway la bloquea antes de abrir conexión saliente y registra el intento en auditoría.

---

### User Story 2 - Cuotas, presupuestos, timeouts y circuit breakers centralizados por agente, usuario y tenant (Priority: P1)

Como responsable de operación y costos, quiero aplicar límites centralizados de tasa, concurrencia, costo estimado, tiempo de respuesta y *circuit breakers* en el Gateway MCP diferenciados por agente, usuario final y cliente (*tenant*), evitando que un usuario ruidoso, un bucle de agente o un servicio aguas abajo degradado afecte a otros clientes o dispare costos imprevistos.

**Why this priority**: En entornos multi-tenant, un pico de consumo o una caída parcial de un servidor aguas abajo sin cuotas centralizadas degrada a toda la plataforma y rompe el presupuesto operativo.

**Independent Test**: Configurar cuotas distintas para el cliente A y el cliente B en el Gateway; saturar las solicitudes del cliente A y provocar fallos repetidos en uno de los servidores registrados; verificar que el cliente A recibe rechazo semántico de cuota excedida sin afectar la latencia ni disponibilidad del cliente B, y que el *circuit breaker* del servidor degradado aísla el fallo manteniendo operativas el resto de capacidades.

**Acceptance Scenarios**:

1. **Given** un usuario o tenant que supera su límite configurado de invocaciones por minuto o su presupuesto diario de llamadas/tokens, **When** realiza una nueva solicitud a través del Gateway, **Then** el Gateway rechaza la petición con un error claro de cuota excedida y tiempo sugerido de reintento sin consumir recursos aguas abajo ni afectar a otros tenants.
2. **Given** un servidor MCP o conector registrado que acumula fallos consecutivos o timeouts por encima del umbral configurado, **When** se abre su *circuit breaker* en el Gateway, **Then** las llamadas hacia ese destino fallan rápido informando indisponibilidad de esa fuente específica, permitiendo que el Agente de Soporte degrade de forma transparente mientras los demás destinos siguen funcionando normalmente.

---

### User Story 3 - Consola operativa de gobierno para aprobaciones de herramientas y gestión de cuarentena documental (Priority: P1)

Como operador y propietario de documentación/seguridad, quiero contar con una interfaz operativa unificada (API administrativa + consola web mínima) que centralice las colas de revisión humana: (1) propuestas de nuevas herramientas pendientes de aprobación o revocación, (2) manuales marcados como sospechosos (`quarantined_suspicious`) o ilegibles (`failed_unreadable`) que requieren decisión del propietario, y (3) estado de versiones publicadas y retiradas, aplicando estricta separación de roles y confirmación auditable en cada acción.

**Why this priority**: Los flujos de publicación gobernada (`003`/`004`) y cuarentena de manuales (`005`) requieren intervención humana real; sin una consola mínima clara, los operadores dependen de llamadas manuales propensas a error y los incidentes tardan en resolverse.

**Independent Test**: Autenticar en la consola a un operador y a un usuario final; verificar que el usuario final recibe acceso denegado; que el operador visualiza las colas pendientes (una propuesta de herramienta, un manual en cuarentena con sus hallazgos de seguridad y un manual rechazado como `failed_unreadable`), aprueba o rechaza la propuesta con justificación obligatoria, retira una versión obsoleta y comprueba que cada decisión queda registrada en auditoría con su identidad y `trace_id`.

**Acceptance Scenarios**:

1. **Given** una propuesta de herramienta pendiente de revisión humana y un manual bloqueado en `quarantined_suspicious`, **When** un operador autorizado accede a la consola operativa, **Then** visualiza los metadatos de proveniencia, el reporte de validación/seguridad y los hallazgos detectados (sin ejecutar ni renderizar contenido no confiable como código activo) y puede aprobar, rechazar, liberar tras saneamiento o retirar la versión registrando motivo obligatorio.
2. **Given** un administrador de cliente A autenticado en la consola operativa, **When** consulta las colas de documentación, aprobaciones o previsualizaciones de operaciones asistidas, **Then** visualiza y gestiona exclusivamente los elementos pertenecientes al cliente A, sin acceso a colas ni metadatos de otros clientes.

---

### User Story 4 - Visor forense correlacionado por `trace_id` y trazabilidad de extremo a extremo (Priority: P1)

Como auditor u operador de soporte, quiero buscar cualquier interacción o incidente por su `trace_id` (o por rango temporal, cliente, producto, actor y resultado) desde la consola operativa y reconstruir la línea de tiempo unificada a través del Agente de Soporte, el Gateway MCP, Knowledge MCP, el Runtime Operacional y las Operaciones Asistidas —mostrando fuentes citadas, decisiones de política, latencia, costo estimado y errores— con redacción garantizada de secretos y datos personales sensibles.

**Why this priority**: Cuando un usuario reporta una respuesta incorrecta o un bloqueo de permiso, el equipo de soporte necesita reconstruir toda la cadena de ejecución en segundos sin acceder a múltiples bases de datos ni exponer credenciales.

**Independent Test**: Ejecutar una consulta híbrida de soporte y una operación asistida confirmada con `trace_id` conocidos; consultar la vista forense como operador, como administrador del mismo cliente y como administrador de otro cliente; comprobar que se reconstruye la línea de tiempo completa y correlacionada con cero secretos o PII sin redactar, y que el administrador externo recibe cero eventos.

**Acceptance Scenarios**:

1. **Given** un `trace_id` correspondiente a una conversación que consultó Knowledge MCP e invocó una herramienta operacional, **When** un operador consulta la vista forense, **Then** obtiene la secuencia cronológica unificada con identidad del llamante, rol efectivo, documentos/versiones citados, herramientas invocadas, latencia por salto, costo estimado y cualquier anomalía de seguridad registrada.
2. **Given** un intento de búsqueda forense por parte de un administrador de cliente A sobre un `trace_id` perteneciente al cliente B, **When** ejecuta la consulta, **Then** el sistema no devuelve registros ni confirma la existencia de la traza en el otro cliente.

---

### User Story 5 - Empaquetado operativo de despliegue, sondas de salud y exportación de observabilidad/SIEM (Priority: P2)

Como responsable de infraestructura y seguridad operativa (SecOps), quiero disponer de un empaquetado de despliegue reproducible que levante todos los planos de AgentLab respetando su separación de fronteras (Control Plane, Gateway MCP, Knowledge MCP, Operational MCP Runtime, Support Agent y Consola Operativa), exponiendo sondas estándar de salud/disponibilidad (`liveness`/`readiness`), métricas estructuradas, trazas distribuidas y reenvío de alertas de seguridad críticas hacia el SIEM corporativo.

**Why this priority**: Llevar AgentLab a un entorno de staging o producción requiere arranque reproducible, aislamiento de red entre planos y alertas automáticas ante eventos críticos (intentos de fuga entre tenants, *prompt injection* repetida, *circuit breaker* abierto o fallos de autenticación masivos).

**Independent Test**: Desplegar el stack completo mediante la definición de empaquetado local/staging; verificar que todas las sondas de disponibilidad responden listas, que las trazas y métricas se exportan con correlación por `trace_id`, y que al disparar un evento crítico de seguridad (como acceso cruzado denegado o manual en cuarentena) el exportador SIEM recibe la alerta estructurada y redactada dentro de la ventana objetivo.

**Acceptance Scenarios**:

1. **Given** el entorno desplegado con todos los planos en ejecución, **When** un servicio dependiente se detiene o supera su límite de errores, **Then** su sonda de disponibilidad (`readiness`) refleja el estado degradado, se registra la métrica correspondiente y se emite una alerta operativa sin exponer secretos en la carga de alerta.
2. **Given** un evento de alta severidad de seguridad (intento repetido de acceso cruzado entre tenants, cuarentena por *prompt injection* o fallo de verificación de firma de webhook), **When** ocurre en cualquier plano, **Then** el exportador de alertas emite un evento estructurado compatible con SIEM en menos de 30 segundos conteniendo `trace_id`, tenant, categoría de severidad y resumen redactado.

---

### Edge Cases

- Un servidor MCP previamente incluido en la allowlist es revocado por un operador mientras hay sesiones activas: el Gateway debe bloquear nuevas llamadas inmediatamente (en segundos) y registrar la revocación sin necesidad de reiniciar los agentes consumidores.
- Un manual en cuarentena contiene código malicioso de marcado o scripts embebidos al visualizarse en la consola operativa: la consola debe renderizar todo contenido de manuales, prompts y cargas de auditoría estrictamente como texto plano escapado, evitando ataques de ejecución de código en el navegador (*XSS*).
- El destino externo de exportación SIEM o métricas queda temporalmente caído: la plataforma no debe bloquear ni degradar las consultas de soporte ni perder auditoría local; debe encolar con límite acotado o registrar el fallo de exportación conservando intacta la auditoría transaccional.
- Dos operadores intentan aprobar o rechazar simultáneamente la misma propuesta de herramienta o liberar el mismo documento en cuarentena: el sistema debe garantizar consistencia transaccional de forma que solo la primera transición válida tenga efecto y la segunda reciba un aviso claro de conflicto de estado.
- Un agente intenta registrar dinámicamente un servidor MCP nuevo a través del Gateway durante una conversación de usuario final: el registro de servidores es exclusivamente administrativo y debe ser rechazado por defecto para identidades de agente consumidor.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST provide a unified MCP Gateway and Tool Registry exposing a single capability-discovery and invocation interface that abstracts Knowledge MCP servers, Operational MCP servers, REST adapters, and internal Python capabilities behind uniform input/output contracts.
- **FR-002**: The MCP Gateway MUST enforce an explicit server and tool allowlist (deny-by-default): unregistered servers, unapproved tools, and deprecated/revoked endpoints MUST be blocked before any outbound connection is attempted.
- **FR-003**: The MCP Gateway MUST propagate verified caller context (tenant, product, actor, effective role, and `trace_id`) across every hop without raw credential passthrough and MUST filter discovered capabilities strictly to the caller's authorized scope.
- **FR-004**: The MCP Gateway MUST enforce centralized, configurable rate limits, concurrency caps, token/cost budgets, per-upstream timeouts, and independent per-upstream circuit breakers scoped by agent, user, product, and tenant.
- **FR-005**: System MUST support runtime revocation or disabling of a registered MCP server or tool in the Gateway, taking effect immediately across subsequent requests without requiring consumer restarts.
- **FR-006**: System MUST expose a Governance & Operations Console (backed by role-governed administrative endpoints and a minimal web operator interface) restricted strictly to authorized `customer_admin` (tenant-scoped) and `operator` (cross-tenant governed) roles, denying `end_user` access by default.
- **FR-007**: The Operations Console MUST display actionable human-review queues for: (a) tool provisioning proposals awaiting approval/rejection/revocation, (b) manuals flagged as `quarantined_suspicious` or `failed_unreadable` with their security findings and parse-failure reasons, (c) active vs. retired document versions, and (d) pending/completed assisted operation previews and receipts.
- **FR-008**: Every administrative state change executed via the Operations Console (approve, reject, revoke, retire, release after remediation, disable server) MUST enforce optimistic concurrency control (preventing double transitions), require an explicit operator reason, and emit a correlated audit event.
- **FR-009**: The Operations Console MUST render all untrusted content (manual excerpts, security findings, user queries, and audit metadata) strictly as escaped plain text so embedded scripts or markup cannot execute in operator browsers.
- **FR-010**: System MUST provide a unified forensic trace query capability correlating audit events across Support Agent, MCP Gateway, Knowledge MCP, Operational MCP Runtime, and Assisted Operations by `trace_id` (and filterable by time range, tenant, product, actor, outcome, and security anomaly), enforcing strict tenant isolation and 100% secret/PII redaction.
- **FR-011**: System MUST provide reproducible multi-plane deployment packaging separating trust boundaries (Control Plane / Operations Console, MCP Gateway, Knowledge MCP, Operational MCP Runtime, and Support Agent) with explicit network-policy definitions and standard liveness/readiness health endpoints on every service.
- **FR-012**: System MUST export structured operational metrics (request count, error rate, p50/p95 latency, quota denials, circuit-breaker state, estimated cost), distributed trace identifiers, and structured high-severity security alerts to a pluggable observability/SIEM exporter without blocking live request paths if the external sink is unavailable.

### Key Entities

- **Registered Upstream Server**: Allowlisted capability provider entry (`server_id`, `transport_type` in `{mcp_http, rest, internal}`, `allowed_tenants`, `allowed_products`, `status` in `{active, degraded, disabled, revoked}`, timeout, and circuit-breaker policy).
- **Gateway Quota Policy**: Scoped rate, concurrency, and cost-budget ceiling keyed by `(tenant_id, product_id, agent_id, role)` with rolling enforcement counters.
- **Governance Review Item**: Unified queue item representing a pending human decision (`item_type` in `{tool_proposal, quarantined_document, unreadable_document, published_document, retired_document, assisted_operation_preview, registered_server, capability}`, `tenant_id`, `product_id`, `status`, `version_token`, `findings`, `created_at`).
- **Correlated Trace Timeline**: Chronological assembly of redacted audit events across all AgentLab planes sharing a `trace_id`, summarizing caller context, sources cited, tools executed, latency breakdown, estimated cost, and security anomalies.
- **Security Alert Event**: Structured SIEM-compatible notification (`alert_id`, `severity`, `category`, `trace_id`, `tenant_id`, `product_id`, `occurred_at`, `redacted_summary`) triggered by critical security or availability thresholds.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of capability discovery and invocation requests routed through the MCP Gateway succeed transparently across MCP, REST, and internal backends without modifying agent reasoning logic, while 100% of non-allowlisted servers or disabled tools are blocked pre-connection.
- **SC-002**: Under single-tenant quota saturation or a single-upstream outage, 100% of excess requests from the offending tenant receive deterministic quota rejections and 100% of healthy tenants and unaffected upstreams remain operational within normal latency thresholds.
- **SC-003**: Operators can review and complete an end-to-end governance decision (tool approval/revocation or quarantined-document disposition) in the Operations Console in under 2 minutes with 100% of decisions audited and 0% unauthorized access by `end_user` or cross-tenant administrators.
- **SC-004**: 100% of cross-plane support interactions can be reconstructed end-to-end by `trace_id` in the forensic viewer within 2 seconds, containing 0 unredacted secrets or restricted personal data and 0 cross-tenant trace disclosures.
- **SC-005**: 100% of embedded script/markup payloads seeded inside quarantined manuals or user messages render inertly as plain text in the Operations Console (0 script execution findings).
- **SC-006**: Revoking a server or tool in the Gateway blocks subsequent invocations within 5 seconds without service restarts.
- **SC-007**: 100% of seeded critical security anomalies (cross-tenant denial, prompt-injection quarantine, webhook signature failure, circuit-breaker open) emit structured, redacted SIEM alerts within 30 seconds while keeping live support latency unaffected when the external SIEM sink is unreachable.

## Assumptions

- Builds on the control plane (`003`), operational MCP runtime (`004`), Knowledge MCP & Support Agent (`005`), and production identity/storage adapters (`006`).
- The Operations Console targets internal operators and tenant administrators (not public end users) and prioritizes clarity, safety, and auditability over complex visual customization.
- Standard observability exports follow open industry conventions (structured JSON logs/alerts, health probes, and standard metrics/trace correlation) behind pluggable exporters so deployments can connect Prometheus, OpenTelemetry collectors, or enterprise SIEM tools without vendor lock-in.

## Out of Scope for This Release

- Full public self-service customer portal for end users (end users interact via conversational channels like Slack or embedded product chat).
- Replacing enterprise ticketing, HR, or billing platforms.
- Product-specific external bridge implementation or large-scale live LLM load benchmarks (covered in `008-pilot-product-bridge-and-load-evals`).
