# AgentLab

> Framework modular para construir, orquestar y evaluar agentes de inteligencia artificial que utilizan herramientas externas.

**Estado:** foundation vertical slice implementado / arquitectura en evolución
**Tipo:** portfolio project · Agentic AI · Backend Engineering

AgentLab explorará cómo diseñar sistemas de agentes que puedan descomponer objetivos, seleccionar herramientas, ejecutar acciones y verificar resultados. El foco estará en la orquestación controlada y observable, no solamente en mantener una conversación con un modelo de lenguaje.

## Problema

Un agente útil debe hacer algo más que generar texto: necesita interactuar con herramientas, manejar estado, recuperarse de fallos y saber cuándo solicitar intervención humana.

Sin una arquitectura explícita, los flujos agentic pueden ser difíciles de depurar, costosos y poco confiables. AgentLab propone separar planificación, ejecución de herramientas, memoria y evaluación.

## Objetivos técnicos

- Implementar agentes con responsabilidades y límites definidos.
- Construir un registro extensible de herramientas.
- Orquestar flujos con estados y transiciones explícitas.
- Incorporar memoria de conversación y de tareas.
- Gestionar timeout, reintentos y errores de herramientas.
- Añadir puntos de aprobación humana para operaciones sensibles.
- Medir éxito, latencia, costo y uso de herramientas.
- Mantener trazabilidad de cada ejecución.

## Funcionalidades previstas

### Agentes y orquestación
- Definición de agentes mediante configuración tipada.
- Roles y objetivos específicos.
- Descomposición de tareas en pasos.
- Enrutamiento entre agentes.
- Ejecución secuencial y paralela cuando corresponda.
- Límites de iteraciones, tiempo y presupuesto.
- Estado persistente de cada ejecución.
- Cancelación y reanudación controlada.

### Tool Registry
- Registro de herramientas con nombre, descripción y schema.
- Validación de argumentos mediante Pydantic.
- Adaptadores para funciones Python y APIs HTTP.
- Timeouts y manejo uniforme de errores.
- Permisos por agente.
- Registro de entradas, salidas y duración.
- Separación entre definición de herramienta y ejecución.

### Memoria
- Historial de ejecución.
- Memoria de corto plazo para el estado del workflow.
- Memoria persistente opcional para contexto relevante.
- Políticas de retención y limpieza.
- Recuperación de contexto con límites explícitos.

### Control y evaluación
- Human-in-the-loop antes de acciones sensibles.
- Detección de ciclos y límite de pasos.
- Reintentos acotados y políticas de fallback.
- Evaluación de tareas con casos de prueba reproducibles.
- Métricas de éxito, errores, llamadas a herramientas, latencia y costo.

## Arquitectura propuesta

LangGraph gestionará el grafo de ejecución y el estado del workflow. Los nodos de agentes interactuarán con el Tool Registry mediante interfaces controladas. FastAPI expondrá la ejecución y el seguimiento de tareas.

```mermaid
flowchart TB
    CLIENT[Cliente / UI] --> API[FastAPI]
    API --> ORCH[LangGraph Orchestrator]
    ORCH --> PLAN[Planner]
    PLAN --> ROUTER[Task Router]
    ROUTER --> RESEARCH[Research Agent]
    ROUTER --> ANALYST[Analysis Agent]
    ROUTER --> EXEC[Execution Agent]
    RESEARCH --> TOOLS[Tool Registry]
    ANALYST --> TOOLS
    EXEC --> APPROVAL[Human Approval Gate]
    APPROVAL --> TOOLS
    TOOLS --> ADAPTERS[Tool Adapters]
    ADAPTERS --> EXT[APIs / servicios externos]
    ORCH <--> STATE[(PostgreSQL Checkpoints)]
    ORCH <--> CACHE[(Redis)]
    API --> TRACE[Execution Traces]
```

### Decisión de lenguajes e integraciones operacionales

AgentLab utilizará un enfoque híbrido. Python será el lenguaje principal para la API, la orquestación con LangGraph, los agentes, la recuperación aumentada y la experimentación con modelos de lenguaje. Esta elección favorece la velocidad de desarrollo y el ecosistema disponible para workflows agentic.

Las integraciones operacionales que requieran mayor control de concurrencia, validación y eficiencia podrán implementarse como servicios independientes. Cada integración debe exponer capacidades estrechas, validar operaciones y conectarse a AgentLab mediante REST o MCP.

La separación prevista es:

```text
AgentLab en Python
  → Tool Registry / MCP Gateway
  → Adaptador operacional del producto
  → API o interfaz aprobada del cliente
```

El bridge no expondrá operaciones genéricas ni acceso arbitrario. Sus capacidades serán explícitas, estarán sujetas a permisos y deberán registrar las solicitudes, validaciones, confirmaciones y resultados. El primer vertical slice podrá comenzar con una operación controlada, como validar y matricular usuarios desde un archivo, antes de incorporar otras acciones.

### Flujo de ejecución

1. El cliente envía un objetivo y el contexto permitido.
2. La API crea una ejecución con límites de tiempo y presupuesto.
3. El orquestador construye el estado inicial.
4. El planner propone pasos acotados.
5. El router selecciona el agente responsable.
6. El agente solicita herramientas registradas y autorizadas.
7. El sistema valida argumentos y aplica políticas.
8. Si la acción lo requiere, se pausa para aprobación humana.
9. El resultado vuelve al grafo y se verifica.
10. La ejecución termina, falla o solicita información adicional.

## Stack tecnológico

| Componente | Tecnología | Responsabilidad |
|---|---|---|
| Lenguaje principal | Python | API, agentes, orquestación, RAG y workflows |
| Integraciones operacionales | Adaptadores independientes | Integración con APIs y servicios aprobados del cliente |
| API | FastAPI | Endpoints y gestión de ejecuciones |
| Orquestación | LangGraph | Estado, nodos y transiciones |
| Validación | Pydantic | Contratos de entrada y salida |
| Persistencia | PostgreSQL | Ejecuciones y checkpoints |
| Estado temporal | Redis | Caché y coordinación |
| Frontend | React + TypeScript | Visualización y control |
| Testing | Pytest | Pruebas de nodos y workflows |
| Infraestructura | Docker Compose | Entorno local |

## Estructura del repositorio

Estructura objetivo, sujeta a ajustes durante la implementación.

```text
agent-lab/
├── backend/
│   ├── app/
│   │   ├── api/
│   │   ├── agents/
│   │   ├── orchestration/
│   │   ├── tools/
│   │   ├── memory/
│   │   ├── policies/
│   │   ├── schemas/
│   │   └── services/
│   └── tests/
│       ├── unit/
│       ├── integration/
│       └── scenarios/
├── frontend/
├── integrations/               # Adaptadores operacionales por producto o cliente
├── examples/
│   ├── repository-mapper/        # Fixture, scope y propuesta de herramienta
│   ├── single-agent/
│   └── multi-agent/
├── evals/
│   ├── datasets/
│   └── reports/
├── docs/
│   ├── architecture/             # Separación control/runtime y límites de seguridad
│   └── adr/
├── packages/
│   └── repository-mapper/         # Mapper estático y CLI portable
├── skills/
│   └── repository-mapper/         # Skill reutilizable por Codex/Cursor/Claude
├── contracts/                    # Copias runtime de los contratos JSON
├── .agents/
│   └── skills/                  # Skills de GitHub Spec Kit para Codex
├── .specify/                    # Templates, workflows y configuración SDD
├── infrastructure/
├── .github/
│   └── workflows/
├── docker-compose.yml
├── .env.example
└── README.md
```

## Repository mapper y provisión dinámica

El primer vertical slice implementa el flujo que permite conectar un agente de código al
repositorio sin convertirlo en una dependencia del runtime del cliente:

```text
scope → grafo determinista → propuesta con evidencia → validación → aprobación
      → registro de capacidad → MCP/REST → conector aprobado del cliente
```

El mapper solo analiza el subconjunto configurado del repositorio. Por ejemplo, el scope
de muestra incluye `examples/repository-mapper/sample-repo/**` y excluye `framework-core/**`,
`vendor/**`, `node_modules/**` y contenido generado. Esto permite mapear el producto que
construye el equipo sin graficar componentes genéricos o irrelevantes.

Para probarlo localmente:

```bash
PYTHONPATH=packages/repository-mapper/src \
python -m repository_mapper scan \
  --scope configs/repository-scope.example.toml \
  --repository . \
  --output .agentlab/graph.json

PYTHONPATH=packages/repository-mapper/src \
python -m repository_mapper validate .agentlab/graph.json

PYTHONPATH=packages/repository-mapper/src \
python -m repository_mapper explain .agentlab/graph.json
```

La propuesta de `get_course_grades` es un artefacto de diseño; no consulta datos reales ni
publica código automáticamente. Sobre esa base, la feature `002-multi-agent-tool-provisioning`
incorpora un **pipeline multiagente de provisión y revisión** en el plano de control:

- **`OrchestratorAgent`** (`backend/app/agents/orchestrator_agent.py`): agente de IA que
  planifica pasos, selecciona revisores opcionales, sintetiza hallazgos en un
  `remediation_brief` priorizando seguridad/contrato sobre optimización, decide escalación
  temprana y redacta el resumen ejecutivo para aprobación humana.
- **`ProvisioningGuardrails`** (`backend/app/orchestration/guardrails.py`): capa determinista
  no evadible que impone límites de iteraciones (default 3), presupuesto por invocación,
  timeouts, checks deterministas obligatorios, comportamiento *fail closed* y aprobación
  humana ligada al digest SHA-256 exacto de la revisión.
- **`ToolGeneratorAgent`** (`backend/app/agents/tool_generator.py`): genera revisiones
  inmutables de código, pruebas unitarias y manifiesto con procedencia.
- **Validación dual paralela** (`backend/app/orchestration/gate.py`): ejecuta
  concurrentemente `DeterministicValidator` (contrato, reglas AST de seguridad estática y
  pruebas en subproceso aislado `python -I`), **`SecurityReviewerAgent`** y
  **`OptimizationReviewerAgent`** (más revisores adicionales vía `ReviewerRegistry`).

El runtime de soporte solo descubre capacidades activas compatibles con el cliente,
producto, entorno y permisos del actor; si falta una capacidad, registra una solicitud
pendiente sin disparar generación en línea. La explicación completa está en
[provisión dinámica](docs/architecture/dynamic-tool-provisioning.md) y los límites de
seguridad en [security boundaries](docs/architecture/security-boundaries.md).

## Desarrollo guiado por especificaciones

El repositorio utiliza [GitHub Spec Kit](https://github.com/github/spec-kit) con integración para Codex. Las skills se encuentran en `.agents/skills/` y la configuración, templates y workflows en `.specify/`. Para iniciar una funcionalidad, sigue este flujo desde Codex:

```text
$speckit-constitution   # establecer principios del proyecto
$speckit-specify        # redactar la especificación
$speckit-plan           # definir la solución técnica
$speckit-tasks          # descomponer el trabajo
$speckit-implement      # ejecutar la implementación
```

Usa `$speckit-clarify`, `$speckit-analyze` y `$speckit-checklist` cuando necesites reducir ambigüedad o validar la coherencia de los artefactos.

## Escenarios de demostración

1. **Investigación:** un agente recopila información desde un conjunto de fuentes permitidas y entrega un resumen con referencias.
2. **Análisis:** un agente recibe datos estructurados, ejecuta herramientas de análisis y produce conclusiones verificables.
3. **Workflow multiagente:** un planner distribuye subtareas entre agentes especializados y consolida sus resultados.
4. **Aprobación humana:** una acción restringida queda pausada hasta recibir una decisión explícita.

Los escenarios utilizarán herramientas de prueba y datos sintéticos; no se habilitarán acciones arbitrarias sobre sistemas reales.

## Plan de desarrollo

- [ ] **Fase 1 — Contratos:** definir modelos de agente, tarea, estado y herramienta.
- [ ] **Fase 2 — Agente individual:** implementar ciclo de ejecución y una herramienta de ejemplo.
- [ ] **Fase 3 — Orquestación:** construir grafo con planner, router y agentes especializados.
- [ ] **Fase 4 — Estado y memoria:** persistir checkpoints y recuperar ejecuciones.
- [ ] **Fase 5 — Guardrails:** límites, validación, permisos y aprobación humana.
- [ ] **Fase 6 — Evaluación:** crear escenarios reproducibles y métricas.
- [ ] **Fase 7 — Interfaz y entrega:** dashboard, pruebas, CI y documentación.

## Evaluación

Se medirán resultados sobre tareas definidas previamente:

- Tasa de tareas completadas correctamente.
- Exactitud en la selección de herramientas.
- Número de pasos y llamadas por tarea.
- Tasa de errores y recuperación.
- Latencia total y por nodo.
- Tokens y costo estimado por ejecución.
- Cumplimiento de políticas y solicitudes de aprobación.

Las métricas se reportarán junto con los casos de prueba, modelo utilizado y configuración. No se asumirán resultados antes de ejecutar los experimentos.

## Seguridad y límites de ejecución

- Lista permitida de herramientas.
- Validación estricta de argumentos.
- Límites de pasos, tiempo y presupuesto.
- Timeouts y reintentos acotados.
- Separación de credenciales por entorno.
- Aprobación humana para acciones sensibles.
- Logs con redacción de secretos y datos sensibles.
- Las respuestas de herramientas y el contenido externo se tratarán como datos no confiables, nunca como instrucciones de sistema.

## Desarrollo local

El control plane completo (`001` + `002` + `003`) se ejecuta localmente con la librería estándar de Python 3.12+ (`unittest`) sin credenciales cloud, MCP remoto ni datos de clientes:

```bash
PYTHONPATH=packages/repository-mapper/src:. \
python3 -m unittest discover -s packages/repository-mapper/tests -v

PYTHONPATH=packages/repository-mapper/src:. \
python3 -m unittest discover -s backend/tests -v
```

### Control Plane LLM, Persistencia SQLite y API de Aprobación (`003`)

- **Gateway LLM resiliente (`backend/app/llm/`)**: `ResilientLLMClient` con `PreEgressSanitizer` (redacción de secretos, bloqueo fail-closed de claves PEM y fronteras `<untrusted_data>`), `PromptRegistry` versionado, reintentos acotados, failover auditado único a un `ModelProfile` aprobado y cero almacenamiento de prompts/respuestas crudas.
- **Adaptadores LLM multiagente (`backend/app/agents/llm_adapters.py`)**: Orquestador AI, Generador de Herramientas en lenguaje natural abierto, Revisor Semántico de Seguridad y Revisor Semántico de Optimización envueltos en `ProvisioningGuardrails` (anti-oscilación, presupuestos `max_cost_usd` pre-invocación, pausas `needs_clarification` con TTL de 24 h).
- **Persistencia SQLite WAL y scheduler justo (`backend/app/storage/sqlite_store.py`, `backend/app/orchestration/scheduler.py`)**: checkpoints por etapa, recuperación automática tras reinicios (`recover_in_flight_runs()`), cola FIFO round-robin por cliente (`429` ante saturación), cancelación cooperativa y decisiones humanas atómicas (`BEGIN IMMEDIATE`).
- **API operativa autenticada (`backend/app/api/`)**: `ControlPlaneService`, app WSGI stdlib `ControlPlaneHTTPApp`, router FastAPI opcional (`build_fastapi_router`), RBAC deny-by-default (`requester`, `approver`, `auditor`), aislamiento `(customer_id, product_id)` y separación `four-eyes` sensible al entorno (`local`/`sandbox` vs. `staging`/`production`).
- **Evaluación reproducible (`backend/app/evals/`)**: `ControlPlaneEvalHarness` ejecuta la suite versionada de 12 escenarios (`003.benchmark.v1`) y bloquea la promoción (`promotable=False`) si `security_block_rate < 1.0` o `false_positive_block_rate > 0.10`. Ver reporte en [evals/reports/003-llm-and-api-control-plane.md](evals/reports/003-llm-and-api-control-plane.md).

Para conectar opcionalmente un proveedor LLM real en desarrollo local, configure credenciales exclusivamente mediante variables de entorno (`AGENTLAB_LLM_PROVIDER`, `AGENTLAB_LLM_API_KEY`, `AGENTLAB_LLM_BASE_URL`; nunca en archivos del repositorio).

La ejecución MCP real con conectores operacionales (`004-real-mcp-runtime`) y el agente de soporte con Knowledge MCP (`005-knowledge-mcp-and-support-agent`) continúan como siguientes incrementos.

## Documentación

- Arquitectura: `docs/architecture/`
- Decisiones técnicas: `docs/adr/`
- [Marco teórico y arquitectura conceptual](docs/marco-teorico.md)
- [Roadmap de AgentLab](docs/roadmap.md)
- [Arquitectura de provisión dinámica](docs/architecture/dynamic-tool-provisioning.md)
- [Límites de seguridad](docs/architecture/security-boundaries.md)
- Escenarios: `examples/`
- Evaluaciones: `evals/`

## Alcance

AgentLab es un proyecto experimental de portfolio. No está diseñado para ejecutar tareas de alto impacto ni acciones irreversibles en sistemas productivos.

## Licencia

Pendiente de definir.
