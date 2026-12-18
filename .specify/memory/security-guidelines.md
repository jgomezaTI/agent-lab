# Stack Security Guidelines

**Stack ID**: `nestjs-react`
**Display Name**: NestJS + React (API + SPA)

## Security Profile

This stack separates API and SPA concerns, requiring security at both boundaries. The NestJS API enforces authentication via HttpOnly cookies and CSRF tokens, authorization via guards, and input validation via pipes. The React SPA must treat all authorization as advisory and include CSRF tokens in mutating requests. Prisma prevents SQL injection when used correctly, but raw queries and exposed model fields remain risks.

## Security Controls


### API Security (`apps/api`)
- Apply a global `JwtAuthGuard` that denies by default; mark public routes explicitly with `@Public()` decorator.
- Guard order: global `JwtAuthGuard` (with `@Public()` opt-out) → `PermissionsGuard` (CASL `@Can()`). Authentication never grants permissions; roles/permissions always come from Role/Permission tables.
- CSRF: signed double-submit pattern (`csrf-csrf`); validate `Origin` and `Sec-Fetch-Site` headers; use `__Host-` cookie prefix for session cookies.
- MFA: TOTP required for admin roles (`auditoria`, `usuarios:*`, permission management); `speakeasy` or similar.
- Throttler: `@nestjs/throttler` with shared storage (Postgres or optional Redis) across replicas; per-account lockout, not only IP-based.
- Client IP for audit and rate limits is `request.ip`. Set `trust proxy` only when `TRUST_PROXY` is `loopback` or a hop count; validate it and reject `true`. Do not read `X-Forwarded-For` directly. CSP is served by whoever serves `index.html` (CloudFront/nginx).
- Session timeouts: inactivity timeout via refresh token window; absolute timeout via refresh token family expiration.

### Authentication (`AuthModule`)
- Use official `@nestjs/passport` + `@nestjs/jwt` in a dedicated `AuthModule` (`apps/api/src/modules/auth/`), separate from `AuthzModule`.

#### Local Login
- Email + password authentication; hash passwords with Argon2id (`argon2` package); apply `@nestjs/throttler` on `/auth/login` and `/auth/reset-password`.

#### JWT Token Strategy
- Short-lived access token (~15 min) and rotating refresh token (~7-30 days, configurable), both in HttpOnly + Secure + SameSite=Lax cookies.
- Refresh tokens stored hashed in DB with family/generation tracking; reuse detection revokes the entire token family (prevents replay attacks).
- Logout invalidates refresh token family; admin can revoke all sessions for a user. Secrets and TTLs via Zod-validated env vars.
- NEVER store tokens in localStorage or sessionStorage; tokens are not accessible to JavaScript.

#### MCP and Machine Clients
- MCP and machine clients authenticate with `Authorization: Bearer <token>` validated by the same `JwtStrategy`/`JwtAuthGuard`.
- Alternative: scoped API tokens stored hashed in DB with expiration and permission restrictions. Same CASL rules apply to machine clients.

#### Third-Party IdPs (OPTIONAL, Disabled by Default)
- Google and Microsoft Entra ID via OpenID Connect (authorization code + PKCE, state and nonce validated, issuer/audience checked).
- Use a generic OIDC Passport strategy (`openid-client` passport strategy) so both providers share one implementation.
- Do NOT use the archived `passport-azure-ad`; it is unmaintained and incompatible with modern Azure AD features.
- Microsoft: configurable tenant (single tenant id or `organizations`); NEVER accept `common` without an explicit allowed-tenant whitelist check.
- Enable providers via env flags (e.g., `OIDC_GOOGLE_ENABLED=true`); all providers disabled by default.
- After IdP callback, the API issues OUR own access/refresh cookies—IdP tokens are not used as app sessions and are not sent to the browser.

#### Identity Linking
- `UserIdentity` table: `provider`, `providerSubject` (unique per provider), `userId`, `email`, `linkedAt`.
- Link by `provider + providerSubject`, NEVER by email alone (email reuse across providers is a security risk).
- Only link to an existing account when IdP returns `email_verified: true` AND user explicitly confirms (or admin policy allows auto-link).
- JIT (Just-In-Time) provisioning is OFF by default; optional allowed email domains list for auto-provisioning.
- New IdP users get NO permissions until a role is assigned (or a configured default role is applied).

#### Authentication Audit Events
- Audit: login success/failure (without credentials), refresh token reuse (security event), logout, identity link/unlink, IdP login.
- Login error messages MUST be generic and translatable (i18n, es-CL); never reveal whether email exists or password was wrong.

#### Authentication Tests (Definition of Done)
- Unit tests: token rotation logic, refresh token reuse detection, OIDC callback validation with mocked IdP responses.
- Playwright E2E: local login/logout flow. IdP flows tested with a mock OIDC provider (e.g., `oidc-provider` in test), NOT real Google/Microsoft.

### Authorization (Custom AuthzModule + CASL)
- Implement `AuthzModule` with custom `@Can('category:action')` decorator and `PermissionsGuard` wired directly to `@casl/ability` and `@casl/prisma`.
- Do NOT use `@nestjs/authorization`—its class/method-based policies are incompatible with `category:action` string permissions.
- Apply the same `@Can()` decorator and `PermissionsGuard` to `@nestjs/mcp` tools; deny-by-default.

### Permission Organization: Categories and Actions
- Permissions are organized by CATEGORY (one per domain module, e.g., 'Usuarios', 'Pedidos', 'Artículos').
- Each category contains individually restrictable ACTIONS: `category:action` format (e.g., `usuarios:listar`, `usuarios:ver`, `usuarios:crear`, `usuarios:editar`, `usuarios:eliminar`, `usuarios:exportar`, plus custom actions).
- Standard actions per category: `listar`, `ver`, `crear`, `editar`, `eliminar`, `exportar`; add custom actions as needed (e.g., `pedidos:aprobar`, `usuarios:desactivar`).
- Code checks permissions via `@Can('category:action')`; NEVER check role names.

### Permission Manifests
- Each domain module declares its permission manifest in `src/modules/<domain>/<domain>.permissions.ts` with: category name, actions (code + description), optional field list for field-level permissions.
- When a new module or feature is created, the permission manifest MUST be created or updated.
- Reserved lifecycle actions (`restaurar`, `eliminar_permanente`) may be marked `reserved: true` in the manifest to avoid CI 'unused actions' failures while admin endpoints are not yet exposed.
- Run `pnpm permissions:sync` (idempotent Prisma script) on deploy/seed to upsert categories and actions into the database without modifying existing role assignments; removed permissions are flagged (not deleted) for review.
- CI test MUST fail if: (1) any REST endpoint or MCP tool references a permission not declared in a manifest, or (2) any manifest action (except `reserved: true`) is not used by any endpoint or MCP tool.
- Admin UI groups permissions by category for role assignment; actions are individually togglable.

### Record and Field Level Permissions
- Record-level conditions (e.g., same tenant, status=draft, owner) are defined in permission rules and enforced via `@casl/prisma` `accessibleBy(ability, action).ofType('Model')` + `createCaslExtension()` on Prisma Client.
- Field-level permissions control which fields can be read or updated; apply to response serialization and update DTO filtering.

### Permission Storage
- Store permissions in PostgreSQL via Prisma: `Role`, `PermissionCategory`, `Permission` (category ref, action code, description, optional `conditions` JSON, `fields` JSON), `RolePermission`, `UserRole`, `UserPermission`.
- Permissions are assignable to roles or directly to users; all permission changes MUST be audited.
- Each domain module declares its own permissions; `AuthzModule` aggregates abilities from all manifests using `@casl/ability` to build per-user abilities.
- Frontend uses `@casl/react` with rules served from `/me` endpoint for UI visibility only; the API ALWAYS enforces authorization.

### Unified Validation: Both Sides, Single Source
- Shared Zod schemas in `packages/contracts` are the SINGLE SOURCE OF TRUTH for all validation; do NOT duplicate hand-written rules.
- EVERYTHING must be validated on BOTH frontend (UX) and backend (authoritative); frontend validation alone is never sufficient.

### Backend Validation (Authoritative)
- Use Zod v4.2+ with `nestjs-zod`; register the validation pipe as `{ provide: APP_PIPE, useClass: createZodValidationPipe({ strictSchemaDeclaration: true }) }` (factory returns a class, not an instance—use `useClass`, not `useValue`).
- IMPORTANT: `strictSchemaDeclaration: true` throws `ZodSchemaDeclarationException` for ANY parameter without a Zod schema, including custom decorators like `@CurrentUser()`. Solution: create an `AppZodValidationPipe` wrapper that applies strict validation only to `@Body()`, `@Query()`, and `@Param()` decorators, or use `createZodValidationPipe({ strictSchemaDeclaration: false })` and rely on explicit DTO typing.
- Headers validated via custom decorator + `ZodValidationPipe`; uploads via `ParseFilePipeBuilder` + magic-bytes MIME check.
- Use Zod 4 top-level formats: `z.uuid()`, `z.email()`, `z.url()`, `z.iso.datetime()`.
- Dates in contracts: request fields use `z.iso.datetime()`; response dates use a shared codec `z.codec(z.iso.datetime(), z.date(), { decode: (s) => new Date(s), encode: (d) => d.toISOString() })` with `createZodDto(Schema, { codec: true })` so `Date` from Prisma is encoded to ISO strings; never a bare `z.date()` (not representable in JSON Schema/OpenAPI).
- Pagination schema: `z.coerce.number().int().min(1).max(100).default(20)` for `limit`; `page` min 1.
- Request schemas use `z.strictObject()` (reject unknown keys); response schemas use `z.object()` (strip unknown fields, forward compatible).
- Register `ZodSerializerInterceptor` globally; declare responses with `@ZodResponse({ status, type: Dto })` (serializes + documents OpenAPI + sets HTTP code); post-process Swagger with `cleanupOpenApiDoc()`.
- Do NOT apply `@ZodResponse()`/`@ZodSerializerDto()` on binary download/stream endpoints (`StreamableFile`); `ZodSerializerInterceptor` passes undecorated handlers through untouched.
- All request schemas strict (reject unknown keys) to prevent payload pollution.
- Validate MCP tool inputs with Zod schemas before processing; untrusted input even from agents.
- Validate and sanitize file uploads: filename, MIME type, size—Zod schema for file metadata.
- Define response schemas in Zod to control which fields are returned; validate outputs match expected shape.
- Business-rule validations (uniqueness, state transitions, balance checks) live in services with DB access.
- Return business-rule errors as RFC 9457 Problem Details with `errors` array containing field-level error codes and messages.

### Frontend Validation (UX)
- Forms: React Hook Form with `zodResolver` using schemas from `packages/contracts`; same schemas as backend DTOs.
- Route search params: TanStack Router `validateSearch` with Zod schema; type-safe and validated on navigation.
- API responses: validate critical responses with Zod `.safeParse()` in development to catch contract drift.
- Map RFC 9457 `errors` array to form field errors using `setError()` for server-side validation feedback.
- Frontend validation improves UX (instant feedback) but NEVER trust it for security; backend always re-validates.

### Data Access Security
- Access configuration only through `ConfigService.getOrThrow()`; keep secrets in environment variables with `.env.example` as documentation; never commit `.env` files.
- Use Prisma Client for all database access; never use `$queryRawUnsafe()` with string interpolation. Use `$queryRaw` tagged templates only when raw SQL is unavoidable.
- Use `select` or `omit` in Prisma queries to avoid returning sensitive fields (passwords, tokens, internal flags); align Prisma select with response Zod schemas.
- Apply `prisma migrate deploy` for shared environments; never use `prisma db push` outside local development. Migrations must be reversible or document rollback.
- Configure `PrismaService` with `OnModuleInit` (`$connect`) and `OnModuleDestroy` (`$disconnect`); call `app.enableShutdownHooks()` in `main.ts` for graceful shutdown.
- Hash passwords with Argon2id via `argon2` package; never store plaintext credentials.

### Soft Delete Security
- Soft delete is mandatory: models include `deletedAt DateTime?` and `deletedBy String?` (populated from `ClsService` when actor is known).
- Prisma Client extension intercepts `delete()` → `update({ deletedAt, deletedBy })` and `deleteMany()` → `updateMany({ deletedAt, deletedBy })`.
- Reads filter `deletedAt: null` by default; include-deleted only via explicit opt-in (separate method or CLS flag, never a Prisma arg).
- AND composition only for `findMany`, `findFirst*`, `count`, `aggregate`, `groupBy`, `updateMany`: wrap as `AND: [args.where ?? {}, { deletedAt: null }]` to preserve CASL OR trees.
- Unique ops (`findUnique`, `findUniqueOrThrow`, `update`, `delete`) use `{ ...where, deletedAt: null }` directly.
- Filter `deletedAt` in relation `include` (helper or lint); forbid nested `delete` in `update` (use explicit service call).
- Extension order: `$extends(createCaslExtension()).$extends(softDeleteExtension)` so soft-delete wraps CASL-filtered queries.
- **Model filtering**: The soft-delete extension MUST check if the model supports soft delete before applying filters. Not all models have `deletedAt`/`deletedBy` (e.g., User, Role, Permission are often not soft-deleted). Use a whitelist: `const SOFT_DELETE_MODELS = new Set(['Cliente', 'Producto']); if (!SOFT_DELETE_MODELS.has(model)) return query(args);`
- Inside interactive `$transaction`, soft-delete with explicit `tx.<model>.update({ deletedAt, deletedBy })` and write the audit row with the same `tx`; the extension redirect is a safety net outside transactions.
- `PrismaService` must export the `ExtendedPrismaClient` type so services and tests get correct typing.
- Unique constraints use partial indexes (`WHERE deletedAt IS NULL`) via migrations to allow re-use of soft-deleted values.
- Restore (`<category>:restaurar`) and hard delete (`<category>:eliminar_permanente`) are separate permissions—not granted by default.
- Hard delete requires justification (legal data erasure, retention policies) and full audit logging.
- Cascades handled consistently: soft-deleting a parent soft-deletes or detaches children per business rules.

### Cross-Cutting Context (nestjs-cls)
- Use `nestjs-cls` (AsyncLocalStorage) to propagate request context transport-agnostically—required because `@nestjs/mcp` forbids `Scope.REQUEST` providers.
- Populate the CLS store via both an HTTP interceptor and an MCP interceptor with: userId, clientId, origin (REST/MCP/job), IP, requestId.
- `AuditModule` and the Prisma soft-delete extension (`deletedBy`) read from `ClsService` to capture actor context without injecting request-scoped providers.

### Comprehensive Auditing (Constitution-Level Principle)
- EVERY relevant action MUST be audited—this is a foundational stack principle, not optional.
- Audit record fields: who (userId, clientId), what (action, permission), when (timestamp), which (entity, recordId), before/after values (sensitive fields masked), origin (REST/MCP/job), context (IP, userAgent, requestId).
- Audited actions: create, update, soft delete, restore, hard delete, permission/role changes, login/logout/failed auth, exports, MCP tool calls.

#### Audit Snapshot Types (NO `any`)
- Store before/after snapshots in Prisma `Json` fields using `Prisma.InputJsonValue`, NEVER `any`:
- ```typescript
- import { Prisma } from '../generated/prisma/index.js';
- 
- interface AuditPayload {
-   before: Prisma.InputJsonValue | null;
-   after: Prisma.InputJsonValue | null;
- }
- 
- // In service:
- const snapshot: Prisma.InputJsonValue = {
-   id: entity.id,
-   nombre: entity.nombre,
-   // ... only non-sensitive fields
- };
- await this.auditService.log({ entity: 'Cliente', action: 'update', before: oldSnapshot, after: snapshot });
- ```
- For reading audit records, use `Prisma.JsonObject` with validation or type guards.
- Implementation: `AuditModule` reads actor context from `ClsService`; automatic capture via NestJS interceptor and/or Prisma Client extension.
- Storage: append-only `AuditLog` table enforced at DB level (role with only INSERT/SELECT on AuditLog or trigger denying UPDATE/DELETE).
- Audit write MUST be in same `$transaction` as the business operation or use an outbox pattern for eventual consistency.
- Frontend: user-visible paginated audit view with filters (entity, action, user, date range); permission category `auditoria` with `ver` and `exportar` actions.
- Retention: monthly partitions dropped by a separate DB role with truncate permission; configurable policy (audit 1 year, logs 90 days).
- Sensitive data: NEVER log passwords, tokens, secrets, or PII unmasked; use field-level masking rules.
- Each domain module must declare which actions are audited; plan checks verify new features include audit trail.

### Performance Principles (Constitution-Level)
- Performance is a first-class requirement; these principles are foundational, not optional optimizations.

#### No N+1 or Repeated Queries
- Load relations in one query with Prisma `include`/`select`; batch multiple lookups with `findMany` + `where: { id: { in: ids } }`.
- NEVER query inside loops; always fetch related data upfront or use batching patterns.

#### Fetch Only What's Needed
- Use explicit `select` in every Prisma query; never load full entities when only a subset of fields is needed.
- Pagination is mandatory for all list endpoints—no unbounded queries.

#### Indexes
- Every column used in `WHERE`, `ORDER BY`, or relations MUST have an index in the migration.
- Review heavy queries with `EXPLAIN ANALYZE`; add composite indexes where needed.
- Use partial indexes for soft-deleted records (e.g., `WHERE deletedAt IS NULL`) in unique constraints.

#### Async Heavy Work
- Exports, emails, notifications, and long-running processes MUST NOT block the HTTP request.
- Default to `@nestjs/event-emitter` for fire-and-forget async; `@nestjs/schedule` for cron jobs.
- BullMQ + Redis is OPTIONAL—recommended only when the project requires retries, durability, or high volume; do not mandate it by default.

#### Short Transactions
- No external calls (HTTP, email, file uploads) inside database transactions.
- Use `createMany`/`updateMany`/`deleteMany` for bulk operations instead of loops with individual operations.
- Keep transactions short; lock contention degrades throughput.

#### Measurable Performance Budget
- Target p95 < 300 ms for common endpoints; slow query threshold > 100 ms or full table scan on large tables.
- Enable Prisma slow query logging (`log: ['query', 'warn', 'error']` with duration threshold > 100 ms).

### Environment Validation (Fail Fast)
- Validate ALL environment variables at startup using Zod schema via `@nestjs/config`; fail immediately if required vars are missing or malformed.
- Document every environment variable in `.env.example` with descriptions; never commit `.env` files.
- Separate config by concern: `database.config.ts`, `auth.config.ts`, `app.config.ts`—each with its own Zod schema.

### Health Checks
- Implement health endpoints via `@nestjs/terminus`: `/health/live` (liveness: process alive) and `/health/ready` (readiness: DB and critical deps connected).
- Use `setGlobalPrefix('api', { exclude: [{ path: 'health/(live|ready)', method: RequestMethod.GET }] })` so health endpoints remain at root path.
- Health controllers use `VERSION_NEUTRAL` to stay outside API versioning; MCP module declares explicit path with `VERSION_NEUTRAL`.
- Kubernetes/Docker use these endpoints; readiness failures prevent traffic routing during startup or dependency issues.

#### Final Routes Example
- With global prefix `api`, versioning `v1`, and proper exclusions:
  - `/health/live` — Liveness probe (VERSION_NEUTRAL, no prefix)
  - `/health/ready` — Readiness probe (VERSION_NEUTRAL, no prefix)
  - `/docs` — Swagger UI (VERSION_NEUTRAL, auth-protected in prod)
  - `/api/v1/clientes` — REST API endpoint
  - `/api/v1/auth/login` — Authentication
  - `/api/v1/mcp` — MCP Streamable HTTP (VERSION_NEUTRAL path `/mcp` under global prefix, or explicit `/api/v1/mcp`)

### Structured Logging with Correlation
- Use `nestjs-pino` for structured JSON logging; include `correlationId`/`requestId` in every log entry.
- Propagate `correlationId` from HTTP requests to async jobs and audit records for full request tracing.
- Redact sensitive fields before logging: `password`, `token`, `secret`, `authorization`, `cookie`, `creditCard`, `cvv`, `rut` (Chilean ID), `email` in auth contexts.
- Configure log levels per environment: `debug` in development, `info` in production.

### Chilean Personal Data Protection (Ley 19.628 / Ley 21.719)
- Maintain a data inventory documenting what personal data is collected, why, and how long it is retained.
- Record legal basis for processing: consent, contract, legal obligation, or legitimate interest.
- Implement data subject rights: access (view own data), rectification (correct data), and erasure/portability.
- Erasure requests: anonymize data OR invoke hard delete via `<category>:eliminar_permanente` (restricted, audited, requires `reason` field).
- Default retention: personal data 2 years unless legal requirement; audit logs 1 year; application logs 90 days—configurable per project.
- Breach notification: document procedure to notify authority (within 72h) and affected users if high risk.
- Data minimization: collect only necessary data; avoid storing sensitive data (health, biometrics) unless explicitly required.

#### Chilean RUT and Phone Validation (packages/contracts)
- RUT (Rol Único Tributario): Chilean tax/ID number in format `12.345.678-9` (with dots and hyphen) or `12345678-9` (no dots).
  - `z.string().max(12)` is too restrictive for formatted RUT with dots (e.g., `12.345.678-K` is 12 chars); use `max(14)` for safe margin or strip dots before validation.
  - Create a `rutSchema` with `z.preprocess()` to normalize: strip dots, uppercase verifier digit, validate checksum.
  - Store normalized (no dots, uppercase K), display formatted on read.
- Phone (`telefono`): Chilean format `+56 9 XXXX XXXX` (mobile) or `+56 2 XXXX XXXX` (landline).
  - Empty string `telefono: ''` breaks React Hook Form controlled inputs; use `z.string().optional()` with `undefined` for empty, not empty string.
  - Use `z.preprocess()` to normalize: strip spaces, ensure `+56` prefix.
  - RHF: use `setValueAs` in field registration to handle normalization on blur/submit.
- Example normalization:
- ```typescript
- const rutSchema = z.preprocess(
-   (val) => typeof val === 'string' ? val.replace(/\./g, '').toUpperCase() : val,
-   z.string().regex(/^\d{7,8}-[\dK]$/, 'RUT inválido')
- );
- ```

### Rate Limiting and Headers
- Apply `@nestjs/throttler` with appropriate limits on login, password reset, and sensitive write endpoints.
- Enable Helmet middleware for security headers; configure CORS with explicit `origin` allowlist matching frontend URLs—never use `origin: '*'` or `credentials: true` with wildcard.
- Validate uploads server-side: check real MIME type against allowlist, enforce size limits, reject executable extensions, store outside public directory, serve through authenticated endpoints.
- Use a global exception filter that returns safe error responses in production; never expose stack traces, Prisma errors, or internal paths.

#### pnpm audit Gate
- Run `pnpm audit` in CI as a separate job (not in `pnpm verify`—audit requires network and can fail without code changes).
- Block on high and critical vulnerabilities in production dependencies; resolve before deployment.
- Dev-only vulnerabilities (e.g., Vitest UI, testing tools): document in `SECURITY.md` or `.audit-exceptions.json` with justification, reassess quarterly.
- Example exception format: `{ "package": "@vitest/ui", "severity": "moderate", "reason": "Dev-only, not in production bundle", "reviewed": "2026-11-12" }`.
- Run `pnpm audit --prod` to audit only production dependencies when dev exceptions are documented.

### REST API Documentation (Mandatory)
- Use `@nestjs/swagger` with `nestjs-zod` integration to generate OpenAPI from Zod schemas automatically.
- Every endpoint MUST have `@ApiTags`, `@ApiOperation`, and documented responses (success + applicable 400/401/403/404/422).
- Declare authentication on endpoints with `@ApiCookieAuth()` or `@ApiBearerAuth()` as applicable.
- Expose Swagger UI at `/docs` only outside production or behind authentication; never expose unauthenticated in production.

### Deterministic OpenAPI Generation
- File name: `openapi-v1.json` (one spec per API version); versioned in repo.
- Scripts MUST be deterministic and DB-free: `pnpm --filter api openapi:generate` and `pnpm --filter web api-client:generate`.
- `openapi-diff` in CI blocks breaking changes vs. base branch (main) but does NOT block new endpoints in the same PR.
- Use URI versioning (`/api/v1/...`) for API evolution; document versioning strategy.
- Return errors in RFC 9457 Problem Details format; document the standard error schema in OpenAPI.

### Server-Side Pagination (Mandatory)
- ALL list/collection endpoints MUST be paginated server-side; no unbounded lists.
- Define a standard pagination Zod schema in `packages/contracts`; document in OpenAPI for all list endpoints.
- Enforce default page size (e.g., 20) and max page size (e.g., 100); reject requests exceeding max.
- Use cursor-based pagination for large/infinite datasets (better performance, no offset drift); offset/page allowed for admin tables.
- Require stable sorting (include unique field like `id` in ORDER BY) to prevent duplicate/missing items across pages.
- Whitelist allowed filter fields and sort columns; reject arbitrary filter/sort parameters.
- Combine Prisma `take`/`skip` (or `cursor`) with CASL `accessibleBy()` filtering for paginated queries.
- MCP list tools MUST also be paginated with the same schema; return pagination metadata in tool output.

### MCP Security (`@nestjs/mcp`)

#### Package Version
- `@nestjs/mcp` is currently 0.0.x (pre-1.0); minimum tested version is `0.0.4`. Pin exact version; watch changelog for breaking changes.
- Use the OFFICIAL `@nestjs/mcp` package with `@modelcontextprotocol/server` `^2.4.0` and Zod v4.2+; do NOT use `@rekog/mcp-nest` or deprecated `@modelcontextprotocol/sdk` imports.

#### MCP Authentication Modes
- **Pilot/Development mode**: Bearer token validated by the same `JwtStrategy` used for REST (app's own JWT). Simple to implement, works with the existing auth flow.
- **Production/Full OAuth 2.1 mode (Phase 2)**: `/mcp` as an OAuth 2.1 resource server with proper token introspection, audience validation (RFC 8707), and scope mapping. Recommended for production multi-client scenarios.
- MCP auth: `/mcp` accepts `Authorization: Bearer` only (no cookies); CSRF check exempt only for that route; validate `Origin` header.

#### AuthInfo Contract
- `McpTokenVerifier.verifyAccessToken()` MUST return `AuthInfo` (imported from `@modelcontextprotocol/server`, NOT from `@modelcontextprotocol/sdk`). Required fields: `token`, `clientId`, `scopes`, `expiresAt` (number, UNIX seconds), and `resource` (URL matching `auth.resource`).

#### Lazy Secret Resolution (CRITICAL for testing)
- **NEVER read JWT secret at module import time.** If `McpJwtVerifier` reads `ConfigService.get('JWT_SECRET')` in its constructor AND the module is imported before env vars are set, tests will fail or be skipped.
- **Registration (required)**: `McpModule.forRoot` with the verifier class. The class reads the JWT secret inside `verifyAccessToken`, after configuration is available, not at import:
- ```typescript
- McpModule.forRoot({
-   name: 'api', version: '1.0.0', path: 'mcp',
-   decorators: [Public(), SkipCsrf()],
-   imports: [AuthModule],
-   auth: { verifier: BearerVerifier, resource: new URL('http://127.0.0.1/api/v1/mcp'), authorizationServers: ['http://127.0.0.1'] }
- });
- ```
- **Verifier**: Lazy resolution inside `verifyAccessToken` — read the secret on first call, not in the constructor:
- ```typescript
- class McpJwtVerifier implements McpTokenVerifier {
-   private secret?: string;
-   constructor(private jwt: JwtService, private config: ConfigService) {}
-   async verifyAccessToken(token: string): Promise<AuthInfo> {
-     this.secret ??= this.config.getOrThrow('JWT_SECRET');
-     // ... use this.secret
-   }
- }
- ```
- **Test setup**: E2E tests set env vars in a `setupFiles` script that runs BEFORE `AppModule` is imported. Example `vitest.config.ts`:
- ```typescript
- export default defineConfig({ test: { setupFiles: ['./test/setup-env.ts'] } });
- // test/setup-env.ts
- process.env.JWT_SECRET = 'test-secret-min-32-chars-for-hs256!!';
- process.env.MCP_RESOURCE = 'http://localhost:3000/mcp';
- ```

#### Module Registration
- `McpModule.forRoot({ name, version, path: 'mcp', decorators: [Public(), SkipCsrf()], imports: [AuthModule], auth: { verifier: BearerVerifier, resource, authorizationServers, scopesSupported } })` — pass the verifier as a class and import the module that exports `JwtModule`. Resolve the JWT secret inside `verifyAccessToken`, not at import. Mount that module only when `MCP_ENABLED` is `true` or `1`; the example env defaults to `false`.

#### MCP Tool Implementation
- Tools: `@Tool({ name, description, inputSchema, outputSchema?, annotations, scopes? })` with handler `(input, ctx: McpContext)`; identity comes from `ctx.authInfo` (guards: `context.getType<McpContextType>() === 'mcp'` + `McpExecutionContext.create(context).getAuthInfo()`). `@CurrentUser()` is for HTTP controllers only.
- MCP requests do NOT pass through HTTP middleware; `ClsService` context is unavailable in tool handlers. Do not call `cls.set()` or `cls.get()` in MCP tools.

#### MCP Auth/Testing Checklist
  - Verifier returns `AuthInfo` with `token`, `clientId`, `scopes`, `expiresAt`, and `resource` (all required)
  - `AuthInfo.resource` MUST be a `URL` matching `auth.resource` config (not a string)
  - Import `AuthInfo` from `@modelcontextprotocol/server`
  - Guards check `context.getType<McpContextType>() === 'mcp'` before calling `McpExecutionContext`

#### Mandatory MCP E2E Tests (CRITICAL)
- **Every MCP module MUST have these test cases. Do NOT accept multiple status codes (e.g., `expect([401,403,406])`) — be exact.**
- **1. No token / invalid token → exact 401 + WWW-Authenticate**:
- ```typescript
- // Use supertest for HTTP-level auth tests (connectMcpClient bypasses HTTP auth)
- it('returns 401 without token', async () => {
-   const res = await request(app.getHttpServer()).post('/api/v1/mcp').send({});
-   expect(res.status).toBe(401); // EXACT, not .toBeOneOf([401,403])
-   expect(res.headers['www-authenticate']).toMatch(/^Bearer/);
- });
- ```
- **2. Valid token lists tools**:
- ```typescript
- it('lists tools with valid token', async () => {
-   const client = await connectMcpClient(app, { token: validJwt });
-   const tools = await client.listTools();
-   expect(tools.tools.length).toBeGreaterThan(0);
-   expect(tools.tools.map(t => t.name)).toContain('clientes_listar');
- });
- ```
- **3. Valid token calls tool successfully**:
- ```typescript
- it('calls tool with valid token and permission', async () => {
-   const client = await connectMcpClient(app, { token: validJwt });
-   const result = await client.callTool({ name: 'clientes_listar', arguments: {} });
-   expect(result.content).toBeDefined();
- });
- ```
- **4. Valid token without permission → 403**:
- ```typescript
- it('returns 403 when user lacks permission', async () => {
-   const client = await connectMcpClient(app, { token: noPermissionJwt });
-   await expect(client.callTool({ name: 'clientes_listar', arguments: {} })).rejects.toThrow(/forbidden|403/i);
- });
- ```
- Map OAuth scopes to `category:action` permissions; `@Can()` remains the authoritative check.
- Apply `@Can()` policies to MCP tools exactly as to REST endpoints; each tool declares its required `category:action` permission.
- MCP tools accessing records MUST apply record-level conditions via `@casl/prisma` `accessibleBy(ability, action).ofType('Model')`; filtered data only.
- Destructive or sensitive MCP tools MUST require explicit authorization, clear descriptions, and `annotations.destructiveHint` or equivalent metadata.
- Apply rate limiting to MCP tool invocations; log all tool calls for audit with caller identity, permission checked, and input summary.
- Never return secrets, credentials, tokens, or restricted fields in MCP tool outputs; apply field-level permissions to output filtering.
- Treat MCP tool inputs as untrusted; validate with Zod schemas and be aware of prompt-injection risks—do not execute arbitrary code or queries from tool input.

### Frontend Security (`apps/web`)
- Never store secrets, API keys, or auth tokens accessible to JavaScript; rely on HttpOnly cookies set by the API.
- Include CSRF token in all mutating requests (POST, PUT, PATCH, DELETE); read it from the designated cookie or header.
- Never use `dangerouslySetInnerHTML` without DOMPurify or equivalent sanitization.
- Generate typed API clients from the OpenAPI spec; do not hardcode endpoints or duplicate response types.
- Use shared Zod schemas from `packages/contracts` with React Hook Form and `zodResolver` for frontend validation.
- Use Content Security Policy headers served by the API or deployment platform to mitigate XSS.

### Implementation Priorities (P0/P1/P2)
- Not all requirements are day-one blockers. Implement in phases:

#### P0 — Day One (MVP blockers)
  - Auth: `@nestjs/passport` + `@nestjs/jwt`, HttpOnly cookies, basic refresh rotation
  - AuthzModule + CASL: `@Can()` decorator, permission manifests, `accessibleBy()` for lists
  - Soft delete: Prisma extension, `deletedAt` filter, `restaurar`/`eliminar_permanente` permissions
  - Audit: `AuditModule` with append-only table, basic CUD + auth events
  - i18n: es-CL default, `nestjs-i18n` for API, `react-i18next` for frontend, no hardcoded strings
  - Verify gates: `pnpm verify` (lint, typecheck, tests), `pnpm audit` (high/critical block)
  - Health endpoints: `/health/live`, `/health/ready`
  - Structured logging: `nestjs-pino` with correlationId
  - Env validation: Zod schema at startup

#### P1 — Second Iteration
  - CSRF: `csrf-csrf` signed double-submit pattern (can start with SameSite=Lax cookies for pilot)
  - MFA: TOTP for admin roles (`speakeasy` or similar)
  - Mail outbox: durable `EmailOutbox` table + `@nestjs/schedule` worker
  - Audit partitions: monthly partitions, retention policy automation
  - `openapi-diff` in CI: detect breaking changes vs. main
  - Throttler: `@nestjs/throttler` on sensitive endpoints

#### P2 — Future Enhancements
  - Field-level `accessibleBy()`: fine-grained field permissions in responses/updates
  - SAST: `semgrep` integration
  - Secret scanning: `gitleaks` or `trufflehog` in CI
  - SBOM: `@cyclonedx/cyclonedx-npm` for supply chain visibility
  - Full OAuth 2.1 resource server for MCP (vs. pilot Bearer mode)
  - BullMQ + Redis for durable async jobs (if volume/durability needs grow)

### CI/CD Gates (Required)
- All gates must pass before merge: lint (`eslint`), typecheck (`tsc --noEmit`), tests with coverage, `pnpm audit` (high/critical block).
- Coverage thresholds: 80% for services and permission policies; 70% for controllers; 60% for components.
- `openapi-diff` to detect breaking API changes (P1); `madge --circular --exclude '**/generated/prisma/**'` for cycle detection (Prisma 7 client has internal cycles); `eslint-plugin-boundaries` so `apps/api` and `apps/web` never import each other, `apps/api` does not import `@demo/ui`, and `packages/contracts` imports no app. Shared types and schemas go in `packages/contracts`.
- SAST with `semgrep` or equivalent (P2); secret scanning with `gitleaks` or `trufflehog` (P2)—fail on findings when enabled.

### Dependency Management
- Configure Renovate or Dependabot for automated dependency updates; review and merge security patches promptly.
- Generate SBOM (P2) for supply chain visibility (`@cyclonedx/cyclonedx-npm` or equivalent).

### Container and Deployment
- Dockerfile: multi-stage build, non-root user, current Active Node LTS major pinned with digest (`node:<lts-major>-alpine@sha256:...`, same major as `.nvmrc`), only production dependencies in final image. Resolve `<lts-major>` from `https://nodejs.org/dist/index.json` (see Node.js Active LTS); never a remembered major, never odd/Current/alpha, never a floating `lts` or `latest` tag.
- Inject secrets via environment variables or mounted files at runtime; never bake secrets into images.
- Set `TZ=UTC` in container; `@Cron` expressions use `{timeZone:'America/Santiago'}` where business hours matter.

### Database Migrations in CI/CD
- Run `prisma migrate deploy` as a pre-deploy job; never run migrations during application startup.
- Backup database before applying migrations in staging/production; document rollback or forward-fix procedure.
- Test migrations in CI against a real PostgreSQL instance (not SQLite) before deploying.

### Time Zones
- Store all timestamps in UTC (`DateTime @default(now()) @db.Timestamptz(3)` in Prisma); never store local times.
- Convert to user's timezone (`America/Santiago` default for Chile) in frontend using `date-fns-tz` or Intl API.
- API responses always return UTC ISO 8601 timestamps; frontend handles display conversion.
- `@Cron` jobs requiring Chilean business hours use `{timeZone:'America/Santiago'}`; container TZ remains UTC.

### Internationalization (Multi-Language from Day One)
- NO hardcoded user-facing strings anywhere—all text must be externalized for translation.
- Default locale: `es-CL` (overrides the default `product_locale` for this stack); resolve from user preference → `Accept-Language` header → fallback `es-CL`.

#### Frontend (`apps/web`)
- Use `i18next` + `react-i18next`. Locale files follow the feature spec: if the spec requires only es-CL, ship `locales/es-CL.json` and do not add `en.json` or a language switcher. Add `en` only when the spec asks for it. `/speckit.plan` records that resolution under MAS Stack Validation so stack defaults do not contradict the spec.
- CI MUST validate that all keys exist in `es-CL` locale; fail build on missing keys (does not block dynamic keys).
- Lazy-load translation namespaces per route; provide language switcher in UI.
- Use `Intl` API for locale-aware date, number, and currency formatting—never hardcode formats.

#### Backend (`apps/api`)
- Use `nestjs-i18n` (or equivalent) for translated error/validation messages; configure Zod error map for i18n.
- Translate emails, exports, and user-facing API responses based on resolved locale.
- Document translatable DB content strategy (e.g., JSON columns, separate translation tables) when needed.

#### CI
- Run i18n key check in CI: fail if translation keys are missing for `es-CL` (do not fail on dynamic key prefixes).

### API Versioning
- Use NestJS URI versioning (`/api/v1/...`); new major version only for breaking changes detected by `openapi-diff` in CI.
- Deprecation policy: add `Deprecation` and `Sunset` headers to deprecated endpoints; document notice period (e.g., 6 months) before removal.
- Generate one OpenAPI spec per version (`openapi-v1.json`, `openapi-v2.json`); version specs in repo.

### Email (AWS SES via SMTP)
- Configure SMTP credentials via env vars (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_TLS`); validate with Zod env schema.
- Use a dedicated mail module (`@nestjs-modules/mailer` or `nodemailer`); send emails asynchronously—never block HTTP requests.
- Durable outbox: write email job to `EmailOutbox` table in same transaction as business operation; `@nestjs/schedule` worker polls and sends with retries.
- BullMQ queue only if explicitly enabled (requires Redis); outbox pattern is the default for durability without Redis.
- Email templates are translatable (es-CL default); resolve locale from user preference.
- Audit email sends (recipient, template, timestamp) without logging PII or email content.
- Local development: use mail catcher (Mailpit or MailHog) instead of real SMTP; configure via env.
- Optional: handle SES bounces/complaints via SNS webhook to update user email status.

### Accessibility (WCAG 2.1 AA)
- All interactive elements must be keyboard-navigable; visible focus indicators required.
- Provide `aria-label` or `aria-labelledby` for non-text interactive elements; use semantic HTML.
- Color contrast must meet WCAG 2.1 AA (4.5:1 for normal text, 3:1 for large text).
- Run `axe-core` checks in component tests and Playwright E2E; fail CI on critical a11y violations.

### Frontend Testing & Quality Gate (Mandatory, Definition of Done)
- Every new feature, hook, store, schema, or route MUST include automated tests before the task is complete.
- Stack: Vitest + React Testing Library (`@testing-library/user-event`) + MSW for API mocking; Playwright E2E at `apps/web/e2e/*.spec.ts`.
- Zod schemas in `packages/contracts/*.schema.ts`: co-located `*.schema.test.ts` testing valid payloads, missing required fields, type mismatches, edge cases.
- Zustand stores (`*.store.ts`): co-located `*.store.test.ts` verifying initial state and all actions.
- TanStack Query hooks (`use*.ts`): test with MSW handlers for loading/success/error states; NEVER mock `useQuery` directly.
- Feature components and forms (`*.tsx`): co-located `*.test.tsx`; query strictly by role/label (`getByRole`, `getByLabelText`); test interactions and validation messages; do NOT test implementation details or Tailwind classes.
- Do NOT generate tests for unmodified shadcn/ui primitives in `packages/ui`.
- Critical user flows (auth, CRUD, multi-step forms): Playwright spec with accessible locators; assert on translated text via i18n keys/es-CL, not hardcoded strings.
- Playwright and Vitest tests MUST NOT generate or save screenshots, video, or traces (`screenshot`, `video`, and `trace` are `'off'` in `playwright.config.ts`; no `page.screenshot()`, `toHaveScreenshot()`, or `toMatchSnapshot()` with image files), except visual fidelity tests in `apps/web/e2e/visual/` (`toHaveScreenshot`, versioned baselines, screens listed in `fidelity-map.json`).
- AI agents MUST NOT take, generate, or save ad hoc screenshots during `/speckit.implement`, demos, or pilots—not with Playwright, not with a browser, and not with scripts. Visual review of product work is performed by a human (revisión visual humana), except the opted-in fidelity baselines in `apps/web/e2e/visual/`. Playwright + axe-core gates, including computed Tailwind style verification, remain mandatory and MUST run without screenshots (`screenshot: 'off'`; no `toHaveScreenshot()` outside `apps/web/e2e/visual/`; no `page.screenshot()`).
- Verification: before finishing any task run `pnpm test:unit` (Vitest) and `pnpm typecheck` (`tsc --noEmit`) and fix all failures; both are part of offline `pnpm verify`.

#### Test Quality Rules (CRITICAL — /speckit-analyze and /speckit-implement enforce these)
- **Tautological tests are FORBIDDEN**: Tests that only exercise helper functions or mocks defined within the same test file are invalid. Every test MUST import and exercise code from production source files (`src/`).
  - Bad: `describe('MyHelper', () => { const helper = () => 'test'; it('works', () => expect(helper()).toBe('test')); })`
  - Good: `import { MyService } from '../my.service.js'; it('returns data', () => expect(service.getData()).toBeDefined());`
- **MCP tests MUST use real module**: MCP tool tests use `connectMcpClient(app, { token })` + `client.callTool({ name, arguments })` against the actual NestJS app, not mocked handlers.
  - 401 (no token): test with supertest against HTTP endpoint (`/api/v1/mcp`) because `connectMcpClient` bypasses HTTP auth
  - 403 (forbidden): use `connectMcpClient` with valid token lacking required permission
  - Success: use `connectMcpClient` with valid token having required permission
  - Filtered data: verify `accessibleBy()` returns only permitted records
- **Version verification in /speckit-implement**: Before declaring implementation complete, compare installed package versions against the Minimum Required Major Versions table. FAIL if any package is below minimum major (e.g., TanStack Table v8 when v9 required, React 18 when 19 required).
  - Run: `pnpm list @nestjs/core prisma zod react @casl/ability @tanstack/react-table @tanstack/react-router @tanstack/react-query madge --depth=0`
  - Compare each major version against the table; flag any below minimum

#### Vitest + unplugin-swc for NestJS ESM (apps/api)
- NestJS 12 ESM requires decorator metadata for DI. Vitest alone does not emit this; use `unplugin-swc` with SWC:
- ```typescript
- // apps/api/vitest.config.ts
- import swc from 'unplugin-swc';
- import { defineConfig } from 'vitest/config';
- export default defineConfig({
-   test: { globals: true, root: './' },
-   plugins: [swc.vite({ module: { type: 'es6' }, jsc: { transform: { legacyDecorator: true, decoratorMetadata: true } } })],
- });
- ```
- Dependencies: `pnpm add -D vitest unplugin-swc @swc/core`.
- Without `decoratorMetadata: true`, NestJS constructor injection fails with `undefined` dependencies.

#### Testing TanStack Router Components
- Components using TanStack Router hooks (`useSearch`, `useParams`, `useNavigate`, `Link`) require a router context:
- ```typescript
- // test-utils/router-wrapper.tsx
- import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';
- const rootRoute = createRootRoute();
- const testRoute = createRoute({ getParentRoute: () => rootRoute, path: '/test', component: () => null });
- const routeTree = rootRoute.addChildren([testRoute]);
- export function createTestRouter(initialPath = '/test') {
-   return createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [initialPath] }) });
- }
- export function RouterWrapper({ children }: { children: React.ReactNode }) {
-   const router = createTestRouter();
-   return <RouterProvider router={router}>{children}</RouterProvider>;
- }
- ```
- Use in tests: `render(<MyComponent />, { wrapper: RouterWrapper })`.
- For route-specific search params, create a custom route tree with `validateSearch` matching the real route.

## Sensitive Data Surfaces

- User credentials, session cookies, CSRF tokens, and refresh tokens.
- Database records containing PII, internal IDs, or business-sensitive information.
- API responses that may inadvertently include Prisma model fields not intended for exposure.
- File uploads and downloads with user-provided content.
- Frontend state that may cache sensitive API responses.

## Security Pitfalls

- Hallucinated NestJS imports or decorators that do not exist in the installed version (e.g., importing from wrong `@nestjs/*` package).
- Missing global `JwtAuthGuard` registration, leaving endpoints unprotected by default.
- Storing auth tokens in localStorage instead of using HttpOnly cookies, exposing them to XSS.
- Missing or misconfigured CSRF protection, enabling cross-site request forgery.
- Using `prisma db push` in shared or production environments instead of `prisma migrate deploy`.
- Using `$queryRawUnsafe()` with string interpolation or concatenation, enabling SQL injection.
- Returning full Prisma models in responses without `select`/`omit`, leaking password hashes or internal fields.
- Committing `.env` files with production secrets to version control.
- Placing authorization logic only in React components without backend guard enforcement.

### Authentication Pitfalls
- Using `passport-azure-ad` (archived, unmaintained) instead of a generic OIDC strategy (`openid-client`) for Microsoft Entra ID.
- Storing refresh tokens in plaintext instead of hashed with family/reuse detection.
- Linking IdP accounts by email alone instead of `provider + providerSubject`—email reuse across providers leads to account takeover.
- Accepting Microsoft tenant `common` without an allowed-tenant whitelist, allowing any Azure AD tenant to authenticate.
- Using IdP tokens as app sessions instead of issuing your own access/refresh cookies after callback.
- Revealing whether email exists in login errors; login error messages must be generic and translatable.
- Skipping throttling on `/auth/login` and `/auth/reset-password`, enabling brute-force attacks.

### Authorization Pitfalls
- Checking role names in code (e.g., `if (user.role === 'admin')`) instead of checking permissions (`@Can('category:action')`).
- Authorizing only in the UI with `@casl/react`; the API must ALWAYS enforce via `@Can()` and `accessibleBy()`.
- Returning list queries without `accessibleBy()` filtering, exposing records the user should not see.
- Returning fields the user lacks permission to read; apply field-level filtering to responses.
- Accepting updates to fields the user lacks permission to modify; filter incoming DTOs by field permissions.
- Hardcoding permissions in code instead of storing in database and loading into CASL abilities.
- Missing audit logging for permission changes (role assignments, permission grants/revokes).
- Adding endpoints or MCP tools without updating the domain's permission manifest (`<domain>.permissions.ts`).
- Forgetting to run `pnpm permissions:sync` after adding or changing permission manifests.
- Declaring permissions in manifests that are not used by any endpoint or MCP tool (CI should fail).
- Using permissions in `@Can()` that are not declared in any manifest (CI should fail).
- Confusing `@nestjs/bull` with `@nestjs/bullmq`; they have different APIs and the former is deprecated.
- Using `origin: '*'` in CORS configuration with `credentials: true`, which browsers reject but indicates misconfiguration intent.
- Using `dangerouslySetInnerHTML` in React without sanitization, enabling XSS.
- Forgetting to include CSRF token in fetch/axios requests from the SPA.

### Validation Pitfalls
- Using class-validator/class-transformer instead of Zod; the stack requires Zod v4.2+ everywhere.
- Using Zod v3 instead of v4.2+; older versions are incompatible with `@nestjs/mcp` and `nestjs-zod`.
- Not configuring Zod request schemas as strict, allowing unknown keys to pass through (payload pollution).
- Defining validation schemas in multiple places instead of sharing from `packages/contracts`.

### MCP Pitfalls
- Using `@rekog/mcp-nest` (community package) instead of official `@nestjs/mcp`.
- Using deprecated imports from `@modelcontextprotocol/sdk` instead of `@modelcontextprotocol/server`.
- Exposing `/mcp` endpoint without OAuth 2.1 authentication, allowing unauthorized tool access.
- Using request-scoped providers in MCP tools; MCP operates outside HTTP request lifecycle.
- MCP tools directly accessing Prisma instead of calling domain services, bypassing business logic and authorization.
- Not applying rate limiting to MCP endpoint, enabling abuse.
- Returning secrets or excessive data in MCP tool outputs.

### Frontend Pitfalls
- Storing server state in Zustand instead of TanStack Query, leading to stale data and manual cache management.
- Using string-based routes instead of TanStack Router's type-safe route definitions.
- Making fetch calls outside the generated OpenAPI client, losing type safety and contract synchronization.
- Using CSS-in-JS runtime libraries instead of Tailwind CSS, adding bundle size and runtime overhead.

## Security Evidence

- Plan lists guards and their registration scope: global `JwtAuthGuard` (`@Public()` opt-out) → `PermissionsGuard`.
- Plan documents authentication flow: `@nestjs/passport` + `@nestjs/jwt`, short-lived access token (~15 min), rotating refresh token (hashed, family/reuse detection), HttpOnly + Secure + SameSite cookies, CSRF token generation/validation.
- If IdP enabled: plan documents OIDC strategy (`openid-client`, NOT `passport-azure-ad`), `UserIdentity` table, link by `provider + providerSubject`, JIT provisioning policy.
- Plan documents authorization strategy: custom `AuthzModule` with `@Can()` decorator and `PermissionsGuard` backed by CASL abilities, permission declarations per endpoint/tool.
- For each endpoint and MCP tool: plan lists required `category:action` permission, record-level conditions, and field-level restrictions.
- Plan documents permission schema: `Role`, `Permission`, `RolePermission`, `UserRole`, `UserPermission` tables and audit logging.
- Plan confirms list queries use `@casl/prisma` `accessibleBy()` to filter records by user permissions.
- Plan confirms response serialization applies field-level permissions; update DTOs are filtered by writable fields.
- Plan lists DTOs for each endpoint with validation decorators and response field selections.
- Plan confirms global `ZodValidationPipe` and `ZodSerializerInterceptor` with strict schemas from `packages/contracts`.
- Plan documents Prisma models touched, `select`/`omit` usage for responses, and migration strategy.
- Plan confirms CORS configuration with explicit origin allowlist.
- Plan lists upload endpoints with MIME validation rules, size limits, and storage paths.
- Plan confirms Helmet and throttler configuration for the deployment environment.
- QA covers authentication flows, CSRF validation, authorization denial paths (allowed + denied cases), and input validation rejection.
- QA includes tests for record-level filtering (user sees only permitted records) and field-level restrictions.
- Frontend plan documents API client generation from OpenAPI and CSRF token inclusion in requests.
- Frontend plan confirms `@casl/react` rules from `/me` are for UI visibility only; API enforcement is documented.
- Pull requests include `pnpm audit` results with remediation for high and critical severity issues.

## Plan Validation Use

Plans must cite how each security control is satisfied, how security evidence is produced, mark items not applicable with a reason, or document an explicit approved deviation.
