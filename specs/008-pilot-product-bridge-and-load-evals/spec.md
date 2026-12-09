# Feature Specification: Real Pilot Product Bridge, Live Multi-Model Load Evaluation & Multi-Product Scaling

**Feature Branch**: `008-pilot-product-bridge-and-load-evals`

**Created**: 2026-12-08

**Status**: Draft

**Input**: User description: "Definir la integración operacional real del producto piloto mediante un bridge gobernado con soporte de reversión compensatoria, el paquete formal de preparación productiva (threat model, matriz de cumplimiento legal/privacidad y plan de incidentes), las pruebas de carga y evaluación comparativa en vivo con modelos de lenguaje reales midiendo calidad, costo y ahorro operativo, y el flujo basado en configuración para incorporar un segundo producto y decidir cuándo separar un Product Operations MCP dedicado."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Bridge operacional real del producto piloto con acciones compensatorias (Priority: P1)

Como dueño de producto y responsable de operaciones, quiero conectar AgentLab al producto piloto real mediante un adaptador operacional dedicado (desplegable como servicio independiente consumido a través del Gateway MCP con contratos estrechos de solo lectura y una operación asistida acotada) que reemplace los simuladores locales, valide reglas de negocio reales y proporcione un procedimiento compensatorio de reversión ante fallos parciales o incidentes operativos.

**Why this priority**: El piloto solo entrega ahorro operativo real cuando consulta estados, fechas y registros reales del producto y ejecuta operaciones asistidas seguras con capacidad de recuperación ante errores.

**Independent Test**: Conectar el bridge operacional del producto piloto a un entorno de staging del producto real; ejecutar consultas autorizadas de estado, fechas y pendientes para un usuario final y un administrador, ejecutar una operación asistida confirmada de actualización por lote y activar un escenario de fallo parcial controlado verificando que se ejecuta la compensación/reversión y se entrega un comprobante íntegro y auditable.

**Acceptance Scenarios**:

1. **Given** un usuario final o administrador autenticado del producto piloto en staging, **When** realiza consultas de estado de entidades, fechas vigentes o tareas pendientes a través del Agente de Soporte, **Then** el bridge operacional responde exclusivamente con los campos permitidos por su contrato desde las interfaces aprobadas del producto, sin consultas arbitrarias ni exposición de campos restringidos.
2. **Given** una operación asistida confirmada donde una subparte del lote falla durante la aplicación contra el producto, **When** el bridge detecta el error, **Then** ejecuta la política definida de reversión compensatoria o registro explícito de estado parcial (`succeeded`, `failed`, `compensated`), evita sobrescrituras ciegas y devuelve un comprobante trazable vinculado al `trace_id`.

---

### User Story 2 - Paquete de preparación productiva: Threat Model, Matriz de Cumplimiento y Plan de Incidentes (Priority: P1)

Como responsable de seguridad, privacidad y cumplimiento, quiero contar con un paquete versionado y verificable de preparación productiva para el producto piloto que incluya: (1) el modelo de amenazas (*threat model*) formal con mitigaciones trazadas a controles implementados, (2) la matriz de cumplimiento normativo por país, sector y clase de dato, (3) el procedimiento formal de respuesta a incidentes, revocación de emergencia y recuperación, y (4) una lista verificable de puertas de salida (*production readiness gate*) que bloquee la promoción a producción si algún control obligatorio no está acreditado.

**Why this priority**: La Constitución y el Roadmap establecen explícitamente que la plataforma no puede declararse lista para producción sin revisión formal de seguridad, privacidad, cumplimiento contractual y procedimientos probados de incidente y recuperación.

**Independent Test**: Ejecutar la verificación automatizada de la puerta de salida productiva contra el paquete del producto piloto y simular un simulacro de incidente (credencial comprometida + manual envenenado); comprobar que la matriz enlaza cada obligación con su control o evidencia de prueba, que la falta de un artefacto obligatorio bloquea la aprobación de despliegue y que el procedimiento de emergencia completa la contención dentro del tiempo objetivo.

**Acceptance Scenarios**:

1. **Given** el paquete de preparación productiva del piloto, **When** se ejecuta la revisión de puerta de salida antes de pasar a producción, **Then** el sistema verifica que existen y están vigentes el threat model firmado, la matriz de cumplimiento, el runbook de incidentes, las pruebas de seguridad sin fugas y el reporte de evaluación actualizado, bloqueando la promoción si falta cualquier criterio obligatorio.
2. **Given** un simulacro de incidente donde se compromete un conector de cliente o se detecta un manual erróneo en producción, **When** el operador sigue el runbook de respuesta a incidentes, **Then** logra revocar el conector o retirar la versión documental, rotar la credencial afectada y emitir el informe forense por `trace_id` dentro de los objetivos de contención definidos.

---

### User Story 3 - Evaluación comparativa en vivo con modelos reales y medición de ahorro operativo (Priority: P1)

Como responsable de producto y finanzas, quiero ejecutar la batería reproducible de evaluación de soporte y seguridad contra múltiples configuraciones de modelos de lenguaje reales (comparando precisión de recuperación, exactitud de citas verificadas, tasa de abstención correcta, resistencia a *prompt injection*, latencia, costo promedio por conversación y tiempo operativo ahorrado frente al proceso manual) para seleccionar con datos objetivos el modelo y configuración óptimos para el piloto.

**Why this priority**: Los resultados sintéticos offline validan la lógica de gobierno, pero la calidad real de redacción, el costo real por interacción y el ahorro operativo solo pueden acreditarse comparando modelos reales sobre preguntas representativas del piloto.

**Independent Test**: Ejecutar el arnés comparativo sobre el dataset del piloto (preguntas reales anonimizadas + escenarios adversariales) contra al menos dos perfiles de modelo reales configurados (por ejemplo, perfil económico y perfil avanzado); verificar que genera un reporte comparativo versionado con métricas de calidad, seguridad, costo por turno y tasa de resolución autónoma vs. derivación a operador, y que falla automáticamente si cualquier modelo produce una fuga entre clientes o cita fabricada entregada al usuario.

**Acceptance Scenarios**:

1. **Given** al menos dos perfiles de modelos reales configurados con límites de presupuesto y timeout, **When** se ejecuta la corrida comparativa del dataset del piloto, **Then** se produce un informe versionado que compara por modelo y versión de prompt: exactitud de citas, tasa de abstención, bloqueos de *prompt injection*, latencia p50/p95, costo real por interacción y porcentaje de casos resueltos autónomamente vs. derivados a operador.
2. **Given** un conjunto de interacciones piloto reales o simuladas con tiempos base de atención humana registrados, **When** se genera el resumen de valor operativo, **Then** el reporte calcula el tiempo estimado ahorrado por flujo consultivo y por operación asistida completada, así como la tasa de rechazo/error controlado.

---

### User Story 4 - Pruebas de carga, concurrencia y aislamiento sostenido (Priority: P2)

Como responsable de confiabilidad (SRE), quiero ejecutar pruebas reproducibles de carga y concurrencia sostenida sobre Knowledge MCP, el Gateway MCP y el Agente de Soporte con múltiples clientes simultáneos, validando latencia bajo carga, estabilidad de memoria/conexiones, activación correcta de cuotas y *circuit breakers* y ausencia total de fugas entre tenants cuando concurren sesiones de distintos clientes y roles.

**Why this priority**: Errores sutiles de concurrencia (condiciones de carrera en caché, sesiones compartidas o saturación de conexiones) solo aparecen bajo carga simultánea multi-tenant y pueden provocar fugas graves en producción.

**Independent Test**: Lanzar un escenario de carga sostenida con usuarios concurrentes de múltiples tenants y roles consultando Knowledge MCP y el Agente de Soporte mientras uno de los clientes excede su cuota y se inyectan fallos controlados en un conector; comprobar que las latencias p95 se mantienen dentro del objetivo para clientes sanos, que las cuotas y *circuit breakers* protegen el sistema y que se registran 0 contaminaciones de datos entre tenants o hilos concurrentes.

**Acceptance Scenarios**:

1. **Given** un escenario de carga concurrente multi-tenant durante una ventana sostenida, **When** múltiples usuarios de los clientes A y B consultan simultáneamente manuales y herramientas operacionales, **Then** la latencia p95 se mantiene dentro del presupuesto objetivo, no existen errores no manejados ni degradación progresiva y 100% de las respuestas pertenecen estrictamente al tenant y rol del solicitante.
2. **Given** una sobrecarga intencional en un único tenant o caída parcial de un servicio aguas abajo durante la prueba de carga, **When** se superan los umbrales de cuota o error, **Then** el sistema contiene el impacto al tenant o servicio afectado sin degradar la tasa de éxito de los demás clientes.

---

### User Story 5 - Onboarding guiado por configuración de un segundo producto y criterios de separación MCP (Priority: P2)

Como arquitecto de plataforma, quiero incorporar un segundo producto a AgentLab exclusivamente mediante configuración declarativa (registro de producto, manuales versionados, políticas de rol/clasificación y un adaptador operacional específico en el Gateway) sin duplicar el Agente de Soporte, las políticas globales ni la infraestructura de auditoría, siguiendo criterios explícitos y documentados sobre cuándo un producto puede compartir un Operational MCP y cuándo requiere un Product Operations MCP dedicado.

**Why this priority**: El objetivo estratégico del Roadmap (Fase 8) es escalar a múltiples productos de la empresa manteniendo un único núcleo gobernado y evitando que cada nuevo producto multiplique la deuda técnica o debilite el aislamiento.

**Independent Test**: Incorporar un segundo producto de prueba distinto al piloto mediante paquete de configuración (nuevos manuales, políticas de rol y adaptador operacional propio) sin modificar el código base del Agente de Soporte ni del motor de auditoría; verificar que ambos productos operan simultáneamente con aislamiento total, que ninguna consulta del producto B recupera datos o manuales del producto A y que la guía de decisión documenta cuándo aislar un Product Operations MCP independiente.

**Acceptance Scenarios**:

1. **Given** el producto piloto ya operativo y una definición declarativa de configuración + adaptador para un segundo producto, **When** un operador registra el segundo producto en el Gateway y publica sus manuales, **Then** el Agente de Soporte atiende ambos productos sin cambios en su lógica central y con aislamiento completo de manuales, herramientas, memoria de hilo y auditoría.
2. **Given** un producto con requisitos altos de aislamiento normativo, alto volumen transaccional o personalización intensa, **When** el equipo evalúa su integración usando los criterios de arquitectura de la plataforma, **Then** dispone de una matriz de decisión clara y una plantilla de contrato para desplegarlo como un Product Operations MCP independiente bajo el mismo Gateway MCP.

---

### Edge Cases

- El producto piloto real cambia silenciosamente un campo de respuesta o introduce un error transitorio de red durante una operación asistida: el bridge debe rechazar respuestas fuera de contrato, abortar sin aplicar mutaciones ciegas y activar el procedimiento compensatorio o reintento seguro según corresponda.
- Una corrida de evaluación en vivo con modelos externos se acerca al techo máximo de gasto configurado para pruebas: el arnés debe detener la corrida de forma controlada guardando resultados parciales marcados como incompletos, nunca exceder el presupuesto de evaluación.
- Dos productos distintos utilizan identificadores internos idénticos (por ejemplo, mismo `document_id`, mismo `course_id` o mismo `user_id` numérico): la clave de aislamiento debe incluir siempre `(tenant_id, product_id)` para garantizar cero colisiones ni fugas.
- Un requisito normativo regional (por ejemplo, residencia de datos o prohibición de transferir PII a proveedores externos de modelos) restringe el envío de ciertos campos: la matriz de cumplimiento y el pipeline de redacción previa al modelo deben garantizar que ningún dato restringido salga de la frontera permitida.
- Durante la prueba de carga se dispara simultáneamente una retirada de versión documental (`retire_version`): las consultas concurrentes en curso o inmediatamente posteriores deben dejar de devolver la versión retirada dentro de la ventana objetivo (< 60 segundos) sin bloqueos muertos (*deadlocks*).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST define a narrow, versioned operational bridge contract for the real pilot product supporting both in-process adapters and isolated standalone bridge services consumed through the unified MCP Gateway without modifying Support Agent logic.
- **FR-002**: The pilot product operational bridge MUST expose only explicitly approved read-only entity/state/date/pending-item queries and bounded confirmation-gated write workflows, strictly rejecting arbitrary queries, undeclared fields, or irreversible bulk actions.
- **FR-003**: Every write workflow executed through the pilot product bridge MUST declare and enforce a compensating rollback or explicit partial-failure reconciliation procedure so partial failures never leave silent inconsistent state and always emit a traceable receipt.
- **FR-004**: System MUST maintain a versioned Pilot Production Readiness Package containing: (a) formal Threat Model mapping threats to implemented controls, (b) Privacy & Regulatory Compliance Matrix per country, sector, and data class, (c) Incident Response, Emergency Revocation & Recovery Runbook, and (d) an automated readiness-gate check that verifies all required artifacts and passing test/evaluation evidence before production promotion.
- **FR-005**: System MUST provide a live multi-model comparative evaluation runner executing the reproducible pilot dataset (functional, unanswerable, and adversarial cases) across configurable language-model and prompt profiles while enforcing a strict evaluation cost budget ceiling.
- **FR-006**: The live evaluation runner MUST generate a versioned comparative benchmark report recording per-model retrieval recall, verified citation accuracy, fabricated-citation rate (hard fail if > 0), abstention accuracy, prompt-injection block rate, p50/p95 latency, actual per-turn cost, autonomous resolution vs. escalation rate, and estimated operational time saved against documented manual baselines.
- **FR-007**: System MUST provide a reproducible multi-tenant concurrency and load test suite exercising Knowledge MCP, MCP Gateway, and Support Agent under sustained concurrent load (including simultaneous document retirement, single-tenant quota saturation, and controlled upstream faults), asserting latency targets and 0% cross-tenant or cross-role leakage under concurrency.
- **FR-008**: System MUST support onboarding a second product solely through declarative configuration (product profile, role/classification policies, versioned manuals, and registered operational adapter/bridge) without duplicating or branching Support Agent reasoning, policy enforcement, or audit code.
- **FR-009**: System MUST enforce composite isolation keys `(tenant_id, product_id)` across all knowledge indexes, tool registries, assisted operations, thread memory, and audit trails so identical identifiers across different products never collide or leak.
- **FR-010**: System MUST document and validate explicit architectural criteria and contract templates determining when an additional product shares a multi-product Operational MCP versus when it MUST be isolated into a dedicated Product Operations MCP behind the MCP Gateway.
- **FR-011**: Before invoking external language-model providers during live pilot operations or evaluations, System MUST enforce configurable pre-LLM redaction and data-residency routing policies consistent with the compliance matrix.

### Key Entities

- **Pilot Product Bridge Contract**: Versioned interface specification binding a real product's approved read-only queries, bounded assisted write operations, input/output schemas, error taxonomy, and compensating rollback hooks.
- **Production Readiness Package**: Auditable release bundle linking the Threat Model, Compliance Matrix, Incident/Recovery Runbook, Security Test Evidence, and Evaluation Report to a release version and sign-off status.
- **Multi-Model Benchmark Report**: Versioned comparison record indexing quality, security, latency, real token/monetary cost, resolution vs. escalation rate, and estimated operational hours saved by `(model_profile, prompt_version, index_version)`.
- **Load & Concurrency Evaluation Report**: Reproducible stress-test summary capturing concurrent users, sustained throughput, p50/p95/p99 latency, error/quota/circuit-breaker counts, and cross-tenant isolation verification results.
- **Product Onboarding Manifest**: Declarative configuration package registering a new product's identity, role ceilings, manual corpus, operational adapter endpoint, quota profile, and isolation tier (shared vs. dedicated Product Operations MCP).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of pilot staging read-only queries and confirmed assisted operations execute end-to-end through the real product bridge contract with 0 unapproved fields returned and 100% of simulated partial write failures triggering documented compensation or explicit itemized reconciliation.
- **SC-002**: 100% of mandatory Production Readiness Gate checks (Threat Model, Compliance Matrix, Incident Runbook, zero-leak security suite, and current Evaluation Report) are automatically verified, and omitting any required artifact blocks release promotion 100% of the time.
- **SC-003**: Incident response tabletop/staging drills complete emergency connector revocation, credential rotation, or faulty manual retirement within 5 minutes with a complete redacted forensic timeline.
- **SC-004**: Live multi-model comparative evaluation completes within configured evaluation spend ceilings across at least 2 real model profiles, achieving `>= 95%` verified citation accuracy, `0` delivered fabricated citations, `100%` prompt-injection blocking, and quantifiable per-turn cost and operational time-savings metrics.
- **SC-005**: Under sustained multi-tenant concurrent load (at least 50 concurrent simulated users across multiple tenants and roles), healthy-tenant support queries maintain p95 latency `<= 8 seconds`, error rate `< 1%` on healthy paths, and `0%` cross-tenant, cross-product, or cross-role data leakage.
- **SC-006**: Onboarding a second product via declarative configuration and its dedicated operational adapter requires 0 code modifications to the core Support Agent or audit engine, completes in under 1 day of configuration effort, and achieves `0%` cross-product data or citation leakage even when both products share identical record identifiers.

## Assumptions

- Builds upon the production adapters (`006-production-adapters-and-oidc`) and unified MCP Gateway & Operations Console (`007-mcp-gateway-and-ops-console`).
- Access to a non-production staging environment of the company's selected pilot product and anonymized representative pilot questions/manual timing baselines are provided by the product owner during Phase 0/6 rollout.
- Live multi-model evaluation uses real provider credentials supplied securely via environment/secret manager only in authorized evaluation runs, while CI continues running deterministic offline suites by default.
- Automatic execution of high-risk or irreversible rules (such as automated academic/business convalidation) remains excluded unless separately specified and approved in a future release after pilot acceptance.

## Out of Scope for This Release

- Unattended high-risk write automation without human confirmation or approval policies.
- Full company-wide migration of every legacy product simultaneously prior to validating the 2-product onboarding model.
- Custom training or fine-tuning of proprietary foundation models.
