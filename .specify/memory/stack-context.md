# Stack Context: NestJS + React (API + SPA)

## Core Constraints


### Monorepo Structure
- The project is a monorepo with `apps/api` (NestJS) and `apps/web` (React + Vite) as separate applications.
- Shared Zod schemas and contracts live in `packages/contracts`; this is the ONLY coupling between API and Web.
- Each app has independent build, test, and deployment pipelines.

### Package Manager: pnpm
- pnpm is the package manager and build tool; do NOT use npm or yarn.
- `pnpm-workspace.yaml` defines workspaces: `apps/*` and `packages/*`.
- Root `package.json` must have `packageManager: 'pnpm@X.Y.Z'` (exact version). Node 25+ does not bundle Corepack (the `node-v26.13.1` tarball has no `bin/corepack`; Node 24 still does). Do not install Corepack into `/usr`. On Linux and macOS set a user prefix first: `npm config set prefix ~/.local` and put `~/.local/bin` on `PATH`, or install Node with nvm (which keeps globals under the user nvm directory). On Windows use nvm-windows or `npm config set prefix %USERPROFILE%\.local` and add that directory to the user PATH. Then `npm i -g corepack@latest && corepack enable`. Installing that exact `pnpm@X.Y.Z` globally with the same prefix is the alternative.
- `pnpm-lock.yaml` must be committed; CI uses `pnpm install --frozen-lockfile`.
- Internal packages use workspace protocol: `"@project/contracts": "workspace:*"`.
- Run scripts with `pnpm -r` (recursive all) or `pnpm --filter <app>` (single workspace).

#### pnpm allowBuilds (pnpm 10+, required)
- Commit `pnpm-workspace.yaml` with an explicit `allowBuilds` map. pnpm 10+ and pnpm 12 fail the install when a package has a lifecycle script and is absent from `allowBuilds` (for example `@scarf/scarf`). `pnpm approve-builds --all` writes `false` for every package and blocks required scripts (Prisma engines, argon2, esbuild). Set each entry by hand.
- ```yaml
- packages:
  - apps/*
  - packages/*
- allowBuilds:
-   prisma: true
-   '@prisma/engines': true
-   argon2: true
-   esbuild: true
-   '@swc/core': true
-   msw: true
-   '@scarf/scarf': false
- ```
- When install fails because a new package is not in the map, add that package in the same commit: `true` only if the project needs its install script, `false` for telemetry-only scripts such as `@scarf/scarf`. Do not run `pnpm approve-builds --all`.

#### Dependency versions (do not invent them)
- Do not write version numbers into `package.json` from memory or from this document. Copy `package.json` and `pnpm-lock.yaml` from `.specify/reference/`. Do not run `npm view` to pick versions. `prisma` and `@prisma/client` MUST stay the same exact stable 7.x version already in that lockfile.

#### TypeScript peer exception
- `typescript-eslint` may reject the absolute latest TypeScript. The reference lockfile already pins the highest stable TypeScript that satisfies that peer range. Do not run `npm view` to choose another. This is the only allowed departure from latest stable for application code, and it is not a downgrade below the peer range.
- `scripts/check-casl.ts` is a second documented pin: run it with the latest TypeScript 5.x stable (`typescript@5`, exact `5.9.3` as of 2026-11-13). TypeScript 7's package root does not export `createSourceFile`, so the script cannot import the compiler API from `typescript@7`. Keep the application on the typescript-eslint peer. Review this pin when a stable TypeScript release exports an equivalent parser; do not switch the script to a prerelease to get that API.

### Version Policy (CRITICAL — Read Before Any Downgrade)

#### Minimum Required Major Versions
- | Package | Minimum Major | Verified Latest Stable |
- |---------|---------------|------------------------|
- | @nestjs/core | 12 | 12.5.0 |
- | prisma / @prisma/client | 7 | 7.10.1 |
- | zod | 4 | 4.6.7 |
- | react | 19 | 19.3.1 |
- | @casl/ability | 7 | 7.1.2 |
- | @tanstack/react-table | 9 | 9.3.1 |
- | @tanstack/react-router | 1 | pinned in the reference lockfile |
- | @tanstack/react-query | 5 | pinned in the reference lockfile |
- | madge | 8 | pinned in the reference lockfile |
- | typescript | peer of typescript-eslint | highest stable inside the peer range |

#### NEVER Downgrade Major Versions
- **PROHIBITION**: Downgrading to a lower major version (e.g., NestJS 12 → 11, Prisma 7 → 6, Zod 4 → 3, React 19 → 18) is FORBIDDEN without explicit written approval.
- If an AI agent or tool suggests a version 'does not exist' or proposes a downgrade, STOP and verify:
- 1. Run `npm config get registry` — must show `https://registry.npmjs.org/`
- 2. Run `npm view <package> dist-tags` — shows all dist-tags including `latest`
- 3. Run `npm view <package> version` — shows the current `latest` version
- 4. Paste the full output as evidence in the conversation
- 5. If the version exists on npmjs.org, the issue is local (proxy, cache, network) — do NOT downgrade
- 6. Ask for human review before proceeding with any version change

#### Version Verification Commands
- ```bash
- npm config get registry  # Must be https://registry.npmjs.org/
- npm view @nestjs/core dist-tags version
- npm view prisma dist-tags version
- npm view zod dist-tags version
- npm view react dist-tags version
- npm view @casl/ability dist-tags version
- npm view madge dist-tags version
- ```

#### General Version Rules
- New projects copy the exact `package.json` files and `pnpm-lock.yaml` from `.specify/reference/`. Those versions already passed CI. Do not resolve a fresh set at implementation time.
- Renovate updates versions only in that skeleton, through a pull request that must pass the NestJS React smoke workflow. That is how this stack stays on the latest stable set.
- Install latest STABLE versions of all packages when updating the skeleton (never beta/rc/canary/next).
- npm `latest` dist-tag can point to a prerelease: check `npm view <pkg> dist-tags versions` and reject any version with a `-rc`/`-beta`/`-alpha`/`-dev`/`-canary` suffix.

#### Node.js Active LTS (STRICT — index.json is the only source)
- The single source of truth is `https://nodejs.org/dist/index.json`. Do not use memory, release blogs, or other nodejs.org prose pages. Do not use Current, odd-numbered, alpha, beta, or rc releases.
- Algorithm: take the entries whose `lts` field is not `false`, then pick the one with the highest version (semver). The file is sorted newest first, so that entry is the first whose `lts` is not `false`. Its `version` (strip the leading `v`) is the exact pin for `.nvmrc`. Its major is the pin for `engines.node`, `@types/node`, CI, Docker, and the README.
- One-liner (prints exact version, then major):
- ```bash
- curl -s https://nodejs.org/dist/index.json | node -e 'let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{const hit=JSON.parse(s).find(e=>e.lts!==false);if(!hit){console.error("no Active LTS");process.exit(1)}const exact=hit.version.replace(/^v/,"");console.log(exact);console.log(exact.split(".")[0])})'
- ```
- jq equivalent: `curl -s https://nodejs.org/dist/index.json | jq -r 'first(.[] | select(.lts != false)) | .version | ltrimstr("v")'`.
- As of 2026-11-13 that entry is Node 26 (codename Lithium, exact `26.13.1`); Node 22 is Maintenance LTS, not Active. The major changes; the rule is the index, not a hardcoded `26`.
- Pin that result everywhere, and keep the pins consistent:
  - `.nvmrc` is mandatory and contains the exact version (example for that date: `26.13.1`).
  - Root `engines.node` is `>=<major>` (example: `">=26"`).
  - `@types/node` matches that same major.
  - CI (`actions/setup-node` with `node-version-file: .nvmrc`, or the same major) and Docker (`node:<major>-alpine@sha256:<digest>`) use that major.
  - README requirements state that major.
- `/speckit.analyze` runs before implement and is read-only, so a missing `.nvmrc` is not by itself CRITICAL. It marks **CRITICAL** (not a warning) when `tasks.md` has no setup task that creates `.nvmrc` with the exact version from this algorithm. When `.nvmrc` already exists, a major that differs from the index-resolved Active LTS is **CRITICAL**. The same CRITICAL applies when an existing `engines.node`, `@types/node`, CI, Docker, or README major differs.
- Lock exact versions via `pnpm-lock.yaml`, exact pnpm version in `packageManager`, and the index-resolved Active LTS in `engines` and `.nvmrc`.
- Docker base image: that same Active LTS major pinned with digest (`node:<lts-major>-alpine@sha256:<digest>`), never a floating tag.

#### Prisma 7.x and the Active LTS (known warning, not a blocker)
- Resolve the latest Prisma 7 stable with `npm view prisma@7 version` (and the matching `@prisma/client`). Reject any prerelease suffix. Do not use the npm `latest` tag and do not install Prisma 8 release candidates.
- That stable release's `engines.node` (verified on 7.10.1) is `^20.19 || ^22.12 || >=24.0`. The Active LTS major from `index.json` satisfies `>=24.0` when that major is 24 or higher (Node 26 does).
- The Prisma CLI preinstall uses a narrower table (`20.19+`, `22.12+`, `24.0+`). A Node major above 24 prints `Prisma only supports Node.js versions 20.19+, 22.12+, 24.0+` with `console.warn` and continues. A major that is missing from that table and is not higher calls `process.exit(1)`.
- Treat the Node 26 line as a known warning. Do not change `.nvmrc` to an older LTS to silence it. `pnpm verify` and CI MUST NOT fail because that warning is present.
- Renovate or Dependabot keeps packages on latest stable (no prereleases); review and merge promptly.
- When peer dep conflicts arise, pick newest mutually compatible stable set. pnpm 12 ignores `package.json#pnpm.peerDependencyRules`. Document the exception under `peerDependencyRules.allowedVersions` in `pnpm-workspace.yaml`.

### Prisma Version Policy (Critical)
- **Required**: Use Prisma 7.x stable (the version `npm view prisma version` returns when it has no prerelease suffix) with `prisma-client` generator and `@prisma/adapter-pg` driver adapter for NestJS 12 ESM + SWC projects.
- Pin Prisma to that exact stable version; `prisma` and `@prisma/client` MUST be the same exact version.
- NEVER install with `prisma@latest`—npm's `latest` dist-tag can point to a prerelease (e.g., `8.0.0-rc.33`). Always specify an explicit stable version.
- IGNORE the CLI 'update available' banner if it points to an RC/prerelease version; only update when the new version is stable.
- Prisma 8 adoption: only after it ships stable, via a Renovate major-upgrade PR with explicit migration review.

#### Prisma 7.x ESM + SWC Configuration (Mandatory)
- **prisma/schema/base.prisma**: `generator client { provider = "prisma-client" output = "../../src/generated/prisma" moduleFormat = "esm" importFileExtension = "js" }` — note: `importFileExtension` is `"js"` without leading dot. Domain models live in sibling files, not in `base.prisma`.
- `datasource db { provider = "postgresql" }` — no `url` in schema; configure via `apps/api/prisma.config.ts` (package root). Prisma 7 does not load `apps/api/prisma/prisma.config.ts`.
- **apps/api/prisma.config.ts** (Prisma 7.10.1): `schema: 'prisma/schema'` (one `.prisma` file per domain, generator only in `base.prisma`). Pass `schema` and `migrations.path` as absolute paths (`path.join(import.meta.dirname, 'prisma/schema')` and `path.join(import.meta.dirname, 'prisma/migrations')`). With a schema directory, a missing or relative migrations path makes `migrate deploy` print `No migration found` and exit 0. `datasource.url` is `DATABASE_URL` when that variable is a non-empty string. An empty string is unset and MUST NOT fall through to `SEED_DATABASE_URL`. `migrations.seed` is `node --import tsx prisma/seed.ts`. Do not set `migrate.adapter`. The driver adapter is constructed in `PrismaService` (`new PrismaPg(pool)`), not in the config file. Migrate the second database by running migrate again with `DATABASE_URL` set to the e2e URL.
- **PrismaService**: Create `pg.Pool`, wrap with `PrismaPg` adapter, pass to `new PrismaClient({ adapter })`. Import from generated path: `import { PrismaClient } from '../../generated/prisma/client.js';`
- **Dependencies**: install `prisma`, `@prisma/client`, and `@prisma/adapter-pg` at the same exact stable version from `npm view`, plus `pg` and dev `@types/pg`. Do not paste a version guessed from this document.
- **Build**: with `tsconfig.build.json` `rootDir: src` (and generator output `src/generated/prisma`), `nest build` emits `dist/generated/prisma/client.js`. Verify that file exists. Do not look for `dist/src/generated/prisma/client.js`.
- **Test database reset**: do NOT run `prisma migrate reset` (the AI-agent consent guard blocks it). Reset with `prisma migrate deploy` plus `TRUNCATE ... RESTART IDENTITY CASCADE` (or `prisma db execute`) against the test database.
- **Seed**: `node --experimental-strip-types` does not resolve the generated client's `.js` specifiers to `.ts`. Depend on `tsx` and set `migrations.seed` to `node --import tsx prisma/seed.ts`. When `SEED_DATABASE_URL` is set it MUST differ from `DATABASE_URL` and the seed uses only that variable. A blank value is unset. Then `pnpm db:setup` and `pnpm db:seed` use `DATABASE_URL` only if the host is `127.0.0.1`, `localhost`, or `::1`; any other host is refused. CI sets a distinct `SEED_DATABASE_URL`. The seed is not a production deploy step. `prisma migrate` does not read `SEED_DATABASE_URL`.

#### Scripts Configuration (Mandatory)
- `apps/api/nest-cli.json` MUST set `compilerOptions.builder` to `"swc"` and `compilerOptions.typeCheck` to `true`. `.swcrc` MUST set `jsc.transform.legacyDecorator` and `jsc.transform.decoratorMetadata` to `true`, and `module.type` to `"es6"`.
- **`dev` script**: MUST be `nest start --watch`. The Nest CLI compiles with that SWC builder (it emits decorator metadata). It MUST NOT be `tsx src/main.ts`, `ts-node`, or `node --experimental-strip-types src/main.ts`. Those runners do not emit `emitDecoratorMetadata`, so Nest dependency injection fails.
- **`build` script**: MUST be `nest build` (plain, no pre/post hooks that modify output).
- **`start:e2e` script**: MUST build with SWC and then run the compiled entry: `nest build && node dist/main.js`. API e2e and the Playwright `webServer` API process MUST use `start:e2e` (or `node dist/main.js` after `nest build`). They MUST NOT start the API with `tsx`.
- **`openapi:generate`**: MUST run the SWC build, then set `OPENAPI_GENERATE=1` in the same process before importing the compiled entry. Example bootstrap (`dist/openapi-run.js`, compiled from a `.ts` file): `process.env.OPENAPI_GENERATE = '1'; await import('./main.js');`. A shell prefix is valid only when it is applied to `node dist/...` after `nest build`, never to `tsx src/main.ts`. `main.ts` reads `process.env.OPENAPI_GENERATE` only after that assignment.
- **PROHIBITED**: Scripts that post-process generated or compiled code to fix imports (e.g., `fix-prisma-imports.ts`, `fix-esm-imports.sh`). If imports fail, the root cause is incorrect generator config (`importFileExtension` missing or wrong) or missing `.js` extensions in source imports—fix the source, not the output.
- **PROHIBITED**: `tsx src/main.ts` (and any tsx launch of the Nest process) for dev, e2e, or OpenAPI. `tsx` remains allowed only for `prisma.seed` (`node --import tsx prisma/seed.ts`).

### NestJS 12 ESM and SWC Requirement
- NestJS 12 is ESM-only: `"type": "module"` in `apps/api/package.json`, Vitest as test runner (not Jest).
- SWC is REQUIRED for decorator metadata emit (tsx/esbuild/Vite do not emit decorator metadata, causing DI failures like `ConfigService undefined`).
- Development, e2e, and OpenAPI generation run on the SWC build (`nest build` / `nest start --watch`) with `builder: swc` and `typeCheck: true`.
- Fallback: explicit `@Inject(ConfigService)` on constructor parameters when decorator metadata is unavailable (not recommended as primary approach).

#### Internal packages at runtime
- `packages/contracts` (for example `@demo/contracts`) is TypeScript that imports with `.js` specifiers. Node cannot load those `.ts` files from `dist/main.js`. The package MUST have a build (`tsc` or SWC) and `package.json` `exports` MUST point at the compiled `.js` (and `.d.ts`), not at `.ts` sources. `dev`, `start:e2e`, and `openapi:generate` MUST build `packages/contracts` before starting or importing the API. `packages/ui` stays source-only for Tailwind.

#### ESM Type Imports (Critical)
- In ESM with SWC, TypeScript types are erased at compilation. Import interfaces and types with `import type` to avoid runtime errors:
- `import type { Request, Response } from 'express';` (not `import { Request, Response }`).
- `import { Controller } from '@nestjs/common';` for values, `import type { CurrentUserData } from './decorator.js';` for types.
- Mixed imports: `import { SomeClass } from 'module'; import type { SomeType } from 'module';` on separate lines.

#### nestjs-i18n Asset Configuration
- nestjs-i18n requires translation files in `dist/i18n/`. Configure `nest-cli.json` to copy assets: `compilerOptions: { assets: ['i18n/**/*'], watchAssets: true }`.
- Create `src/i18n/<locale>/<namespace>.json` files (e.g., `src/i18n/es/common.json`); NestJS CLI copies them to `dist/i18n/` during build.

#### nestjs-zod Peer Dependency Exception
- Known exception: `nestjs-zod`, `nestjs-pino`, `nestjs-i18n`, `@nestjs/config`, `@nestjs/passport`, `@nestjs/jwt` peers declare `@nestjs/common ^10||^11` and `@nestjs/swagger` up to `^11`; allow NestJS 12 and Swagger 12 in `pnpm-workspace.yaml` under `peerDependencyRules.allowedVersions` (pnpm 12 ignores the same key in `package.json`).
- Required CI smoke test (until upstream widens peers): verify `ZodValidationPipe`, `ZodSerializerInterceptor`, `@ZodResponse`, `cleanupOpenApiDoc`, and `openapi:generate` all work on NestJS 12.
- Date codec smoke test: confirm `createZodDto(schema, { codec: true })` correctly encodes `Date` objects from Prisma to ISO strings in responses.
- Add to `pnpm-workspace.yaml` `peerDependencyRules.allowedVersions`: `{ '@nestjs/common': '^12', '@nestjs/core': '^12', '@nestjs/swagger': '^12' }`. Do not put that map in `package.json#pnpm`.

### Authorization (see security-guidelines.md for details)
- Custom `AuthzModule` with `@Can('category:action')` decorator + `PermissionsGuard` wired to `@casl/ability` v7+ and `@casl/prisma`; permission manifests per domain.
- Prisma abilities: `createPrismaAbility` from `@casl/prisma`. `@casl/ability` 7.1.3 does not export `PureAbility`. Type the ability as `ReturnType<typeof createPrismaAbility>`. With a custom client output, import `accessibleBy` from `@casl/prisma` (or `@casl/prisma/runtime` when the package root does not see that client). Call `accessibleBy(ability, action).ofType('Note')`.
- `contains` filters do not escape LIKE wildcards. Use `escapeLike` so a search for `%` or `_` is literal: `term.replace(/[\\%_]/g, (char) => '\\' + char)` and pass that string to `contains`.
- Record-level (`accessibleBy().ofType()`) and field-level filtering; audit all permission changes. Frontend `@casl/react` is UI-only.

### Validation (see security-guidelines.md for details)
- Zod v4.2+ is the ONLY validation library; shared schemas in `packages/contracts` are the SINGLE SOURCE OF TRUTH.
- Validate on BOTH frontend (UX) and backend (authoritative); `nestjs-zod` + `ZodValidationPipe`; RFC 9457 errors.

### REST API with OpenAPI
- REST with `@nestjs/swagger` + `nestjs-zod`; URI versioning (`/api/v1`); `openapi-diff` in CI for breaking changes.
- RFC 9457 Problem Details for errors; typed frontend client generated from OpenAPI.

### MCP Support
- Official `@nestjs/mcp` package (>=0.0.4) with HTTP transport under `/api/v1/mcp`; MCP tools in domain modules calling services (not Prisma directly).
- `@nestjs/mcp/testing` imports `@modelcontextprotocol/client` without declaring it. `apps/api` MUST list `@modelcontextprotocol/client` as an explicit `devDependency` at the latest stable version from `npm view @modelcontextprotocol/client version` (reject prereleases). Add a one-line comment in `apps/api/package.json` or the task notes: required because `@nestjs/mcp/testing` does not depend on it.
- Auth: Bearer JWT via the same `JwtStrategy` used for REST; production may use OAuth 2.1 with `AuthInfo` from `@modelcontextprotocol/server` (includes `expiresAt`).
- `McpModule.forRoot({ decorators: [Public(), SkipCsrf()] })` is mandatory. The global `CsrfGuard` otherwise runs first and a missing token returns 403 instead of 401.
- Reference pattern for `@nestjs/mcp` 0.0.4: the global `JwtAuthGuard` MUST return true when `context.getType() !== 'http'` so it does not intercept the MCP transport. MCP auth is the module `auth.verifier` (Bearer). `@Tool` `inputSchema` MUST be a Zod 4 object schema the SDK can convert (`~standard.jsonSchema`); a schema that throws while the tool is registered fails before the handler and is invalid. Insufficient scope is the MCP HTTP 403 with `error="insufficient_scope"` and `WWW-Authenticate` (the `@Tool({ scopes })` check), not an HTTP problem-details body from the REST filter.
- The global exception filter MUST rethrow when the host context is not HTTP so MCP errors are not rewritten as HTTP problem details.
- Same `@Can()` decorator + `PermissionsGuard` as REST for authorization.
- MCP tests have two layers: `@Tool({ scopes })` denial is HTTP 403 with `insufficient_scope` via supertest. `@Can()` denial through `connectMcpClient` returns a result with `isError: true` (the call does not reject).

### Modular API Architecture (`apps/api`)
- One NestJS module per bounded context: `src/modules/<domain>/` with controller, service, DTOs, MCP tools, repository, tests.
- Modules expose only public API via barrel `index.ts`; no cross-module internal imports; use events for decoupling.
- Prisma exclusive ORM; soft delete default; comprehensive auditing mandatory; TypeScript strict mode.

### Modular Frontend Architecture (`apps/web`)
- React + Vite + TypeScript strict (`no any`); feature-based structure: `src/features/<domain>/` with components, hooks, api, routes, locales, tests.
- TanStack Router: file-based routing with `autoCodeSplitting` and `createLazyFileRoute`; typed search params via `validateSearch` with Zod; loaders call `queryClient.query(options)` (React Query deprecates `ensureQueryData` and `prefetchQuery`; `no-deprecated` fails lint). Non-blocking preload: `void queryClient.query(options).catch(() => undefined)`.
- TanStack Query: all API caching, mutations, invalidations; NEVER duplicate server data into Zustand or global stores.
- Zustand for ephemeral UI state only (modals, sidebars, filters); React Context strictly for static DI (Auth user, Theme, Locale).

### TanStack Table v9 (BREAKING CHANGES from v8)
- TanStack Table v9 introduces a completely new feature-based API. **Do NOT use v8 patterns.**

#### v9 API vs v8 API — Key Differences
- | v8 (DO NOT USE) | v9 (REQUIRED) |
- |-----------------|---------------|
- | `useReactTable({ data, columns, getCoreRowModel: getCoreRowModel() })` | `useTable({ features, data, columns })` |
- | `getCoreRowModel()`, `getSortedRowModel()` | `stockFeatures` + `createCoreRowModel<StockFeatures, T>()` |
- | `createColumnHelper<T>()` | `createColumnHelper<typeof features, T>()` (new generics) |
- | Columns with `accessorFn` | Columns as object literals with `accessorKey` preferred |

#### v9 Feature-Based Setup (Required Pattern)
- ```typescript
- import { QueryClient } from '@tanstack/query-core';
- import { useTable, flexRender, type ColumnDef } from '@tanstack/react-table';
- import { stockFeatures, createCoreRowModel } from '@tanstack/table-core';
- 
- type Cliente = { id: number; nombre: string; email: string };
- 
- const features = {
-   ...stockFeatures,
-   coreRowModel: createCoreRowModel<typeof stockFeatures, Cliente>(),
- };
- 
- // Columns as object literals with accessorKey (simpler, better types)
- const columns: ColumnDef<typeof features, Cliente>[] = [
-   { accessorKey: 'id', header: 'ID' },
-   { accessorKey: 'nombre', header: 'Nombre' },
-   { accessorKey: 'email', header: 'Email' },
- ];
- 
- // useTable, NOT useReactTable
- const table = useTable({ features, data, columns });
- ```

#### createColumnHelper Warning
- **`createColumnHelper` in v9 requires new generic parameters.** Without them, you get complex type errors.
- If you use it, you MUST pass both generics: `createColumnHelper<typeof features, RowType>()`.
- **Prefer object literals with `accessorKey`** — simpler and avoids the generic complexity.

#### Rendering
- `table.getHeaderGroups()`, `table.getRowModel()`, `row.getVisibleCells()`, `flexRender(cell.column.columnDef.cell, cell.getContext())`.

#### Legacy Mode
- Avoid `useLegacyTable`—it exists for v8 migration but is not exported from the main package in 9.3+; use the native v9 API with `stockFeatures`.
- TanStack Virtual MANDATORY for lists/tables with > 50 items on screen.
- React Hook Form + `@hookform/resolvers/zod`; share Zod schemas from `packages/contracts` across forms, API responses, MCP tool input contracts.
- Tailwind CSS + shadcn/ui from `packages/ui`; i18next + react-i18next with namespaces per feature; `Intl` API for locale-aware formatting.

### Tailwind 4 Monorepo Configuration (CRITICAL)
- With `@tailwindcss/vite` (Tailwind 4), the entry CSS (`apps/web/src/index.css`) MUST declare `@source` for external packages:
- ```css
- @import 'tailwindcss';
- @import 'tw-animate-css';
- @import 'shadcn/tailwind.css';
- @source '../../../packages/ui/src';
- @theme inline {
-   --color-destructive: var(--destructive);
- }
- :root {
-   --destructive: oklch(0.505 0.213 27.518); /* red 700: AA on the light tint */
- }
- ```
- Default radix-nova `--destructive` on a 10% tint is about 4:1 and fails WCAG 2.1 AA. Ship the darker token above.
- Do not enable sonner `richColors`: the colored toast is about 4.25:1. Use the neutral toast.
- Without `@source`, Tailwind 4 only scans the local `apps/web/src` directory, and classes used in `packages/ui` will NOT be generated—the UI renders unstyled even though all gates pass.
- **Verification**: After build, confirm classes unique to `packages/ui` appear in the CSS output (e.g., Button's `bg-primary`).

### Module Boundaries and CI
- Flat config is `eslint.config.js`, not `.eslintrc.cjs`. Enforce boundaries with `eslint-plugin-boundaries`: `apps/api` and `apps/web` never import each other; `apps/api` does not import `@demo/ui`; `packages/contracts` imports no app. Shared types and schemas go in `packages/contracts`. Detect cycles with `madge --circular --exclude '**/generated/prisma/**'` (Prisma 7 client has internal cycles); all gates must pass before merge.
- Controllers (`*.controller.ts`) and MCP tools (`apps/api/src/mcp/**`) must not touch Prisma (`PrismaClient`, `@prisma/client`, the generated client, or `PrismaService`). Move the query to the domain service.
- `process.env` and `requiredEnv` are read only in `apps/api/src/config`. Zod validation runs when Nest creates the global `ConfigService` (`NestFactory.create`), not at import. `@nestjs/config` `ConfigModule.forRoot` reads the environment as soon as it is called, so do not call it from a module decorator. Add the variable to the config module and to `.env.example`, then inject `ConfigService`. Also allowed: `prisma.config.ts`, `prisma/database-url.ts`, `scripts/**`, and e2e configs (`*.e2e.ts`, `e2e/**`, `playwright.config.ts`, `vitest.e2e.ts`, and `vite.config.ts` for `API_PROXY_TARGET`).
- `useEffect` is forbidden in product code and allowed only in `apps/web/src/shared/hooks/**`. Server state goes through TanStack Query.
- `eslint-disable` requires a justification or ticket after `--`. `@ts-ignore` and `@ts-expect-error` require a description (`@typescript-eslint/ban-ts-comment`). `@eslint-community/eslint-plugin-eslint-comments` enforces `require-description`. Disabling `no-explicit-any` is forbidden outright.

### ESLint Configuration (TypeScript Strict Mode — MANDATORY)
- **This stack enforces TypeScript strict mode with ZERO `any` tolerance.** ESLint configuration MUST follow these rules exactly.

#### Required Configuration
- `tsconfig.json` includes the whole package (src, tests, e2e) so the editor and `parserOptions.projectService: true` typecheck tests. `tsconfig.build.json` extends it with `rootDir`/`include` limited to `src` and is what `nest build` uses. A single `tsconfig.json` that excludes tests leaves `projectService` without types for specs.
- ```javascript
- // eslint.config.js (flat config, ESM)
- import eslint from '@eslint/js';
- import tseslint from 'typescript-eslint';
- 
- export default tseslint.config(
-   eslint.configs.recommended,
-   ...tseslint.configs.strictTypeChecked,  // NOT just 'recommended'
-   {
-     languageOptions: {
-       parserOptions: {
-         projectService: true,  // REQUIRED for type-aware linting
-         tsconfigRootDir: import.meta.dirname,
-       },
-     },
-     rules: {
-       '@typescript-eslint/no-explicit-any': 'error',  // MANDATORY - cannot be 'off' or 'warn'
-       '@typescript-eslint/no-unsafe-assignment': 'error',
-       '@typescript-eslint/no-unsafe-member-access': 'error',
-       '@typescript-eslint/no-unsafe-call': 'error',
-       '@typescript-eslint/no-unsafe-return': 'error',
-       '@typescript-eslint/no-unsafe-argument': 'error',
-     },
-   },
-   {
-     // ONLY generated files are ignored — nothing else
-     ignores: [
-       '**/routeTree.gen.ts',
-       '**/generated/prisma/**',
-       '**/dist/**',
-       '**/node_modules/**',
-     ],
-   },
- );
- ```

#### Prohibited Configurations
- **NEVER set these rules to 'off' or 'warn':**
  - `'@typescript-eslint/no-explicit-any': 'off'` — FORBIDDEN
  - `'@typescript-eslint/no-explicit-any': 'warn'` — FORBIDDEN
  - `// eslint-disable-next-line @typescript-eslint/no-explicit-any` — FORBIDDEN
  - `/* eslint-disable @typescript-eslint/no-explicit-any */` — FORBIDDEN, even when the comment has a justification
- **Alternative to `recommendedTypeChecked`:** If using `recommendedTypeChecked` instead of `strictTypeChecked`, you MUST explicitly set all `no-unsafe-*` rules to 'error'.

#### Prisma Json Fields (avoiding `any`)
- Prisma `Json` fields return `Prisma.JsonValue` (which includes `null`). For input, use `Prisma.InputJsonValue`:
- ```typescript
- import { Prisma } from './generated/prisma/index.js';
- 
- // For audit snapshots or JSON fields:
- const snapshot: Prisma.InputJsonValue = { field: 'value', nested: { data: 123 } };
- await prisma.auditLog.create({ data: { snapshot } });
- 
- // For reading JSON with type assertion (after validation):
- const data = record.jsonField as Prisma.JsonObject;
- ```
- **NEVER use `any` for JSON fields.** Use `Prisma.InputJsonValue`, `Prisma.JsonValue`, `Prisma.JsonObject`, or `Prisma.JsonArray`.

### Contrast with Laravel + Inertia
- NestJS + React is a decoupled architecture (API + SPA); choose Laravel + Inertia for server-driven apps where SSR is preferred.

## Typical Risks

- Type safety gaps between Prisma, DTOs, API responses, and generated frontend types.
- Auth/CORS/CSRF/cookie misconfiguration leaving endpoints vulnerable.
- Migration drift between environments; N+1 queries and unbounded result sets.
- Frontend-backend contract drift when OpenAPI is not regenerated.
- Module boundary erosion and circular dependencies preventing independent evolution.

## Anti-Patterns

- Do not store auth tokens in localStorage or sessionStorage; use HttpOnly + Secure + SameSite cookies only.
- Do not bypass Prisma with raw SQL unless documented as a deviation; when unavoidable, use `$queryRaw` tagged templates only.
- Do not create scripts that post-process generated or compiled code to fix imports (e.g., `fix-prisma-imports.ts`); fix the generator config (`importFileExtension = "js"`) or add `.js` extensions to source imports instead.
- Do not place authorization logic only in React; the API must enforce all access control.
- Do not return full Prisma models in API responses; always use response Zod schemas with explicit field selection.
- Do not use `prisma db push` in shared environments; always use `prisma migrate deploy` with reviewed migrations.
- Do not commit secrets or use hardcoded credentials; all sensitive configuration comes from environment variables.
- Do not skip OpenAPI client regeneration after API changes; keep frontend types synchronized.
- Do not use `origin: '*'` in CORS when credentials are enabled.

### Authentication Anti-Patterns
- Do not use long-lived access tokens; keep access tokens short (~15 min) with rotating refresh tokens (~7-30 days).
- Do not store refresh tokens in plaintext; store hashed in DB with family tracking for reuse detection.
- Do not use `passport-azure-ad`; it is archived and unmaintained—use a generic OIDC strategy (`openid-client`) for Microsoft Entra ID and Google.
- Do not link IdP accounts by email alone; always use `provider + providerSubject` to prevent account takeover via email reuse across providers.
- Do not auto-provision IdP users without explicit policy; JIT provisioning is disabled by default; configure allowed email domains if needed.
- Do not accept Microsoft tenant `common` without an allowed-tenant whitelist check; restrict to single tenant id or `organizations` with validation.
- Do not use IdP tokens as app sessions; issue your own access/refresh cookies after IdP callback.
- Do not reveal whether email exists in login errors; use generic translatable error messages (i18n, es-CL).
- Do not skip throttling on `/auth/login` and `/auth/reset-password`; apply `@nestjs/throttler` with shared storage (Redis or Postgres) in production — in-memory storage does not work across instances. Read the limit from a Zod-validated env var (for example `LOGIN_THROTTLE_LIMIT`) and raise it in API tests. Playwright authenticates once per role via `storageState` so login is not repeated into HTTP 429.
- Register `ThrottlerGuard` with dependency injection. SWC emits metadata for classes Nest instantiates; `new ThrottlerGuard()` leaves `Reflector` undefined and the guard throws. Import `ThrottlerModule` in the same module and add `{ provide: APP_GUARD, useClass: ThrottlerGuard }` to `providers`. Do not call `app.useGlobalGuards(new ThrottlerGuard(...))`.
- Do not skip auth audit events; login success/failure, refresh token reuse (security event), logout, and identity link/unlink must be logged.
- Do not skip auth tests; unit tests for token rotation/reuse detection and OIDC callback validation (mock IdP); Playwright E2E for local login/logout.

### Package Manager Anti-Patterns
- Do not use npm or yarn; pnpm is the required package manager.
- Do not commit `package-lock.json` or `yarn.lock`; only `pnpm-lock.yaml` is allowed.
- Do not use `npm install` or `yarn install` in CI; use `pnpm install --frozen-lockfile`.
- Do not use `npm audit` or `yarn audit`; use `pnpm audit`.
- Do not use `^` or `~` for internal workspace dependencies; use `workspace:*` protocol.

### Authorization Anti-Patterns
- Do not check role names in code (`if (user.role === 'admin')`); check permissions via `@Can('category:action')`.
- Do not authorize only in the UI with `@casl/react`; the API MUST enforce via `@Can()` and `accessibleBy()`.
- Do not return list queries without `accessibleBy()` filtering; all lists must be filtered by user permissions.
- Do not return fields the user lacks permission to read; apply field-level filtering to all responses.
- Do not accept updates to fields the user cannot modify; filter incoming DTOs by writable field permissions.
- Do not hardcode permissions in code; store in database and load into CASL abilities dynamically.
- Do not skip audit logging for permission changes (role assignments, permission grants/revokes).
- Do not add endpoints or MCP tools without updating the domain's permission manifest (`<domain>.permissions.ts`).
- Do not forget to run `pnpm permissions:sync` after creating or modifying permission manifests.
- Do not declare unused actions in manifests or use undeclared permissions in code; CI must fail for both.

### Validation Anti-Patterns
- Do not use class-validator or class-transformer; Zod v4.2+ is the only validation library.
- Do not use Zod v3; v4.2+ is required for `@nestjs/mcp` and `nestjs-zod` compatibility.
- Do not use `z.date()` in `packages/contracts`; it breaks `z.toJSONSchema()`. Use `z.iso.datetime()` for UTC timestamps.
- Do not disable strict mode on Zod request schemas; unknown keys must be rejected.
- Do not validate only on the frontend; backend MUST re-validate every input—frontend validation is UX only.
- Do not duplicate validation rules outside `packages/contracts`; diverging hand-written rules cause bugs.
- Do not skip query/param/header validation; use Zod schemas for all input surfaces, not just body.
- Do not return unvalidated data from services; define response schemas and validate outputs match.
- Do not ignore RFC 9457 field errors on frontend; map server `errors` array to form field errors via `setError()`.

### Soft Delete Anti-Patterns
- Do not use hard delete (`prisma.model.delete()`) without explicit justification; use soft delete by default.
- Do not query without the soft delete filter; Prisma Client extension should filter `deletedAt: null` by default.
- Do not bypass the Prisma Client extension to perform raw deletes; all deletes go through the soft-delete extension (hard delete only via the audited CLS `softDelete.hardDelete` flag).
- Do not forget to handle cascades; soft-deleting a parent must soft-delete or detach children consistently.
- Do not create unique constraints without partial indexes (`WHERE deletedAt IS NULL`) to allow re-use of soft-deleted values.
- Do not allow restore without the `<category>:restaurar` permission; it is a separate audited action.
- Do not allow hard delete without the `<category>:eliminar_permanente` permission and audit logging.

### Auditing Anti-Patterns
- Do not ship features without audit trail; every create, update, delete, restore, and sensitive action must be logged.
- Do not log passwords, tokens, secrets, or PII unmasked; apply field-level masking rules for sensitive data.
- Do not allow updates or deletes on the `AuditLog` table; it must be append-only for integrity.
- Do not bypass the audit interceptor/extension; all audited actions must flow through the `audit` module.
- Do not forget to declare audited actions when adding new features; plan checks must verify audit coverage.
- Do not expose audit logs without permission; `auditoria:ver` and `auditoria:exportar` are separate permissions.
- Do not skip auditing for MCP tool calls; they are as important as REST endpoints.
- Do not ignore retention policy; configure appropriate retention and archival for audit records.

### Performance Anti-Patterns
- Do not query inside loops (N+1); load relations with `include`/`select` or batch with `findMany({ where: { id: { in: ids } } })`.
- Do not load full entities when only a subset of fields is needed; always use explicit `select`.
- Do not omit indexes on columns used in `WHERE`, `ORDER BY`, or relations; add them in migrations.
- Do not block HTTP requests with heavy work (exports, emails, long processes); use async patterns.
- Do not make external calls (HTTP, email, uploads) inside database transactions; keep transactions short.
- Do not use individual operations in loops; use `createMany`/`updateMany`/`deleteMany` for bulk operations.
- Do not skip pagination for list endpoints; unbounded queries are forbidden.
- Do not ignore slow queries; enable Prisma query logging and review with `EXPLAIN ANALYZE`.
- Do not mandate BullMQ/Redis for all async work; use `@nestjs/event-emitter` or `@nestjs/schedule` for simple cases.

### MCP Anti-Patterns
- Do not use `@rekog/mcp-nest` or deprecated `@modelcontextprotocol/sdk` imports; use official `@nestjs/mcp` + `@modelcontextprotocol/server`.
- Do not use request-scoped providers for MCP tools; MCP operates outside the HTTP request lifecycle.
- Do not expose `/mcp` endpoint without authentication; it must be protected as OAuth 2.1 resource server.
- Do not let MCP tools bypass domain services to access Prisma directly; tools must call the owning module's service.

### Architecture Anti-Patterns
- Do not organize by technical layer (all controllers together, all services together); organize by feature module.
- Do not create 'god services' that handle multiple unrelated concerns; each service should have a single responsibility.
- Do not resolve services dynamically via `ModuleRef.get()` (service locator pattern); declare dependencies in constructor.
- Do not provide the same service in multiple modules; create a dedicated module that exports it and import that module.
- Do not swallow errors silently; log with context before converting to user-safe messages.
- Do not use property injection (`@Inject()` on properties); use constructor injection for explicit, testable dependencies.

### Modularity Anti-Patterns
- Do not import another module's internal files; use only the module's public exports via its barrel `index.ts`.
- Do not use `forwardRef()` to resolve circular dependencies; refactor module boundaries or use events instead.
- Do not let shared/common modules grow into catch-all containers; each utility must have a clear owner or live in a dedicated thin module.
- Do not query another domain's Prisma models directly from a module; call the owning module's service instead.
- Do not create cross-feature imports in the frontend (e.g., `import { X } from '../users/components/internal/...'`); features expose public APIs only.
- Do not skip lazy-loading for feature routes; eager-loading all features defeats code splitting.
- Do not couple API and Web directly; the only allowed coupling is through `packages/contracts` (Zod schemas) or the generated OpenAPI client.

### Pagination Anti-Patterns
- Do not create list endpoints without server-side pagination; all collection responses MUST be paginated.
- Do not fetch full datasets and paginate client-side; always use server-side pagination with TanStack Query.
- Do not exceed max page size; API must reject requests over the configured limit.
- Do not use offset pagination for large/infinite lists; use cursor-based pagination to avoid drift and performance issues.
- Do not allow arbitrary sort/filter parameters; whitelist allowed fields to prevent injection and performance abuse.

### Lazy Loading Anti-Patterns
- Do not eager-load all feature routes; use React.lazy() and code-splitting per feature.
- Do not render long lists without virtualization; use TanStack Virtual for lists over ~50 items.
- Do not load full-size images immediately; use lazy loading and appropriate image sizes.

### Frontend Anti-Patterns
- Do not store server data in Zustand; use TanStack Query for all server state (cache, loading, errors, mutations).
- Do not call `useEffect` in product components, routes, or features. Server state goes through TanStack Query. `useEffect` is allowed only in `apps/web/src/shared/hooks/**`.
- Do not use untyped routes; TanStack Router provides type-safe routes and search params—use them.
- Do not make ad-hoc fetch calls outside the generated OpenAPI client; wrap the client in TanStack Query hooks per feature.
- Do not use CSS-in-JS runtime libraries (styled-components, Emotion); use Tailwind CSS for styling.
- Do not create custom form validation logic; use React Hook Form with `zodResolver` and shared Zod schemas from `packages/contracts`.
- Do not scatter shadcn/ui components across features; shared UI lives in `packages/ui` (shadcn/ui base components + Tailwind config).

### Frontend Performance Anti-Patterns
- Routes auto-split via TanStack Router `autoCodeSplitting`/`createLazyFileRoute`; use `React.lazy()` only for heavy non-route components (charts, editors).
- Do not render large lists without virtualization; use TanStack Virtual for lists > 50 items.
- Do not load images eagerly; use `loading='lazy'` and size-appropriate srcsets.
- Do not cause unnecessary re-renders; memoize expensive computations and use stable callbacks.

### i18n Anti-Patterns
- Do not hardcode user-facing strings; all text must be externalized via i18next (frontend) or nestjs-i18n (backend).
- Do not skip translation namespace for new features; es-CL is required minimum.
- Do not hardcode date/number/currency formats; use `Intl` API with user's locale.

### Email Anti-Patterns
- Do not send emails synchronously; always use async (event-emitter or queue).
- Do not log email content or recipient PII in audit; log only template name and timestamp.
- Do not commit SMTP credentials; load from env vars validated by Zod schema.

### Accessibility Anti-Patterns
- Do not skip keyboard navigation or focus indicators; all interactive elements must be accessible.
- Do not omit aria-labels on icon-only buttons or non-text elements.
- Do not ignore axe-core violations in tests; critical violations fail CI.

### Testing Anti-Patterns
- Do not skip tests for new features, hooks, stores, schemas, or routes; automated tests are part of Definition of Done.
- Do not mock `useQuery` directly; use MSW 3 handlers for loading/success/error states. MSW 3 renamed `onUnhandledRequest` to `onUnhandledFrame`; the old option is ignored and unhandled requests pass silently. Use `server.listen({ onUnhandledFrame: 'error' })` and `server.boundary({ onUnhandledFrame: 'error' })`.
- Do not query components by implementation details or Tailwind classes; use `getByRole`, `getByLabelText`.
- Do not test unmodified shadcn/ui primitives in `packages/ui`.
- Do not hardcode strings in Playwright assertions; assert on translated text via i18n keys/es-CL.
- AI agents MUST NOT take, generate, or save ad hoc screenshots during `/speckit.implement`, demos, or pilots—not with Playwright, not with a browser, and not with scripts. Visual review of product work is performed by a human (revisión visual humana), except the opted-in fidelity baselines in `apps/web/e2e/visual/`. Playwright + axe-core gates, including computed Tailwind style verification, remain mandatory and MUST run without screenshots (`screenshot: 'off'`; no `toHaveScreenshot()` outside `apps/web/e2e/visual/`; no `page.screenshot()`).
- Do not skip `pnpm test:unit` and `pnpm typecheck` before finishing a task.

#### Tautological Test Anti-Pattern (CRITICAL)
- Do not write tests that only exercise helper functions, mocks, or constants defined within the test file itself.
- Every test MUST import and call production code from `src/`. Tests that pass without touching real implementation are worthless.
- Bad example: `const mockData = {...}; it('works', () => expect(mockData.id).toBe(1));` — this tests nothing.
- Good example: `import { ClientesService } from '../clientes.service.js'; it('returns client', async () => { const result = await service.findOne(1); expect(result).toBeDefined(); });`

#### MCP Test Anti-Pattern (CRITICAL)
- Do not mock MCP tool handlers. Use `connectMcpClient(app, { token })` from `@nestjs/mcp/testing` to call real tool implementations.
- Do not test 401 with `connectMcpClient` — it bypasses HTTP auth. Use supertest: `request(app.getHttpServer()).post('/api/v1/mcp').expect(401)`.
- Do not skip `accessibleBy()` filtering tests — verify users only see records they have permission to access.

## Expected Artifacts


### Monorepo Root
- `pnpm-workspace.yaml` with `apps/*` and `packages/*`; `pnpm-lock.yaml` committed.
- Root `package.json` with `packageManager: 'pnpm@X.Y.Z'` (exact) and `engines.node` `>=<Active LTS major>` from `https://nodejs.org/dist/index.json`.
- Mandatory `.nvmrc` with the exact Active LTS version from that index (first entry whose `lts` is not false). `@types/node`, CI, Docker, and the README use the same major.
- Corepack is not bundled on Node 25+. Do not write to `/usr`. Linux and macOS: `npm config set prefix ~/.local` (or nvm). Windows: nvm-windows or `npm config set prefix %USERPROFILE%\.local`. Then `npm i -g corepack@latest && corepack enable` (or install the exact `pnpm@X.Y.Z` globally with that prefix).
- Shared TypeScript configuration and linting rules.
- Flat `eslint.config.js` with `eslint-plugin-boundaries` (`apps/api` and `apps/web` do not import each other; shared types and schemas live in `packages/contracts`), no Prisma in controllers or MCP tools, `process.env` only in the Zod `ConfigModule`, no `useEffect` outside `apps/web/src/shared/hooks/**`, and described `@ts-ignore` / justified `eslint-disable` comments. Disabling `no-explicit-any` stays forbidden.

### Single Self-Verification Command
- Root script `pnpm verify` chains (deterministic, offline): `openapi:generate`, `api-client:generate`, es-CL i18n key validation, CASL permissions consistency test, `eslint` (boundaries), `madge --circular --exclude '**/generated/prisma/**'`, `tsc --noEmit`, unit/integration tests (including in-memory MCP client and axe-core).
- `pnpm audit` runs as a separate CI gate (requires network, can fail without code changes).

### API (`apps/api`) — Modular Structure
- Each domain as a NestJS module under `src/modules/<domain>/` with:
  - `<domain>.module.ts` — NestJS module with explicit exports
  - `<domain>.controller.ts` — REST endpoints with `@ApiTags`, `@ApiOperation`, response decorators
  - `<domain>.service.ts` — Business logic
  - `<domain>.mcp.ts` — MCP tools (`@Tool`, `@Resource`, `@Prompt`) reusing domain service (optional per module)
  - `dto/` — Zod schemas wrapped with `createZodDto()` for request/response; use `z.iso.datetime()` not `z.date()`
  - `entities/` or `repositories/` — Prisma access layer; export `ExtendedPrismaClient` type
  - `__tests__/` — Vitest unit tests including MCP tool tests via `connectMcpClient()` (`@nestjs/mcp/testing`)
  - `index.ts` — Barrel exporting public API only
  - `<domain>.permissions.ts` — Permission manifest: category, actions (code + description + optional `reserved: true`), optional field list
- Infrastructure modules: `PrismaModule`, `ConfigModule` (Zod env validation), `AuthModule` (`@nestjs/passport` + `@nestjs/jwt`, local login, refresh tokens, optional OIDC), `AuthzModule`, `AuditModule`, `MailModule`, `I18nModule`, `ClsModule` (nestjs-cls), `McpModule`.
- `AuthModule`: `JwtStrategy`, `JwtAuthGuard` (global), refresh token rotation with family/reuse detection, `UserIdentity` table for IdP linking, generic OIDC strategy (`openid-client`) for Google/Microsoft.
- `ClsModule`: AsyncLocalStorage for cross-cutting context (userId, clientId, origin, IP, requestId) populated by HTTP and MCP interceptors.
- `MailModule`: async email sending via SMTP (AWS SES), translatable templates, audit without PII.
- `I18nModule`: `nestjs-i18n` for translated error messages, Zod error map, locale resolution.
- `scripts/permissions-sync.ts` — run via `pnpm permissions:sync` on deploy/seed.
- Prisma schema with soft delete, authorization tables, audit tables; `prisma/migrations/`.
- OpenAPI per version (`openapi-v1.json`); Swagger UI at `/docs` (auth-protected in production).
- Health endpoints: `/health/live`, `/health/ready` via `@nestjs/terminus`.
- Vitest unit tests per module; e2e: REST via supertest, MCP via in-memory `connectMcpClient(app, { token })` + `client.callTool({ name, arguments })` (HTTP middleware/route guards do not run there—cover CSRF/throttling with supertest).
- Environment configuration with `.env.example` documenting all required variables.

### Frontend (`apps/web`) — Modular Structure
- Each domain as a feature under `src/features/<domain>/` with: `components/`, `hooks/`, `api/`, `routes/`, `locales/` (i18n), `__tests__/`, `index.ts`.
  - `locales/es-CL.json` (and `en.json` only when the spec requires it)
  - Co-located tests: `*.test.tsx` for components, `*.store.test.ts` for Zustand, `use*.test.ts` for hooks (MSW, not mock useQuery)
- TanStack Router (file-based, type-safe, lazy-loaded); loaders use `queryClient.query(options)`; TanStack Query for all server state.
- TanStack Virtual MANDATORY for lists/tables with > 50 items on screen; TanStack Table for complex data grids.
- React Hook Form + `@hookform/resolvers/zod` with schemas from `packages/contracts`.
- Shared UI components in `packages/ui` (shadcn/ui + Tailwind CSS)—do NOT test unmodified primitives; language switcher in `apps/web/src/shared/`.
- Generated typed API client from OpenAPI via `pnpm --filter <apps/web package.json name> api-client:generate` (the package name, for example `@demo/web`, not the directory `web`).
- Testing: Vitest + React Testing Library + MSW + axe-core; Playwright E2E at `apps/web/e2e/*.spec.ts`. `screenshot`, `video`, and `trace` are `'off'`.
- AI agents MUST NOT take, generate, or save ad hoc screenshots during `/speckit.implement`, demos, or pilots—not with Playwright, not with a browser, and not with scripts. Visual review of product work is performed by a human (revisión visual humana), except the opted-in fidelity baselines in `apps/web/e2e/visual/`. Playwright + axe-core gates, including computed Tailwind style verification, remain mandatory and MUST run without screenshots (`screenshot: 'off'`; no `toHaveScreenshot()` outside `apps/web/e2e/visual/`; no `page.screenshot()`).
- Scripts: `pnpm test:unit` (Vitest), `pnpm typecheck` (`tsc --noEmit`)—both in `pnpm verify`.

### Packages
- `packages/contracts` — Shared Zod schemas (single source); pagination and RFC 9457 error schemas; TypeScript types via `z.infer<typeof Schema>`. No `z.date()`—use `z.iso.datetime()`. Co-located `*.schema.test.ts` for each schema. Build to JavaScript and point `exports` at the compiled `.js` files so `@demo/contracts` (`.js` specifiers) loads from `node dist/main.js`.
- `packages/ui` is source-only: no `dist` build. `package.json` exports `./components/*` to `./src/components/*.tsx` and `./lib/*` to `./src/lib/*`. `components.json` aliases point at the workspace package (for example `@demo/ui/src/components`), not a bare `cn` package. After `shadcn add`, verify imports are `from '<ui-package>/lib/utils'` (or the local `src/lib/utils`) and that `radix-ui` is a direct dependency.

## Preferred Practices

- Every commit and every pull request title MUST follow Conventional Commits 1.0.0 (https://www.conventionalcommits.org/en/v1.0.0/): `<type>[optional scope][!]: <description>` with types feat, fix, docs, style, refactor, perf, test, build, ci, chore, and revert. The description is imperative, has no trailing period, and the header is at most 100 characters. Breaking changes use `!` or a `BREAKING CHANGE:` footer. Git-generated `Merge ...` and `Revert "..."` messages are the only exceptions. Agents MUST use this format. A non-compliant commit is a blocking violation. Before committing, run `.specify/scripts/bash/check-commit-msg.sh` or `.specify/scripts/powershell/check-commit-msg.ps1`.

### Validation
- Zod v4.2+ in `packages/contracts` is the SINGLE SOURCE OF TRUTH; validate both frontend (UX) and backend (authoritative).
- RFC 9457 for errors; frontend maps `errors` array to form fields via `setError()`.

### Architecture
- Feature modules (not layers); repository pattern; events for cross-module; avoid circular deps.
- Constructor injection; singleton scope for MCP; global exception filter returning RFC 9457.

### Database
- Prisma transactions for consistency; `prisma migrate` only (no `db push`); indexed columns.

### Soft Delete
- Prisma Client extension for soft delete; `deletedAt DateTime?`, `deletedBy String?` (required when actor known).
- Partial unique indexes (`WHERE deletedAt IS NULL`); `restaurar` and `eliminar_permanente` permissions.

### Auditing
- Append-only `AuditLog` (no update/delete); all CUD + auth + exports + MCP audited; PII masked; retention 90 days/1 year.

### Performance
- p95 < 300 ms; slow query = > 100 ms; indexes on WHERE/ORDER BY; async heavy work; no N+1; short transactions.

### Authorization
- `@Can('category:action')` on all endpoints/MCP; CASL `accessibleBy()` for lists; field-level filtering; test allowed+denied.

### API
- One module per bounded context; MCP tools call services not Prisma; OpenAPI per version; events for cross-module.

### Frontend
- Feature structure with i18n namespace; TanStack Router/Query/Table; Zustand for UI only; axe-core for a11y.
- Lazy-load routes; code-split heavy components; virtualize lists > 50 items; lazy images.

### Monorepo
- `packages/contracts` for shared Zod; `madge --circular --exclude '**/generated/prisma/**'` + `openapi-diff` in CI; boundary enforcement.

## Plan Validation Checks


### Stack Boundaries
- Confirm monorepo: `apps/api` (NestJS), `apps/web` (React/Vite), `packages/contracts` (shared Zod).

### Authentication
- Confirm `AuthModule` with `@nestjs/passport` + `@nestjs/jwt`; guard order: global `JwtAuthGuard` (`@Public()` opt-out) → `PermissionsGuard`.
- Confirm short-lived access token (~15 min) + rotating refresh token (hashed in DB, family/reuse detection) in HttpOnly + Secure + SameSite cookies.
- Confirm throttler on `/auth/login` and `/auth/reset-password`; Argon2id for password hashing; generic login errors (i18n).
- Confirm MCP/machine clients use `Authorization: Bearer` validated by same `JwtStrategy`; same CASL rules apply.
- If IdP enabled: confirm generic OIDC strategy (`openid-client`), NOT `passport-azure-ad`; `UserIdentity` table links by `provider + providerSubject`, never email alone.
- Confirm auth audit events: login success/failure, refresh reuse, logout, identity link/unlink.
- Confirm auth unit tests (token rotation, reuse detection, OIDC callback with mock IdP) and Playwright E2E (local login/logout).

### Stack Boundaries
- Confirm HttpOnly cookies with CSRF; global JwtAuthGuard; explicit CORS allowlist.

### Validation
- Confirm Zod v4.2+ only; shared schemas in `packages/contracts`; backend `ZodValidationPipe` + `ZodSerializerInterceptor`; frontend `zodResolver`.
- Confirm NO `z.date()` in contracts—use `z.iso.datetime()` for UTC timestamps.
- Confirm RFC 9457 errors mapped to form fields; strict schemas; validation tests.

### API
- Confirm `openapi-v1.json` generated via deterministic `pnpm --filter api openapi:generate`; `openapi-diff` blocks breaking changes vs main.
- Confirm server-side pagination (default 20, max 100); `accessibleBy()` filtering; explicit `select`; MCP calls services.

### Authorization
- Confirm custom `AuthzModule` with `@Can('category:action')` + `PermissionsGuard` (NOT `@nestjs/authorization`); permission manifests per domain.
- Confirm reserved lifecycle actions (`restaurar`, `eliminar_permanente`) marked `reserved: true` in manifests to avoid CI unused-action failures.
- Confirm soft delete extension wraps where as `AND: [args.where ?? {}, { deletedAt: null }]` for safe CASL composition.

### Cross-Cutting Context
- Confirm `nestjs-cls` (AsyncLocalStorage) populated by HTTP and MCP interceptors; `AuditModule` and soft-delete extension read from `ClsService`.

### Auditing
- Confirm append-only `AuditLog`; all CUD + auth + exports audited; PII masked; retention documented (audit 1 year, logs 90 days).
- Reject features without audit trail.

### Performance
- Confirm no N+1; explicit `select`; indexes; async heavy work; short transactions; slow query logging > 100 ms.

### Frontend
- Confirm features under `src/features/<domain>/` with the locales the spec requires (es-CL by default; `en` only if the spec says so), TanStack Router/Query/Table, Zustand UI-only.
- Confirm `/speckit.plan` resolved any locale contradiction between this stack context and `spec.md` inside MAS Stack Validation.
- Confirm TanStack Virtual for lists/tables > 50 items; lazy routes; code-split heavy components.
- Confirm shadcn/ui initialized: `packages/ui/components.json` and `apps/web/components.json` exist; primitives in `packages/ui/src/components/`.
- Confirm NO reimplemented primitives—all UI components use shadcn/ui from `packages/ui`, not raw Tailwind recreations.
- Confirm `apps/web/src/index.css` includes `@source` directive pointing to `packages/ui/src` (required for Tailwind 4 to generate classes for shared primitives).
- Confirm at least one Playwright spec verifies computed styles (e.g., button background not transparent, table cell padding > 0) to catch CSS generation failures.

### i18n and a11y
- Confirm es-CL is default locale; CI validates all keys exist in es-CL; no hardcoded strings; `nestjs-i18n` for API errors.
- Confirm axe-core in tests; WCAG 2.1 AA compliance; fail CI on critical violations.

### Frontend Testing (Definition of Done)
- Confirm every feature, hook, store, schema, or route has co-located automated tests.
- Confirm Zod schemas in `packages/contracts` have `*.schema.test.ts` covering valid, invalid, and edge cases.
- Confirm Zustand stores have `*.store.test.ts`; TanStack Query hooks tested with MSW (not mocked `useQuery`).
- Confirm component tests use `getByRole`/`getByLabelText`, not implementation details or Tailwind classes.
- Confirm no tests for unmodified shadcn/ui primitives in `packages/ui`.
- Confirm Playwright E2E at `apps/web/e2e/*.spec.ts` for critical flows; assert on translated text via i18n keys/es-CL.
- Confirm `playwright.config.ts` sets `screenshot`, `video`, and `trace` to `'off'`; no `page.screenshot()`, `toHaveScreenshot()`, or image snapshots in test code.
- Confirm AI agents MUST NOT take, generate, or save ad hoc screenshots during `/speckit.implement`, demos, or pilots—not with Playwright, not with a browser, and not with scripts. Visual review of product work is performed by a human (revisión visual humana), except the opted-in fidelity baselines in `apps/web/e2e/visual/`. Playwright + axe-core gates, including computed Tailwind style verification, remain mandatory and MUST run without screenshots (`screenshot: 'off'`; no `toHaveScreenshot()` outside `apps/web/e2e/visual/`; no `page.screenshot()`).

### Single Verification Command
- Confirm `pnpm verify` script exists and chains (deterministic, offline): openapi:generate, api-client:generate, es-CL i18n validation, CASL consistency, eslint, madge, `pnpm typecheck` (`tsc --noEmit`), `pnpm test:unit` (Vitest + MSW + axe-core).
- Confirm `pnpm audit` runs as separate CI gate (not in `pnpm verify`).

### No Any Gate (TypeScript Strict Mode)
- Confirm ESLint config uses `strictTypeChecked` (or `recommendedTypeChecked` + explicit `no-unsafe-*: 'error'`) with `parserOptions.projectService`.
- Confirm `@typescript-eslint/no-explicit-any` is set to `'error'` — NOT `'off'` or `'warn'`.
- Confirm `eslint.config.js` (not `.eslintrc.cjs`) uses `eslint-plugin-boundaries` so `apps/api` and `apps/web` do not import each other, `apps/api` does not import `@demo/ui`, and `packages/contracts` does not import an app. Shared types and schemas go in `packages/contracts`.
- Confirm controllers and MCP tools do not touch Prisma; the domain service owns the query.
- Confirm `process.env` and `requiredEnv` are read only in `apps/api/src/config` (Nest `ConfigModule` with Zod) plus `prisma.config.ts`, `prisma/database-url.ts`, scripts, and e2e configs. A new variable is added to that module and `.env.example`.
- Confirm product code does not call `useEffect` outside `apps/web/src/shared/hooks/**`. Server state goes through TanStack Query.
- Confirm `@ts-ignore` and `@ts-expect-error` include a description, and `eslint-disable` includes a justification or ticket. Disabling `no-explicit-any` is still forbidden.
- Confirm ESLint ignores only generated files: `routeTree.gen.ts`, `generated/prisma/**`, `dist/**`. Commit `apps/web/src/routeTree.gen.ts` (TanStack Router requires it for `tsc --noEmit` on a clean clone). Do not list it in `.gitignore`.
- **Verification gate (must pass before merge):**
- ```bash
- # Search for any usage in apps and packages (excluding generated)
- rg -n ': any|as any|<any>' apps packages --glob '!**/generated/**' --glob '!**/routeTree.gen.ts' --glob '!**/dist/**'
- # Must return EMPTY (no matches)
- 
- # Search for eslint-disable of no-explicit-any
- rg -n 'eslint-disable.*no-explicit-any' apps packages
- # Must return EMPTY (no matches)
- ```
- **If any matches are found, the implementation is NOT complete.**
- Common fixes for `any`:
  - Prisma JSON fields: use `Prisma.InputJsonValue` or `Prisma.JsonValue`
  - Unknown API responses: define a Zod schema and infer the type
  - Event handlers: use proper React event types (`React.ChangeEvent<HTMLInputElement>`)
  - Generic callbacks: use generics or `unknown` with type guards

### Mandatory Auth Phase (tasks.md MUST include this when AuthModule is absent)
- If the repository has no `AuthModule`, `/speckit.tasks` adds a blocking auth phase before user stories: login, HttpOnly + Secure + SameSite cookies, CSRF, rotating refresh tokens with reuse detection, roles, and a user seed. `/speckit.analyze` marks the absence of that phase CRITICAL.

### pnpm verify tasks (required)
- `tasks.md` MUST include tasks for `openapi:generate`, `api-client:generate`, and `scripts/check-casl.ts`, and `pnpm verify` MUST run all three. The CASL check walks the TypeScript AST (not regex) and MUST run on the latest TypeScript 5.x stable (the `typescript@5` dist-tag, 5.9.3). TypeScript 7's package root does not export `createSourceFile`; do not point this script at TypeScript 7. `@Tool({ name, scopes })` reads `scopes` from that options object and still accepts a second argument object. A `@Tool` without `scopes` fails when the handler has `@Can`. Every HTTP handler has `@Can`, `@Public`, or `@Authenticated`. `@Public()` is for routes with no session (login, refresh, health). `@Authenticated()` is a valid access token and no CASL permission (logout, me, and session-only feature reads). `@Can('category:action')` is for permission-gated feature routes. MCP tools still require `@Can` and scopes that include that permission; `@Authenticated` does not satisfy a tool. Undeclared permissions fail, and manifest actions other than `reserved: true` are used. Negative fixtures for an HTTP handler missing all three, an MCP tool without `@Can`, misaligned MCP scopes, a tool without scopes, and an unused action must fail the check.

### nestjs-zod RFC 9457 filter
- `ZodValidationException.getZodError()` returns `unknown`. Narrow with `value instanceof ZodError` before mapping issues to RFC 9457 `errors`. Do not annotate the result as `any`.

### Playwright (tasks.md MUST include this)
- Install browsers with `pnpm exec playwright install --with-deps chromium`. `globalSetup` runs `prisma migrate deploy`, truncates, and seeds a dedicated e2e database (not `migrate reset`). A setup project writes `storageState` per role. `webServer` uses ports that do not collide with the dev servers. A recorded port pair is reused only when both ports are free or both servers still answer. A port that is occupied and does not answer is discarded, so a second Playwright run does not attach to a dead listener. `screenshot: 'off'`. Axe helper waits for `document.getAnimations()` to finish before `analyze()` so entrance animations do not false-fail contrast.

### Mandatory Setup Tasks (tasks.md MUST include these)
- /speckit-analyze runs before implement and is read-only. A missing `.nvmrc` is not by itself CRITICAL. Flag as CRITICAL a `tasks.md` that has no setup task creating `.nvmrc` with the exact Active LTS from `https://nodejs.org/dist/index.json`. When `.nvmrc` already exists, flag CRITICAL only if its major differs from that Active LTS.
- /speckit-analyze MUST flag as CRITICAL any tasks.md missing the following setup tasks:

#### shadcn/ui Initialization (CRITICAL)
  - Add the `shadcn` package as a direct dependency of `packages/ui` and `apps/web` (latest stable). `apps/web/src/index.css` imports `shadcn/tailwind.css`, which Node resolves from that package. `shadcn init` alone does not install primitives
  - Initialize with `shadcn init --yes` (non-interactive) in BOTH `packages/ui` and `apps/web`
  - Verify `components.json` exists at `packages/ui/components.json` AND `apps/web/components.json`
  - Primitives installed to `packages/ui/src/components/`, exported by the package, consumed by `apps/web`
  - `shadcn init` and `shadcn add` MUST be non-interactive. Prefer a committed `components.json` (aliases `@demo/ui` / `src/components`, never a path that nests `src/src`) and then `shadcn add button input label card badge dialog select dropdown-menu table skeleton form --yes --overwrite`. If the CLI still asks a question, the step fails
  - Post-step: run `scripts/check-shadcn.mjs`. It exits 1 when any source file contains `src/src`, imports from the package `cn` (`from "cn"`), or when `components.json` aliases do not point at the workspace UI package. A prompt on stdout is also a failure
  - Install base primitives: Button, Input, Label, Card, Badge, Dialog, Select, DropdownMenu, Table, Skeleton, Form
  - MUST NOT reimplement these primitives with raw Tailwind—use shadcn/ui components from `packages/ui`
  - Task example: 'Initialize shadcn/ui in packages/ui and apps/web; install base primitives (Button, Input, Card, Dialog, Table, etc.)'

#### Tailwind 4 @source Configuration (CRITICAL)
  - `apps/web/src/index.css` MUST include `@import 'tw-animate-css'`, `@import 'shadcn/tailwind.css'`, `@theme inline`, and `@source '../../../packages/ui/src'`
  - Without `@source`, classes used only in `packages/ui` are NOT generated—UI renders unstyled
  - `--destructive` MUST meet WCAG 2.1 AA (red 700 / oklch equivalent). Do not enable sonner `richColors`
  - `packages/ui` stays source-only (`exports` to `./src/...`); `components.json` aliases use the workspace package name; after shadcn add, `cn` is not imported from the npm package `cn`, and `radix-ui` is a dependency
  - Verify after build: classes like `bg-primary` from `packages/ui` appear in compiled CSS
  - Task example: 'Configure Tailwind 4 @theme inline, tw-animate-css, shadcn/tailwind.css, and @source for packages/ui/src'

#### Playwright Style Verification (CRITICAL)
  - At least one Playwright spec MUST verify computed styles to catch CSS generation failures
  - Test that Button background is not transparent, Table cell padding > 0, Card has border/shadow
  - This catches @source misconfigurations that pass all other gates but produce unstyled UI
  - Task example: 'Add Playwright spec verifying computed styles (button background, cell padding) to catch CSS failures'

#### TanStack Router Setup
  - File-based routing with `@tanstack/router-plugin` in `vite.config.ts`
  - `validateSearch` with Zod schema for typed, validated search params
  - Loaders call `queryClient.query(options)`, not deprecated `ensureQueryData` or `prefetchQuery`
  - Task example: 'Configure TanStack Router with file-based routes, Zod validateSearch, and queryClient.query loaders'

#### Vitest + SWC for NestJS ESM
  - `vitest.config.ts` with `unplugin-swc` for decorator metadata emission
  - `decoratorMetadata: true` in SWC config (required for NestJS DI)
  - Task example: 'Configure Vitest with unplugin-swc and decoratorMetadata for NestJS 12 ESM tests'

#### Playwright + axe-core with webServer
  - `playwright.config.ts` with `webServer` array starting both API and Web
  - axe-core integration via `@axe-core/playwright` for a11y testing
  - `screenshot: 'off'`, `video: 'off'`, `trace: 'off'`
  - AI agents MUST NOT take, generate, or save ad hoc screenshots during `/speckit.implement`, demos, or pilots—not with Playwright, not with a browser, and not with scripts. Visual review is performed by a human (revisión visual humana)
  - Playwright + axe-core gates, including computed Tailwind style verification, remain mandatory and MUST run without screenshots (`screenshot: 'off'`; no `toHaveScreenshot()`; no `page.screenshot()`)
  - Task example: 'Configure Playwright with webServer (API + Web), axe-core, and no screenshots; visual review is human (revisión visual humana)'

#### MCP E2E Tests
  - E2E tests using `connectMcpClient(app, { token })` from `@nestjs/mcp/testing`
  - HTTP (supertest): no token → 401 with `WWW-Authenticate: Bearer`; `@Tool({ scopes })` without that scope → 403 `insufficient_scope`
  - `connectMcpClient`: `@Can()` denial returns `{ isError: true }` and does not reject the promise; success returns data filtered by `accessibleBy().ofType()`
  - Task example: 'Add MCP tests: HTTP 401 and 403 insufficient_scope, plus connectMcpClient isError for @Can denials'

#### pnpm audit Gate
  - CI job running `pnpm audit --audit-level=high`
  - Block on high and critical vulnerabilities in production deps
  - Dev-only exceptions documented in `.audit-exceptions.json`
  - Task example: 'Add pnpm audit CI gate blocking on high/critical vulnerabilities'

### Mandatory test minimums (CRITICAL — tasks, analyze, implement)
- `tasks.md` MUST contain, and `/speckit.implement` MUST run, all of the following. `/speckit.analyze` marks **CRITICAL** when any bullet is missing from `tasks.md`. Implementation is not complete until the commands have been run and the counts below are met. A handful of unit tests plus one Playwright spec is not enough.

#### API e2e against real Postgres
- Supertest against the compiled API (`start:e2e` / `node dist/main.js`) with `DATABASE_URL` pointing at PostgreSQL. Prisma is not mocked.
- Minimum: at least one e2e test per REST endpoint, plus these cases somewhere in the API e2e suite: unauthenticated request returns 401; a CASL denial returns 403; refresh-token rotation rejects reuse of the previous refresh token; a throttled login returns 429.

#### MCP e2e against real Postgres
- Minimum: at least one e2e per MCP tool. Missing or invalid Bearer returns 401 with `WWW-Authenticate: Bearer` (supertest). A token whose scopes omit the tool's permission returns 403 `insufficient_scope` or a `connectMcpClient` result with `isError: true`. A token with the required scope succeeds. The same Postgres database is used.

#### Playwright and axe per user story
- Minimum: at least one Playwright spec per user story in `spec.md`, each calling axe-core. `screenshot`, `video`, and `trace` are `'off'`. No screenshot files, no `toHaveScreenshot()`, no `page.screenshot()`.

#### Unit tests
- Minimum: at least one unit test file for each domain service, each guard (`JwtAuthGuard`, `PermissionsGuard`, `ThrottlerGuard` registration), and each CASL policy/ability builder. Tests import production code from `src/`.
- `/speckit.implement` MUST run, and keep the output: API e2e (`pnpm --filter <api> test:e2e` or the script that launches supertest against Postgres), MCP e2e, `pnpm exec playwright test`, and `pnpm test:unit`. Declaring the feature done without those runs is forbidden.

### Gates Are NOT Optional (merge blockers)
- A task/PR CANNOT be declared 'done' or merged while any gate is 'pending' or 'failing':
  - Playwright E2E tests MUST pass (use `webServer` to start API + Web)
  - MCP e2e tests MUST pass (401/403/filtered data scenarios)
  - `pnpm audit` MUST pass (no high/critical in production deps)
  - `pnpm verify` MUST pass (lint, typecheck, unit tests)
  - Version check MUST pass (no package below minimum major version)
  - **Skipped tests count MUST be 0** (see below)
  - **No `any` gate MUST pass** (see 'No Any Gate' section above)
- If a gate requires servers, configure `playwright.config.ts` webServer or use docker-compose in CI.
- NEVER skip gates with 'will fix later' — gates are part of Definition of Done.

#### No Skipped Tests Rule (CRITICAL)
- **No test can remain `.skip`, `.todo`, `.only`, `xit`, or `xdescribe` when closing a gate.**
  - Tests marked as skipped indicate incomplete work or broken functionality
  - `/speckit-implement` MUST report the skipped test count and FAIL if > 0
  - Fix the root cause (e.g., env vars not set before module import) instead of skipping
  - The only exception is a documented, time-boxed skip with a linked issue (rare)
- **Implement verification**: Before declaring complete, run tests and check summary:
- ```bash
- pnpm test:unit 2>&1 | grep -E 'skipped|todo'
- # Must show: 0 skipped, 0 todo
- ```
- If tests are skipped due to env var issues, use `setupFiles` in vitest.config.ts to set vars BEFORE module import.

### Test Quality Checks (/speckit-analyze MUST flag violations)
- **Tautological tests**: Flag as CRITICAL any test file where all `it()` blocks only exercise functions/constants defined within that same test file. Every test MUST import production code from `src/`.
- **MCP test structure**: Flag as CRITICAL any MCP test that:
  - Mocks the tool handler instead of calling through `connectMcpClient`
  - Tests 401 without supertest on HTTP endpoint (connectMcpClient bypasses HTTP auth)
  - Does not verify `accessibleBy()` filtering returns only permitted records

### Version Compliance (/speckit-implement MUST verify)
- Before completing implementation, run `pnpm list` and compare against Minimum Required Major Versions table:
  - @nestjs/core >= 12, prisma >= 7, zod >= 4, react >= 19
  - @casl/ability >= 7, @tanstack/react-table >= 9, @tanstack/react-router >= 1, @tanstack/react-query >= 5, madge >= 8
- FAIL implementation if any package is below minimum. Do NOT downgrade to 'fix' peer dependency warnings.

### shadcn/ui Verification (/speckit-implement MUST verify)
- Before completing implementation, verify shadcn/ui is properly initialized in the monorepo:
- ```bash
- # components.json MUST exist in BOTH packages/ui and apps/web
- test -f packages/ui/components.json && test -f apps/web/components.json || echo 'FAIL: components.json missing - run shadcn init in packages/ui AND apps/web'
- 
- # Primitives MUST exist in packages/ui/src/components/
- ls packages/ui/src/components/*.tsx 2>/dev/null | head -5 || echo 'FAIL: no shadcn components in packages/ui'
- ```
- FAIL implementation if `components.json` is missing from either location or no primitives exist in `packages/ui/src/components/`.
- FAIL if code reimplements shadcn primitives (Button, Input, Dialog, Card, Table, Badge, Select) with raw Tailwind instead of importing from `packages/ui`.

### Tailwind 4 @source Verification (/speckit-implement MUST verify)
- Before completing implementation, verify Tailwind 4 is configured to scan `packages/ui`:
- ```bash
- # @source directive MUST exist in apps/web entry CSS
- rg -q '@source.*packages/ui' apps/web/src/index.css || echo 'FAIL: @source missing - add @source directive for packages/ui/src'
- 
- # After build, verify classes from packages/ui are in output
- WEB_PKG=$(node -e "process.stdout.write(require('./apps/web/package.json').name)")
- pnpm --filter "$WEB_PKG" build && rg -q 'bg-primary' apps/web/dist/assets/*.css || echo 'FAIL: packages/ui classes not in build output'
- ```
- FAIL implementation if `@source` directive is missing or `packages/ui` classes are not in the build output.

### Playwright Style Verification (/speckit-implement MUST verify)
- Before completing implementation, verify at least one Playwright spec tests computed styles:
- ```bash
- # Search for getComputedStyle or style assertions in Playwright specs
- rg -q 'getComputedStyle|toHaveCSS|backgroundColor|padding' apps/web/e2e/*.spec.ts || echo 'FAIL: no Playwright spec verifies computed styles'
- ```
- FAIL implementation if no Playwright spec verifies computed styles (catches CSS generation failures that pass all other gates).
- AI agents MUST NOT take, generate, or save ad hoc screenshots during `/speckit.implement`, demos, or pilots—not with Playwright, not with a browser, and not with scripts. Visual review of product work is performed by a human (revisión visual humana), except the opted-in fidelity baselines in `apps/web/e2e/visual/`. Playwright + axe-core gates, including computed Tailwind style verification, remain mandatory and MUST run without screenshots (`screenshot: 'off'`; no `toHaveScreenshot()` outside `apps/web/e2e/visual/`; no `page.screenshot()`).

### Prisma ESM Configuration Verification (/speckit-implement MUST verify)
- Before completing implementation, verify Prisma generator is correctly configured for ESM:
- ```bash
- # importFileExtension MUST be in prisma/schema (base.prisma)
- rg -q 'importFileExtension' apps/api/prisma/schema/*.prisma || echo 'FAIL: importFileExtension missing from Prisma generator config'
- 
- # NO post-processing scripts for imports
- ls apps/api/scripts/*fix*import* 2>/dev/null && echo 'FAIL: found import-fixing script - delete it and fix generator config instead'
- ls scripts/*fix*import* 2>/dev/null && echo 'FAIL: found import-fixing script - delete it and fix generator config instead'
- 
- # build script MUST be plain 'nest build'
- jq -r '.scripts.build' apps/api/package.json | grep -qx 'nest build' || echo 'FAIL: build script must be exactly "nest build"'
- 
- # compiled client MUST land at dist/generated/prisma/client.js (rootDir src)
- test -f apps/api/dist/generated/prisma/client.js || echo 'FAIL: expected dist/generated/prisma/client.js after nest build'
- 
- # dev script MUST NOT include build step
- jq -r '.scripts.dev' apps/api/package.json | grep -qv 'build' || echo 'FAIL: dev script must not include build step (use nest start --watch)'
- ```
- FAIL implementation if `importFileExtension` is missing, import-fixing scripts exist, or scripts are misconfigured.

## Likely Project Shape


### Monorepo Root
- `pnpm-workspace.yaml` (`apps/*`, `packages/*`); `pnpm-lock.yaml` committed; `packageManager: pnpm@X.Y.Z`; Corepack via `npm i -g corepack@latest && corepack enable` because Node 25+ does not bundle it.
- Mandatory `.nvmrc` (exact Active LTS from `https://nodejs.org/dist/index.json`) and the same major in `engines`, `@types/node`, CI, Docker, and the README.
- `pnpm verify` script chains all offline validation steps; CI runs `pnpm verify` + `pnpm audit` (separate job) + semgrep + gitleaks.
- `Dockerfile` multi-stage non-root; `docker-compose.yml` for local PostgreSQL + Mailpit.

### API (`apps/api/`)
- `src/modules/<domain>/` — controller, service, DTOs (Zod), MCP tools, permissions manifest (`reserved: true` for lifecycle), repository, tests, `index.ts` barrel.
- `src/common/` — `PrismaModule` (exports `ExtendedPrismaClient`), `ConfigModule` (Zod env), `AuthModule` (`@nestjs/passport` + `@nestjs/jwt`, `JwtAuthGuard`, refresh tokens with family/reuse detection, `UserIdentity` for IdP linking), `AuthzModule` (custom `@Can()` + `PermissionsGuard`), `AuditModule`, `MailModule`, `I18nModule`, `ClsModule` (nestjs-cls), `HealthModule`, `McpModule`.
- `/health/live` (liveness), `/health/ready` (readiness) via `@nestjs/terminus`.
- `prisma/` — schema with soft delete + authz tables; `migrations/` run `prisma migrate deploy` pre-deploy.
- `openapi-v1.json` via `pnpm --filter api openapi:generate`; Swagger at `/docs` (auth-protected in prod).
- nestjs-pino structured JSON logs with correlationId; PII redaction (password, token, secret, rut, email, card data).

### Frontend (`apps/web/`)
- `src/features/<domain>/` — `components/`, `hooks/`, `api/`, `routes/`, `locales/es-CL.json` (plus `en.json` only if the spec requires it), `__tests__/`, `index.ts`.
- Co-located tests: `*.test.tsx` (RTL + MSW), `*.store.test.ts` (Zustand), `use*.test.ts` (hooks with MSW).
- `src/shared/` — App shell and layout only (e.g. language switcher); NOT for shadcn/ui components (those live in `packages/ui`).
- i18next + react-i18next namespaces per feature; `Intl` API for dates/numbers; TanStack Virtual for lists > 50 items.
- `e2e/*.spec.ts` — Playwright E2E with axe-core; assert on translated text via i18n keys/es-CL, not hardcoded strings.
- Scripts: `pnpm test:unit` (Vitest), `pnpm typecheck` (tsc --noEmit); API client via `pnpm --filter <package name from apps/web/package.json> api-client:generate`.

### Packages
- `packages/contracts/` — Shared Zod schemas (single source of truth); pagination, RFC 9457 errors; only coupling point. No `z.date()`—use `z.iso.datetime()`. Co-located `*.schema.test.ts`.
- `packages/ui/` — source-only shadcn/ui (`exports` to `./src/components/*.tsx`) + shared Tailwind config (do NOT test unmodified primitives).

## Code and PR Hygiene

- Principle XII applies: PR body sections, junk files, secrets, and diff-only gates.
- Principle XIII applies: names that reveal intent, short single-purpose functions, no magic numbers or strings, no duplication, explicit errors, and no commented-out or dead code.
- Clean code tools (ts): blocking on new lines.
- Run `.specify/scripts/bash/check-hygiene.sh` and paste the summary under Cómo se validó.
- Existing nest gates stay in force: diff coverage, gitleaks, Semgrep, jscpd.
- CODEOWNERS covers auth, throttle, casl, and uploads.
- Pull request titles do not use the Merge exemption.
