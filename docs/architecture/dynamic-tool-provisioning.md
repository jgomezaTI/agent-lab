# Arquitectura de provisión dinámica de herramientas

## Decisión central

AgentLab separa dos planos que no deben mezclarse:

```text
Plano de control / diseño (orquestación multiagente)
Repositorio → scope → grafo → propuesta
  → Orquestador de provisión (con límite de iteraciones)
      → Agente generador (código + pruebas + manifiesto)
      → Validación paralela:
          • Validadores deterministas (contrato, procedencia, reglas estáticas, pruebas en sandbox)
          • Agente revisor de seguridad
          • Agente revisor de optimización y calidad
      → (si hay hallazgos bloqueantes y quedan reintentos) → nueva iteración del generador
  → Aprobación humana → Publicación

Plano de ejecución / runtime
Agente de soporte → gateway MCP/REST → registro → políticas → conector aprobado → datos del cliente
```

El repositorio sirve como evidencia técnica para entender estructura, dependencias y
relaciones. No es la fuente de datos del cliente y no debe quedar en el camino de una
consulta de usuario final.

## Flujo completo

1. El host de IA carga `AGENTS.md`, la instrucción de su proveedor y
   `skills/repository-mapper/SKILL.md`.
2. El agente configura un scope por producto. El scope incluye únicamente el portal o
   módulo relevante y excluye el core genérico, tests pesados o carpetas no pertinentes.
3. `repository-mapper scan` inspecciona archivos de forma estática. No importa ni ejecuta
   el código inspeccionado.
4. El mapper emite un `application-graph` con IDs deterministas, commit, hash de
   configuración, nodos, relaciones y evidencia de origen.
5. Un agente constructor/generador recibe una solicitud como “buscar mis notas de curso”,
   consulta el grafo, produce una `tool-proposal` con esquema, permiso, fuente de datos,
   referencias del grafo y supuestos pendientes, y genera una revisión versionada del
   artefacto con implementación y pruebas automatizadas.
6. Un **agente orquestador de IA** (envuelto por guardrails del sistema) decide el plan de
   ejecución y coordina en paralelo las comprobaciones deterministas (contrato, procedencia,
   reglas de seguridad estáticas y pruebas en entorno aislado) junto con los agentes
   revisores obligatorios —y revisores adicionales opcionales según el dominio—:
   - **Revisor de seguridad:** evalúa mínimo privilegio, aislamiento multi-cliente,
     ausencia de accesos prohibidos (SQL libre, shell, filesystem/red sin restricción),
     higiene de secretos y resistencia a *prompt injection*.
   - **Revisor de optimización y calidad:** evalúa eficiencia, límites de tiempo/tamaño,
     manejo de errores, adherencia al contrato y cobertura de pruebas.
   Cuando existen hallazgos bloqueantes y quedan iteraciones disponibles, el agente
   orquestador sintetiza los informes (priorizando seguridad y contrato ante conflictos) en
   un brief de corrección coherente para el agente generador, o decide escalar
   tempranamente si el bloqueo no es resoluble de forma automática. Los guardrails
   garantizan que cada nueva revisión re-ejecute todas las comprobaciones obligatorias y
   que el orquestador nunca pueda saltarse límites ni compuertas.
7. Solo cuando todas las comprobaciones deterministas y todos los revisores obligatorios
   aprueban la revisión exacta del artefacto, este pasa a estado `review` con un resumen
   consolidado. Una persona aprobadora acepta o rechaza explícitamente el artefacto; solo
   tras aprobación el publicador lo registra en el runtime del cliente.
8. El runtime expone la capacidad mediante MCP y, cuando convenga por compatibilidad,
   REST. Ambos adaptadores apuntan al mismo contrato y servicio de políticas.
9. El agente de soporte descubre solamente las herramientas que corresponden a su
   `customer_id`, `product_id`, `environment` y permisos.
10. La invocación usa una interfaz aprobada —API del producto, vista de solo lectura o
    servicio interno— y genera un evento auditable con `trace_id`.

## Qué se genera y qué no

Se generan artefactos versionables: scope, grafo, propuesta, manifiesto, digest,
resultado de validaciones, registro de capacidad y evidencia de aprobación.

No se permite en este vertical slice:

- ejecutar código arbitrario del repositorio;
- crear consultas SQL libres a la base del cliente;
- desplegar directamente en producción;
- usar el código del repositorio como base de conocimiento operacional;
- crear capacidades de escritura sin un flujo adicional de riesgo y aprobación.

## MCP y REST

MCP es el adaptador natural para descubrimiento de herramientas por agentes. REST es un
adaptador de interoperabilidad para clientes, jobs o sistemas que no tengan MCP. La
capacidad se define una sola vez en el registro; los adaptadores no deben duplicar la
lógica de permisos ni de aislamiento.

## Handoff entre agentes

Los agentes del plano de control y el agente de soporte tienen responsabilidades separadas
y acotadas:

| Agente / Rol | Puede hacer | No debe hacer |
|---|---|---|
| Orquestador de provisión | Coordinar estados, consolidar informes de revisión, aplicar límites de rondas/tiempo y escalar bloqueos | Omitir comprobaciones deterministas, auto-aprobar publicación o ejecutar ciclos sin límite |
| Mapper / generador | Leer scope, crear grafo, proponer contrato y generar código/pruebas del artefacto en rondas de corrección | Consultar datos productivos, introducir accesos arbitrarios o publicar sin aprobación |
| Revisor de seguridad | Auditar permisos, aislamiento, secretos, inyección y accesos prohibidos emitiendo hallazgos bloqueantes/informativos | Relajar reglas deterministas o aprobar artefactos con fallos de contrato/pruebas |
| Revisor de optimización y calidad | Evaluar eficiencia, límites de ejecución, manejo de errores, mantenibilidad y cobertura de pruebas | Priorizar optimización por sobre seguridad/aislamiento o publicar artefactos |
| Aprobador humano | Revisar evidencia consolidada, informes y riesgo para aprobar o rechazar una revisión exacta | Omitir validaciones fallidas o aceptar referencias sin trazabilidad |
| Soporte / runtime | Descubrir y usar capacidades publicadas y registrar solicitudes de capacidades faltantes | Invocar el orquestador de provisión, generar o desplegar código durante una consulta |

## Estado actual del repositorio

La implementación local cubre el vertical slice con un runtime y datos sintéticos. Los
conectores reales, el SDK MCP remoto, identidad corporativa, secretos, persistencia y
despliegue son siguientes incrementos deliberados, no supuestos ocultos.
