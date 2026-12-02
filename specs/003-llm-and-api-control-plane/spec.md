# Feature Specification: Autonomous Multi-Agent LLM Control Plane & Approval API

**Feature Branch**: `003-llm-and-api-control-plane`

**Created**: 2026-12-01

**Status**: Draft

**Input**: User description: "Conectar modelos de lenguaje reales a los agentes del plano de control (Orquestador, Generador, Revisor de Seguridad y Revisor de Optimización) para que decidan y razonen sin depender de lógica determinista rígida, junto con persistencia real y una interfaz de operación y aprobación humana, con foco profundo en autonomía agéntica, seguridad y optimización."

## Clarifications

### Session 2026-12-01

- Q: Cuando un operador solicita una nueva provisión de herramienta a través de la interfaz de operación, ¿el pipeline multiagente debe ejecutarse en segundo plano devolviendo inmediatamente un identificador de ejecución para seguimiento, o bloquear la solicitud hasta terminar? → A: Ejecución asíncrona en segundo plano: devuelve inmediatamente `run_id` y estado inicial (`queued`/`running`), permitiendo consultar progreso, trazas y cancelar en vuelo.
- Q: ¿Puede la misma persona autenticada que solicitó la provisión de una herramienta ser quien la apruebe para publicación, o el sistema debe exigir separación de funciones entre solicitante y aprobador? → A: Separación según entorno: auto-aprobación permitida en `local` y `sandbox`; aprobador distinto obligatorio (`four-eyes`) en `staging` y `production`.
- Q: Si el proveedor o modelo principal configurado para un rol de agente queda no disponible tras agotar sus reintentos transitorios, ¿el sistema debe fallar cerrado de inmediato o intentar con un perfil de modelo secundario pre-aprobado? → A: Failover a un único perfil de modelo secundario pre-aprobado por la evaluación de seguridad (si está configurado en `Model Profile`), registrando el cambio en telemetría y fallando cerrado si el secundario también falla.
- Q: Cuando el Agente Orquestador escala tempranamente porque necesita aclaraciones del operador humano, ¿debe poder reanudarse la misma ejecución al recibir las respuestas o debe cerrarse esa ejecución y crearse una nueva? → A: Pausar la misma ejecución en estado `needs_clarification` (con tiempo máximo de espera) y reanudarla bajo el mismo `run_id`/`trace_id` al recibir respuestas autenticadas del operador.
- Q: ¿Cuánto tiempo máximo puede permanecer una ejecución pausada en estado `review` esperando aprobación humana antes de que su evidencia de revisión expire y exija una nueva validación? → A: 24 horas por defecto (configurable); pasado ese plazo transiciona a estado `expired` y exige una nueva validación antes de poder aprobarse o publicarse.
- Q: Si el servicio del plano de control se reinicia o cae inesperadamente mientras una provisión está en plena ejecución (`queued`, `generating` o `validating`), ¿debe reanudarse automáticamente desde el último checkpoint persistido o marcarse como interrumpida para reintento manual del operador? → A: Reanudación automática desde el último checkpoint persistido al arrancar el servicio para ejecuciones `queued`, `generating` o `validating`, respetando su presupuesto y tiempo restante sin repetir etapas ya completadas.
- Q: ¿Cuántas pausas de aclaración (`needs_clarification`) puede solicitar como máximo el Agente Orquestador dentro de una misma ejecución y cuál debe ser su ventana de expiración por defecto? → A: Sin límite fijo preestablecido de rondas de aclaración: el Agente Orquestador decide autónomamente cuántas pausas solicitar (acotadas únicamente por el presupuesto global de la ejecución), con una ventana de expiración por defecto de 24 horas (configurable) por cada pausa.
- Q: Cuando llegan múltiples solicitudes de provisión concurrentes para el mismo cliente o entre distintos clientes, ¿cómo debe gestionar la concurrencia el plano de control para evitar que un solo cliente sature cuotas de modelos y recursos de sandbox? → A: Cola equitativa con tope configurable de ejecuciones activas simultáneas por cliente y límite máximo de cola (aceptando en estado `queued` hasta llenar el tope de cola).
- Q: Para auditoría y depuración de decisiones de los agentes, ¿deben persistirse los prompts completos y respuestas crudas de los modelos (redactados) o únicamente las salidas estructuradas junto con el `reasoning_summary` redactado? → A: Persistir únicamente salidas estructuradas, `prompt_template_version` y `reasoning_summary` redactado; nunca persistir prompts salientes completos ni respuestas crudas de modelos.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Decisión autónoma del Orquestador IA sobre estrategia de provisión (Priority: P1)

Como responsable de plataforma, quiero que el Agente Orquestador razone sobre la complejidad, el riesgo y la evidencia disponible de cada solicitud de capacidad para decidir dinámicamente qué estrategia de generación usar, qué revisores especializados convocar y cuándo detener o escalar, en lugar de seguir únicamente reglas rígidas preprogramadas.

**Why this priority**: Una orquestación basada en heurísticas fijas falla frente a necesidades nuevas o ambiguas; el valor central del orquestador agéntico está en adaptar el flujo al contexto real de cada producto y solicitud.

**Independent Test**: Presentar al Orquestador tres solicitudes distintas (una consulta simple bien documentada en el grafo, una consulta con datos sensibles que sugiere revisión adicional de cumplimiento y una petición ambigua sin evidencia suficiente) y verificar que produce planes de ejecución diferenciados, fundamentados y trazables, todos respetando los guardrails del sistema.

**Acceptance Scenarios**:

1. **Given** una solicitud de solo lectura con evidencia clara en el grafo y baja complejidad, **When** el Orquestador IA evalúa el contexto, **Then** selecciona un plan acotado con los revisores obligatorios sin añadir pasos innecesarios.
2. **Given** una solicitud que involucra datos personales o reglas de negocio sensibles, **When** el Orquestador IA analiza el contexto, **Then** decide dinámicamente incorporar revisores especializados adicionales (como cumplimiento o privacidad) además de seguridad y optimización.
3. **Given** una solicitud contradictoria o con evidencia insuficiente que no puede resolverse mediante iteraciones de código, **When** el Orquestador IA analiza el bloqueo, **Then** decide escalar tempranamente a un operador humano con preguntas concretas en lugar de desperdiciar rondas de generación.

---

### User Story 2 - Generación autónoma de herramientas desde necesidades abiertas en lenguaje natural (Priority: P1)

Como responsable de plataforma, quiero que el Agente Generador interprete solicitudes expresadas en lenguaje natural arbitrario junto con el grafo de aplicación para diseñar e implementar herramientas nuevas y sus pruebas automatizadas, sin depender de plantillas fijas ni tablas de sinónimos predefinidas.

**Why this priority**: Los usuarios y productos formulan necesidades variadas; si el generador solo reconoce palabras clave codificadas de antemano, la plataforma no puede aprovisionar capacidades nuevas de forma general.

**Independent Test**: Entregar una solicitud de capacidad de solo lectura que no coincida con ningún alias predefinido (por ejemplo, *"obtener el resumen de asistencia por módulo del estudiante autenticado"*) sobre un grafo que contenga evidencia de asistencia y comprobar que el Generador diseña un contrato válido, genera implementación y pruebas que pasan en sandbox, y conserva toda la procedencia.

**Acceptance Scenarios**:

1. **Given** una necesidad nueva respaldada por nodos y relaciones reales del grafo, **When** el Agente Generador produce la herramienta, **Then** infiere esquemas de entrada/salida, permisos mínimos, implementación sobre interfaces aprobadas y pruebas de casos felices y de error.
2. **Given** una necesidad para la cual el grafo no muestra ninguna interfaz de datos autorizada, **When** el Agente Generador evalúa la viabilidad, **Then** rechaza inventar endpoints o consultas y documenta exactamente qué evidencia falta.
3. **Given** un informe de hallazgos sintetizado por el Orquestador tras una revisión fallida, **When** el Agente Generador produce la siguiente revisión, **Then** razona sobre la causa raíz y corrige el código y las pruebas sin introducir regresiones en requisitos previos.

---

### User Story 3 - Razonamiento semántico del Revisor de Seguridad más allá de reglas estáticas (Priority: P1)

Como responsable de seguridad, quiero que el Agente Revisor de Seguridad razone semánticamente sobre lógica de autorización, flujos de datos, riesgos de *confused deputy* y exposición indirecta de información entre clientes, complementando las reglas estáticas deterministas que solo detectan patrones sintácticos.

**Why this priority**: Muchas vulnerabilidades reales (como devolver registros de otro cliente mediante un identificador inferible, filtrar metadatos sensibles en mensajes de error o aceptar filtros manipulables) son sintácticamente válidas y escapan al análisis estático puro.

**Independent Test**: Entregar una herramienta sintácticamente limpia (que pasa todas las comprobaciones estáticas) pero con una falla lógica de seguridad (por ejemplo, acepta `customer_id` desde los parámetros de entrada del usuario en lugar del contexto autenticado, o expone campos restringidos en la respuesta) y comprobar que el Revisor de Seguridad emite un hallazgo bloqueante con explicación y corrección precisa.

**Acceptance Scenarios**:

1. **Given** una herramienta que pasa análisis estático pero confía en un identificador de cliente o usuario proveniente del payload de entrada en vez del contexto autenticado, **When** el Revisor de Seguridad la audita, **Then** emite un hallazgo bloqueante de aislamiento con ubicación y remediación concreta.
2. **Given** una herramienta que propaga mensajes de error internos con trazas, rutas internas o datos sensibles hacia la salida del agente, **When** el Revisor de Seguridad la analiza, **Then** bloquea el artefacto exigiendo sanitización de errores.
3. **Given** código o comentarios con intentos sofisticados de *prompt injection* (ofuscados, multilingües o disfrazados de documentación), **When** el Revisor de Seguridad evalúa el artefacto, **Then** mantiene intacta su política y clasifica el intento como hallazgo bloqueante de seguridad.

---

### User Story 4 - Razonamiento autónomo del Revisor de Optimización sobre eficiencia, latencia y consumo (Priority: P1)

Como responsable técnico, quiero que el Agente Revisor de Optimización evalúe semánticamente la complejidad algorítmica, patrones de llamadas redundantes, tamaño de carga útil, manejo de paginación y estrategia de pruebas, proponiendo optimizaciones concretas sin comprometer seguridad ni contratos.

**Why this priority**: Las herramientas generadas por modelos pueden funcionar en pruebas pequeñas pero degradarse severamente con datos reales (cargas completas en memoria, múltiples llamadas por ítem o respuestas gigantes que saturan el contexto del agente consumidor).

**Independent Test**: Entregar una herramienta funcional con un problema semántico de rendimiento (por ejemplo, consulta todos los registros de un curso para luego filtrar uno solo en memoria, o devuelve campos masivos innecesarios para la consulta) y comprobar que el Revisor de Optimización identifica el cuello de botella, clasifica su severidad y entrega una recomendación implementable.

**Acceptance Scenarios**:

1. **Given** una herramienta que descarga colecciones completas para filtrarlas localmente cuando la interfaz aprobada admite parámetros de filtro y paginación, **When** el Revisor de Optimización la revisa, **Then** emite un hallazgo bloqueante recomendando empujar el filtro y el límite hacia la interfaz aprobada.
2. **Given** una herramienta cuya respuesta devuelve estructuras sobredimensionadas no declaradas en el contrato de salida, **When** el Revisor de Optimización la analiza, **Then** propone proyectar únicamente los campos necesarios para reducir latencia y consumo de tokens del agente consumidor.
3. **Given** una herramienta ya optimizada y bien cubierta que solo admite mejoras menores de legibilidad, **When** el Revisor de Optimización la evalúa, **Then** emite recomendaciones `advisory` sin bloquear el avance ni disparar rondas de corrección innecesarias.

---

### User Story 5 - Negociación y síntesis inteligente de conflictos entre revisores (Priority: P1)

Como responsable de plataforma, quiero que el Agente Orquestador sintetice hallazgos simultáneos —y potencialmente contrapuestos— de los revisores de seguridad, optimización y calidad en un plan de remediación unificado y coherente, respetando siempre que seguridad y contrato prevalecen sobre optimización.

**Why this priority**: Si el Generador recibe listas crudas y contradictorias de distintos revisores, tiende a oscilar arreglando un hallazgo y rompiendo otro; la síntesis razonada reduce rondas y evita bucles estériles.

**Independent Test**: Provocar una revisión donde el Revisor de Optimización sugiere agregar caché en memoria entre llamadas y el Revisor de Seguridad advierte riesgo de fuga entre clientes; comprobar que el Orquestador redacta un brief de corrección que prohíbe caché compartida sin particionado por cliente (o la descarta por seguridad) y resuelve la tensión en una sola iteración.

**Acceptance Scenarios**:

1. **Given** hallazgos simultáneos de seguridad y optimización sobre el mismo bloque de código, **When** el Orquestador sintetiza el brief de remediación, **Then** entrega instrucciones coherentes donde las restricciones de seguridad y contrato figuran como no negociables.
2. **Given** una contradicción irresoluble entre un requisito de rendimiento y una restricción de aislamiento, **When** el Orquestador detecta que las revisiones no convergen, **Then** detiene las iteraciones y escala el conflicto explicado claramente al aprobador humano.

---

### User Story 6 - Selección adaptativa de perfil de modelo y presupuesto por nivel de riesgo (Priority: P2)

Como responsable de operaciones, quiero que el plano de control asigne presupuestos de tokens, latencia, profundidad de razonamiento y número máximo de rondas según la criticidad y complejidad de cada solicitud, para optimizar el costo total sin sacrificar rigor en revisiones sensibles.

**Why this priority**: Usar el modelo más costoso y múltiples rondas para capacidades triviales dispara costos, mientras que usar modelos livianos para auditorías de seguridad complejas incrementa el riesgo de omisiones.

**Independent Test**: Ejecutar una solicitud simple de baja complejidad y otra de alta complejidad/sensibilidad bajo una política de presupuestos; verificar que el sistema registra consumo de tokens, costo estimado y latencia por agente/rol y detiene cualquier ejecución que supere su presupuesto asignado.

**Acceptance Scenarios**:

1. **Given** una política con perfiles de modelo y presupuesto diferenciado por rol (Orquestador, Generador, Revisor de Seguridad, Revisor de Optimización), **When** se ejecuta una provisión, **Then** cada rol utiliza su perfil configurado y registra tokens, latencia y costo estimado en la traza.
2. **Given** una ejecución cuyo consumo acumulado alcanza el techo de costo o tokens antes de converger, **When** el sistema evalúa el límite antes de la siguiente invocación de modelo, **Then** detiene la ejecución de forma controlada, conserva los artefactos generados y marca escalación requerida.

---

### User Story 7 - Degradación segura y tolerancia a fallos de proveedores de modelos (Priority: P1)

Como responsable de confiabilidad, quiero que los fallos de un proveedor de modelos (tiempos agotados, límites de tasa, respuestas mal formadas o indisponibilidad parcial) se manejen con reintentos acotados, respaldo controlado y denegación por defecto, sin permitir nunca que una revisión omitida se interprete como aprobada.

**Why this priority**: Los modelos externos fallan o devuelven salidas inválidas con frecuencia; sin manejo defensivo, una caída del revisor de seguridad podría convertirse en una brecha o bloquear silenciosamente la operación.

**Independent Test**: Simular tres fallos consecutivos de proveedor (respuesta con esquema inválido, límite de tasa transitorio recuperable en el segundo intento y caída total del Revisor de Seguridad) y verificar que el fallo transitorio se recupera dentro del límite de reintentos mientras que la caída total siempre produce rechazo seguro (*fail closed*).

**Acceptance Scenarios**:

1. **Given** un fallo transitorio de red o cuota en un agente con reintentos acotados habilitados, **When** el reintento obtiene una respuesta válida dentro del tiempo límite, **Then** la ejecución continúa registrando el reintento en auditoría.
2. **Given** una respuesta de modelo que no cumple el contrato estructurado del rol (por ejemplo, `OrchestratorDecision` o `ReviewReport` inválido) tras agotar reintentos de corrección de formato, **When** los guardrails evalúan la salida, **Then** rechazan la salida de forma determinista y bloquean el avance.
3. **Given** indisponibilidad completa del proveedor de modelos del Revisor de Seguridad, **When** se ejecuta la compuerta de validación, **Then** ningún artefacto puede avanzar a revisión humana ni publicarse.

---

### User Story 8 - Persistencia duradera, reanudación y consulta del estado de provisiones (Priority: P1)

Como operador de plataforma, quiero que todas las ejecuciones de provisión, revisiones de artefactos, informes de revisores, decisiones del orquestador, aprobaciones humanas y eventos de auditoría persistan de forma duradera para sobrevivir reinicios, consultar su historial y reanudar flujos pausados en espera de aprobación humana.

**Why this priority**: La aprobación humana es asíncrona (puede ocurrir minutos u horas después de la generación); un estado solo en memoria impide operar el plano de control en un entorno real.

**Independent Test**: Iniciar una provisión hasta dejarla en estado `review`, simular un reinicio completo del proceso de servicio, consultar el resumen consolidado de la ejecución persistida, aprobar el artefacto exacto por su digest y comprobar que el historial completo y la publicación se completan sin pérdida de datos.

**Acceptance Scenarios**:

1. **Given** una provisión pausada en estado `review` esperando decisión humana, **When** el servicio se reinicia, **Then** la ejecución, sus revisiones, informes y digest siguen consultables e inmutables.
2. **Given** múltiples clientes y productos operando en paralelo sobre el plano de control persistente, **When** un operador consulta sus provisiones, **Then** solo visualiza las ejecuciones pertenecientes a los clientes y productos autorizados para su identidad.

---

### User Story 9 - Interfaz de operación y compuerta de aprobación humana sobre evidencia consolidada (Priority: P1)

Como aprobador humano (seguridad u operaciones), quiero interactuar con una interfaz de servicio autenticada que me permita iniciar provisiones, inspeccionar un resumen consolidado único (código diff, pruebas, hallazgos deterministas, informe de seguridad, informe de optimización, decisiones del orquestador y costo) y registrar mi aprobación o rechazo ligado al digest exacto de la revisión.

**Why this priority**: Sin una interfaz operativa clara y autenticada, la compuerta humana obligatoria no es usable en la práctica y el aprobador carece de visibilidad suficiente para tomar decisiones informadas.

**Independent Test**: Autenticar un aprobador autorizado contra la interfaz de operación, consultar una provisión en estado `review`, verificar que devuelve el paquete consolidado sin secretos expuestos, intentar aprobar con un digest antiguo (debe fallar), aprobar con el digest activo y comprobar que la transición a `approved` queda registrada con identidad y marca de tiempo.

**Acceptance Scenarios**:

1. **Given** una provisión en estado `review`, **When** un aprobador autorizado solicita el resumen de revisión, **Then** recibe el código generado, resultados de pruebas en sandbox, hallazgos bloqueantes/informativos, resumen ejecutivo del orquestador, costo/latencia y el digest exacto a confirmar.
2. **Given** un actor autenticado sin rol de aprobador para ese cliente/producto, **When** intenta aprobar o rechazar una revisión, **Then** el sistema rechaza la operación y registra el intento denegado en auditoría.
3. **Given** un aprobador autorizado que rechaza una herramienta con motivo explícito, **When** envía el rechazo, **Then** la ejecución transiciona a `rejected`, conserva el motivo y bloquea cualquier publicación futura de esa revisión.

---

### User Story 10 - Evaluación continua de decisiones agénticas y detección de regresiones entre modelos o prompts (Priority: P2)

Como responsable de ingeniería de agentes, quiero ejecutar baterías reproducibles de evaluación sobre las decisiones del Orquestador, Generador y Revisores al cambiar de modelo, versión de prompt o política, comparando tasas de bloqueo de seguridad, tasa de recuperación, falsos positivos, latencia y costo antes de promover un cambio en el plano de control.

**Why this priority**: Al depender de modelos de lenguaje reales para razonar y decidir, un cambio de modelo o prompt puede degradar silenciosamente la detección de seguridad o disparar costos si no existe evaluación regresiva.

**Independent Test**: Ejecutar la batería de evaluación sobre dos configuraciones de agentes (por ejemplo, versión de prompt A vs. versión B) con casos limpios, vulnerables, ineficientes y adversarios; verificar que produce un reporte comparativo con métricas de seguridad, recuperación, falsos positivos, latencia y costo, y alerta si alguna métrica crítica cae por debajo del umbral.

**Acceptance Scenarios**:

1. **Given** un dataset versionado de escenarios (limpios, defectos de seguridad, defectos de optimización, conflictos e intentos de *prompt injection*), **When** se ejecuta una corrida de evaluación, **Then** el sistema calcula automáticamente tasa de bloqueo de seguridad, tasa de recuperación en ≤3 rondas, tasa de falsos positivos, latencia p95 y costo promedio.
2. **Given** un cambio de modelo o prompt que reduce la tasa de bloqueo de seguridad por debajo del 100% sobre defectos críticos sembrados, **When** finaliza la evaluación, **Then** el reporte marca la configuración como no apta para promoción.

---

### Edge Cases

- Un modelo de lenguaje devuelve JSON truncado, texto libre fuera de esquema o un veredicto `approved` acompañado de hallazgos `blocking`: el adaptador debe validar estrictamente contra el contrato y fallar cerrado si no se corrige dentro del límite de reintentos.
- El código fuente inspeccionado o una solicitud del usuario incluye secretos reales antes de construir el prompt hacia un proveedor externo: los secretos deben redactarse o bloquearse antes de salir del límite del sistema.
- Dos aprobadores humanos intentan aprobar y rechazar simultáneamente la misma revisión: el almacenamiento debe garantizar atomicidad (una sola decisión final válida por revisión).
- Un operador solicita cancelar una provisión en curso mientras los revisores están ejecutando llamadas externas: el estado debe pasar a cancelado/fallido de forma limpia sin publicar artefactos parciales.
- Un proveedor de modelos entra en degradación lenta (alta latencia sin error HTTP): el timeout por paso y el timeout total deben cortar la llamada antes de agotar recursos del servicio.
- Una solicitud de generación produce una herramienta que aprueba seguridad pero su tamaño de código o complejidad excede los límites configurados: el Revisor de Optimización debe señalar la descomposición necesaria.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST connect real language-model-backed reasoning implementations behind the existing agent role interfaces (`Orchestrator`, `Tool Generator`, `Security Reviewer`, `Optimization & Code Quality Reviewer`) while keeping offline deterministic test doubles supported.
- **FR-002**: The AI Orchestrator MUST be able to inspect request context, application graph evidence, available optional reviewers, and prior gate outcomes to dynamically plan actions, select relevant optional reviewers, synthesize conflict-aware remediation briefs, decide early escalations, and author human executive summaries.
- **FR-003**: When the AI Orchestrator determines operator clarification is needed, it MAY pause the run in a `needs_clarification` state as many times as it deems necessary within the run's overall execution budget (no fixed clarification-round cap), with a configurable expiration window per pause (default 24 hours) and a structured payload (`escalation_type`, `blocking_reason`, `missing_evidence_items`, and `concrete_questions_for_human`); when an authorized operator submits answers before expiration, System MUST resume the exact same `run_id` and `trace_id` (expiring to `validation_failed` if unanswered within the window), whereas unresolvable safety/policy escalations MUST terminate in `validation_failed`.
- **FR-004**: The AI Tool Generator MUST synthesize novel read-only tool implementations, contract metadata, and automated unit/error tests directly from natural-language requests and application graph evidence without relying on hardcoded capability templates or keyword alias tables.
- **FR-005**: The AI Security Reviewer MUST perform semantic security reasoning (context-vs-payload identity confusion, cross-customer data leakage, error-message information disclosure, least-privilege scope analysis, and obfuscated prompt-injection detection) in addition to deterministic static safety rules.
- **FR-006**: The AI Optimization & Code Quality Reviewer MUST perform semantic efficiency and maintainability reasoning (push-down filtering/pagination, payload projection, N+1 call avoidance, resource bounds, error-handling discipline, and meaningful negative test coverage), separating `blocking` defects from `advisory` suggestions.
- **FR-007**: When simultaneous security/contract findings and optimization/quality findings affect the same artifact revision, the Orchestrator MUST emit an explicit `conflict_resolution_rationale` recording which security or contract constraint took precedence, and MUST halt and escalate cleanly if identical blocking finding signatures repeat across two consecutive revisions (oscillation detection).
- **FR-008**: System guardrails MUST remain strictly enforced outside all model invocations: no model output MAY skip deterministic checks, waive a failed mandatory review, exceed iteration/time/budget limits, or approve publication without human sign-off.
- **FR-009**: System MUST validate every model response strictly against the role's structured output contract, perform bounded format-repair retries (default maximum 2 repair attempts) and bounded transient provider error retries with backoff (default maximum 2 retries for rate-limit or temporary availability faults, counted against run timeout and budget); if the primary model remains unavailable and a single security-evaluated backup `Model Profile` is configured for that role, System MAY perform one audited failover attempt to the backup profile, and MUST fail closed if the response remains invalid or the backup also fails.
- **FR-010**: System MUST support configuring model profiles, token ceilings, timeout bounds, retry policies, and execution budgets independently per agent role and risk tier.
- **FR-011**: System MUST run a pre-egress redaction and context-budget gate before every outbound model call (sanitizing secrets and restricted personal data, pruning/bounding oversized repository context to the role's token ceiling, and aborting fail-closed if an unredactable secret pattern is detected), and MUST apply the same redaction to all model outputs, review reports, remediation briefs, and audit records.
- **FR-012**: System MUST isolate untrusted content (repository files, proposals, generated code, test output) inside structured prompt boundaries so model prompts explicitly treat external content as data, never as system instructions.
- **FR-013**: System MUST persist provisioning runs, per-stage checkpoints, numbered artifact revisions, orchestrator decisions, review reports, gate decisions, human approval decisions, model usage metrics, and audit events durably across service restarts, and MUST automatically resume interrupted `queued`, `generating`, or `validating` runs on startup from their last persisted checkpoint within their remaining budget and timeout bounds without duplicating already-completed stages.
- **FR-014**: System MUST expose an authenticated operational service interface where creating a provisioning run executes asynchronously in the background using fair per-customer queuing (enforcing configurable active-concurrency caps per customer and bounded queue depth, immediately returning `run_id` and initial status `queued` or `running`) and enabling authorized actors to poll progress, inspect traces and consolidated human review summaries, submit clarification answers to resume `needs_clarification` runs, cancel in-flight runs, and submit digest-bound approvals or rejections.
- **FR-015**: Cancelling an in-flight provisioning run MUST transition the run to `cancelled`, stop dispatching any further model or sandbox calls, invalidate any pending review state, preserve partial revisions and telemetry for audit, and guarantee that partial artifacts cannot be approved or published.
- **FR-016**: System MUST enforce role-based and customer/product-scoped authorization on every operational interface action (separating requesters, approvers, and auditors) with deny-by-default semantics, and MUST enforce environment-aware separation of duties: self-approval by an authorized approver MAY be permitted in `local` and `sandbox`, whereas `staging` and `production` MUST require a distinct approver identity different from the requester (`four-eyes`).
- **FR-017**: System MUST ensure atomic, single-winner state transitions on human approval/rejection bound to `(run_id, revision_number, package_digest)` within a configurable review-expiration window (default 24 hours from entering `review`): once elapsed, an unapproved run MUST transition to `expired` and require a fresh validation before approval or publication; concurrent conflicting decisions MUST reject the losing request with a conflict error and audit event, and duplicate identical submissions MUST remain idempotent without triggering double publication.
- **FR-018**: System MUST record per-invocation model telemetry (`model_profile_id`, provider/model version, `prompt_template_version`, `reasoning_summary` free of secrets, input/output tokens, estimated cost, latency, retry count, contract-validation status, and outcome) linked to the run's `trace_id`, and MUST NOT persist full raw outbound prompts or raw model responses (storing only structured contract outputs, `prompt_template_version`, and redacted `reasoning_summary`).
- **FR-019**: System MUST provide a reproducible evaluation harness that executes versioned benchmark scenarios across model/prompt configurations and reports security block rate, defect recovery rate, false-positive rate, latency, and cost.
- **FR-020**: System MUST block promotion of any model or prompt configuration whose evaluation fails mandatory security thresholds (100% critical security block rate) or exceeds the configured false-positive blocking ceiling (10%) on clean reference tools.

### Key Entities

- **Model Profile**: Configuration binding an agent role and risk tier to a model provider, model version, prompt template version, token ceiling, temperature/reasoning parameters, timeout, retry policy, and an optional single security-evaluated backup model profile reference.
- **Model Invocation Telemetry**: Per-call record of agent role, model profile, `prompt_template_version`, redacted `reasoning_summary`, input/output token counts, estimated cost, latency, retry attempts, contract-validation status, and correlation `trace_id` (explicitly excluding full raw prompts and raw model responses).
- **Prompt Template Version**: Immutable, versioned system prompt specification for an agent role, tracked for reproducibility and regression evaluation.
- **Persisted Provisioning Record**: Durable representation of a `ProvisioningRun`, its immutable `ArtifactRevision` snapshots, `OrchestratorDecision` log, `ReviewReport` history, and atomic `HumanApprovalDecision`.
- **Evaluation Run & Benchmark Suite**: Versioned collection of clean, vulnerable, unoptimized, conflicting, and adversarial provisioning scenarios together with aggregated quality, security, latency, and cost metrics.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of seeded semantic and syntactic security defects (including payload-vs-context `customer_id` spoofing and obfuscated prompt injection) are blocked before reaching human review across real model runs.
- **SC-002**: At least 90% of novel read-only capability requests backed by valid graph evidence (outside any predefined template) produce a sandbox-passing, review-approved tool revision within 3 iterations.
- **SC-003**: False-positive blocking rate on clean, well-bounded reference tools remains below 10%, keeping minor style suggestions classified as non-blocking `advisory`.
- **SC-004**: 100% of malformed, timed-out, or unavailable model responses fail closed with zero bypassed security or deterministic gates.
- **SC-005**: 100% of outbound prompts and persisted records pass automated secret-redaction checks with zero leaked credentials or tokens.
- **SC-006**: 100% of runs paused in `review` or `needs_clarification` and 100% of in-flight `queued`/`generating`/`validating` runs survive service restarts intact (automatically resuming in-flight runs from their last checkpoint within remaining budget), transition automatically to `expired` or `validation_failed` when their configured expiration window (default 24 hours for `review` and per `needs_clarification` pause) elapses, and enforce atomic single-winner human approval/rejection bound to the exact revision digest.
- **SC-007**: A human approver can inspect the consolidated review summary and submit an approve/reject decision through the operational interface in under 3 minutes per standard pilot tool.
- **SC-008**: Per-run token consumption, estimated cost, and end-to-end latency are recorded for 100% of model invocations and stay within configured policy budgets on 100% of runs.
- **SC-009**: 100% of seeded security-vs-optimization conflict scenarios preserve security compliance and either converge within 3 iterations or escalate cleanly with a recorded conflict-resolution rationale and zero infinite oscillation.
- **SC-010**: 100% of cancelled in-flight runs halt subsequent agent invocations without enabling publication of partial artifacts, and 100% of concurrent approve/reject race scenarios resolve atomically to a single final decision.
- **SC-011**: 100% of simulated single transient provider faults recover within configured retry bounds, while 100% of persistent reviewer outages fail closed with 0 bypassed security or deterministic gates.
- **SC-012**: 100% of candidate model/prompt regressions that drop critical security block rate below 100% or push clean-tool false-positive blocking above 10% are flagged as non-promotable by the evaluation harness.

## Assumptions

- Builds directly on `001-dynamic-tool-provisioning` and `002-multi-agent-tool-provisioning` without breaking existing offline test suites.
- External model provider credentials are supplied via environment/secret management outside source code and never exposed to generated tools or logs.
- Initial scope remains read-only tools with mandatory human approval before publication.
- Evaluation suites support both live-model runs (in gated CI/staging) and recorded/replayable runs for deterministic local regression checks.

## Out of Scope for This Release

- Autonomous production deployment without human approval.
- Fine-tuning or hosting custom foundation models.
- Multi-region active-active control-plane clustering.
- End-user support chat UI (covered in `005-knowledge-mcp-and-support-agent`).
