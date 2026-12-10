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
