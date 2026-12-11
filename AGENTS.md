# AgentLab Instructions

AgentLab is MAS-Consultores' **MCP-first** web platform (`nestjs-react` monorepo: `apps/api`, `apps/web`, `packages/contracts`) for creating, cataloging, versioning, and governing **client MCP tools** (`tools/custom/*.ts` in the official MAS Node.js 26 LTS + TypeScript MCP stack) and, when a tool requires a missing endpoint or punctual product change (e.g., `SGDHabitat` CakePHP 2.9 or Moodle `local_mas_api`), generating governed code changes in the client's product repository.

## Before changing code

1. Read the relevant feature specification under `specs/`.
2. Read `.specify/memory/constitution.md`, `.specify/memory/stack.md`, `.specify/memory/security-guidelines.md`, and `.specify/memory/language-policy.md`.
3. Follow `mas-core` + `mas-stack-nestjs-react` strict modularity (`apps/api/src/modules/<domain>/`, `apps/web/src/features/<domain>/`, `packages/contracts`), CASL `@Can()` authorization, append-only `AuditModule`, and Conventional Commits 1.0.0.
4. Preserve customer isolation, provenance, deny-by-default policy, protected branch invariants (`master` -> `feature/*` -> PR to `testing`), and human publication gates.

## Generated MCP tools & product changes

- Every generated MCP tool (`tools/custom/<plataforma>_<recurso>_<accion>.ts`) MUST instantiate the versioned **Golden Secure Template** under `templates/mcp-mas-secure-tool/` (`defineSecureMasMcpTool` in `secure-tool-wrapper.ts` + prompt/gate policy in `SECURE_GENERATION_POLICY.md`), conforming to MAS Platform Team's Node.js 26 LTS + TypeScript contract AND Salt Security's 6-layer AI-code security workflow: strict import allowlist (`@modelcontextprotocol/sdk`, `zod`, `pino`, local wrapper — blocking hallucinated/slopsquatted packages), `ctx.upstreamFetch` with HTTPS allowlist and `<= 10s` timeout, max `50` records per call, `pino` single-line JSON audit with Chilean PII masking, `dryRun` + `idempotencyId` + human approval for write tools, and automated SAST + secret scan before any PR push.
- Every generated feature branch MUST branch from the repository's production branch (`master`), NEVER from `testing`, and open a Pull Request targeting `testing`. Direct pushes to `master` or `testing` are forbidden.
- Never add arbitrary SQL, unrestricted filesystem access, shell execution, raw `fetch()`, `console.log`, unlisted npm dependencies, or raw credentials to generated code.

## Legacy reference

The historical Python/FastAPI prototype (`001`–`013`) is preserved at Git tag `legacy-python-v1`. Remaining surviving Python modules (`backend/app/{web_api,repo_registry,code_change,pr_governance}`) serve only as migration reference until `014` and `015` complete cutover.

---

# Skeleton rules (AgentLab)

Este repo es un monorepo de tres piezas.

- `apps/api`: NestJS y Prisma.
- `apps/web`: React y Vite.
- `packages/contracts`: tipos compartidos.

El scope de contratos es `{{scope-contracts}}`.
Los módulos de producto son `{{modulos}}`.
No inventes otro scope ni otro módulo.

## Cómo entra el trabajo

Una feature nueva entra solo por Spec Kit.

- Primero `/speckit.specify`.
- Después `/speckit.plan`.
- Después `/speckit.tasks`.
- Al final `/speckit.implement`.

No ejecutes `/speckit.constitution`.
La constitución ya está ratificada.
Está en `.specify/memory/constitution.md`.

Flujo de ramas, configurable por el producto:

- La rama de trabajo es `{{prefijo-de-feature}}/{{nombre-corto}}`.
- El pull request apunta a `{{rama-de-integracion}}`.
- No mergees ese pull request.
- El merge lo hace una persona, no el agente.

## Commits

Cada commit y el título del pull request siguen Conventional Commits 1.0.0
(https://www.conventionalcommits.org/en/v1.0.0/):

`<tipo>[ámbito opcional][!]: <descripción>`

Tipos: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`.
La descripción va en imperativo, sin punto final, y el encabezado no pasa de 100 caracteres.
Un cambio que rompe compatibilidad lleva `!` o un pie `BREAKING CHANGE:`.
Excepciones: mensajes generados por git que empiezan por `Merge ` o `Revert "`.
Un commit que no cumple es un bloqueo.

Ejemplos:

- `feat(api): agregar alta de usuarios`
- `fix(web): corregir el proxy de /api`
- `docs(spec): specify login`

## Comandos

`pnpm dev` levanta la API y la web.
El script es `scripts/dev.mjs`.
`pnpm verify` recorre `pnpm lint:fast` (oxlint sobre el árbol) y después lint, tipos, tests y los gates.
Verify en verde y el CI en verde son la definición de listo.

## Flujo de agentes

1. Hacer commits locales seguidos, pero NO hacer push hasta que el usuario lo indique.
Excepción para agentes en la nube: hacen push a su rama con el PR en borrador, solo cuando la funcionalidad está lista o hay un avance que valga la pena, y nunca lo marcan Ready for review sin el OK del responsable.
2. Antes de pedir el push, correr `pnpm verify` en local y dejarlo en verde; si falla, arreglarlo primero.
3. Mientras se itera, correr solo lo rápido: `pnpm lint:fast`, `pnpm typecheck` y los tests afectados con `vitest run --changed origin/<rama base>` (en reconocimiento la rama base es testing).
4. En el primer push, abrir el PR como borrador y marcarlo Ready for review solo cuando el usuario lo indique.
5. Un PR por funcionalidad, sin juntar features; si crece mucho, proponer dividirlo.
6. Descripción del PR con Qué cambia, Por qué, Cómo probar y Tests (no basta el resumen de CodeRabbit). Que sea coherente con .github/pull_request_template.md y con la regla de PR existente.
7. Nada de commits sueltos de "fix CI": si el CI falla, juntar los arreglos y avisar antes de volver a hacer push.
8. No subir archivos basura (Zone.Identifier, .env, builds). El .gitignore cubre `*:Zone.Identifier`, `.env*` salvo `.env.example`, `dist` y `build`.
Antes de `git push`, corre `pnpm verify` en local y espera a que salga en verde.
No relances GitHub Actions si el log y el árbol no cambiaron: hace falta un commit nuevo que corrija el fallo.
En un borrador no corren mutation ni diff-quality; arrancan con ready_for_review. verify, lint-gates, security, e2e-critical e integration (API/MCP e2e y Playwright + axe) sí corren en borrador.
La concurrencia cancela la corrida vieja del mismo pull request.
No cancela un workflow que publica o escribe (`release`, `publish-metrics`).
`visual.yml` no corre en el pull request y no toma capturas.
La mutación mantiene su umbral y solo corre si el diff tiene código mutable.
La cobertura del diff es `scripts/check-diff-coverage.mjs`.
Sin lcov ese gate sale distinto de cero.

`pnpm metrics` lee la rama `metrics` (`git fetch origin metrics`) y muestra el top y la tendencia. No commitees docs/metrics/runs.jsonl ni .specify/telemetry/runs.jsonl: están en `.gitignore` y no van en las ramas de trabajo ni en main o master. El workflow semanal los publica solo en la rama `metrics`. `docs/metrics/harness.md` en el esqueleto es la plantilla. `no-magic-numbers` es error y `pnpm lint:fast` usa `--deny-warnings`.
`pnpm metrics:pr` imprime la tabla de lint para el cuerpo del pull request.
Pegala ahí al abrirlo.

Prohibido esquivar un gate. Hay que arreglar la causa. `scripts/check-gate-gaming.mjs` mira el diff del PR. Una excepción va en el cuerpo del pull request, en la sección Excepciones de gates, con el archivo y el motivo.

Cada criterio de aceptación lleva un id `AC-01`. El test lo cita en el nombre o con `// covers: AC-01`. `scripts/check-spec-traceability.mjs` falla si falta un test o si el id no está en la spec. Una dependencia nueva, directa o transitiva, tiene que existir en npm, llevar 30 días publicada y usar una licencia de `quality-gates.json`. `scripts/check-new-deps.mjs` lo comprueba contra el merge-base. La misma sección de excepciones justifica un paquete.

## Logs

La API loguea con `nestjs-pino` y pino, en JSON. El nivel es `LOG_LEVEL`. `pino-pretty` solo en desarrollo. `LOG_FILE` vacío no escribe archivo. Si LOG_FILE tiene una ruta, pino también escribe JSON ahí con `pino-roll`, rotación diaria y `LOG_FILE_RETENTION_DAYS` (14 si queda vacío). La carpeta de logs no se versiona. Cada request lleva `X-Request-Id` (el entrante, si es un UUID, o uno nuevo) en el log y en la respuesta. Se ocultan password, token, authorization, cookie, set-cookie, rut, email y refreshToken en cualquier anidación. Login, cambio de roles o permisos y borrados pasan por `emitAudit` con actor, acción, recurso, resultado y requestId, sin datos personales en claro. Prohibido `console.*` en `apps/api/src` y `apps/web/src` (los tests y `scripts/` no). `no-magic-numbers` es error. `pnpm lint:fast` usa `--deny-warnings`. Un número va en una constante con nombre (`DEFAULT_LOG_FILE_RETENTION_DAYS`), no dentro de `Number("14")` ni `parseInt("14")`.

Dos bucles de lint:

- El rápido, sobre los archivos tocados: `pnpm exec oxlint` (menos de 200 ms).
- Al cerrar cada tarea: ESLint sobre los tocados y después `pnpm verify`. El CI hace lo mismo.

Cada feature marca al menos su flujo principal con `@critical` en Playwright.

## No negociable

Solo librerías de esta lista:
`.specify/presets/mas-stack-nestjs-react/templates/approved-libraries.md`.
Si no está ahí, no la agregues.
La autorización de la API es `@casl/ability` 7.1.3, junto a los guards.

No desactives una regla `mas/*`.
No subas un conteo de `quality-baseline.json`.
Si un conteo baja, actualizalo en el mismo pull request.
En el diff, las reglas de adopción son error.
El script es `scripts/check-diff-quality.mjs`.

En código nuevo, el lint ya corta estos límites:

- `mas/max-callable-params`
- `sonarjs/cognitive-complexity`
- `max-lines-per-function`

Líneas y ramas nuevas: 80 %.
No hay umbral global.

## Seguridad

No dejes secretos en el árbol.
El workflow `.github/workflows/gitleaks.yml` los rechaza.
Cada variable leída está en `.env.example`.
Lo exige `scripts/check-env-example.mjs`.
No entres a servidores ni a bases que no sean el Postgres local.

## Dónde mirar

No copies estas guías. Abrí la que toque el cambio.

- Constitución: `.specify/memory/constitution.md`
- Contexto: `.specify/memory/stack-context.md`
- Seguridad: `.specify/memory/security-guidelines.md`
- Librerías: `.specify/presets/mas-stack-nestjs-react/templates/approved-libraries.md`
- Tabular: `.specify/presets/mas-stack-nestjs-react/templates/common-modules/tabular-import.md`
- Archivos: `.specify/presets/mas-stack-nestjs-react/templates/common-modules/file-upload.md`
- Correo: `.specify/presets/mas-stack-nestjs-react/templates/common-modules/mail.md`

El detalle de cada paquete está en estos tres archivos:

- `apps/api/AGENTS.md`
- `apps/web/AGENTS.md`
- `packages/contracts/AGENTS.md`
