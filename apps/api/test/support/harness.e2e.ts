/** Shared e2e harness: one truncated + seeded e2e database per file, real Nest app, real Postgres. */
import "reflect-metadata";
import { execFileSync } from "node:child_process";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { PrismaPg } from "@prisma/adapter-pg";
import argon2 from "argon2";
import cookieParser from "cookie-parser";
import pg from "pg";
import request from "supertest";
import { AppModule } from "../../src/app.module.js";
import { applyRouting } from "../../src/http/routes.js";
import { PrismaClient } from "../../src/generated/prisma/client.js";
import { headerLines } from "../../src/http.js";
import { ConfigService } from "@nestjs/config";
import { hasAdminPermissions } from "../../src/modules/auth/session.token.js";
import { TotpCipherService } from "../../src/modules/auth/totp-cipher.service.js";
import { generateTotpCode } from "../../src/modules/auth/totp.token.js";
import { SystemIdGenerator } from "../../src/modules/platform/index.js";
import { GIT_CHECKOUT_PORT, type GitCheckoutPort } from "../../src/modules/repo-scanner/index.js";

export const PASSWORD = "e2e-password-1234";
/** Deterministic test-only keys; real keys come from `.env.local`. */
const TEST_VAULT_KEY = "a1".repeat(32);
const E2E_ADMIN_TOTP_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

const repoRoot = new URL("../../../..", import.meta.url).pathname;

export function prepareEnv(): void {
  process.env["JWT_ACCESS_SECRET"] ??= "test-access-secret-test-access";
  process.env["JWT_REFRESH_SECRET"] ??= "test-refresh-secret-test-refresh";
  process.env["VAULT_MASTER_KEY"] = TEST_VAULT_KEY;
  process.env["LOGIN_THROTTLE_LIMIT"] = "1000";
}

/** Truncate the e2e database, seed permissions, and point the app at it. */
export function resetDatabase(): void {
  prepareEnv();
  execFileSync("node", ["scripts/truncate-e2e.mjs"], { cwd: repoRoot, stdio: "ignore", env: process.env });
  execFileSync("pnpm", ["--filter", "@agentlab/api", "exec", "prisma", "db", "seed"], {
    cwd: repoRoot,
    stdio: "ignore",
    env: { ...process.env, DATABASE_URL: `${process.env["SEED_DATABASE_URL"] ?? ""}_not_e2e`, SEED_ADMIN_PASSWORD: "" },
  });
  process.env["DATABASE_URL"] = process.env["SEED_DATABASE_URL"];
}

export function testPrisma(): PrismaClient {
  const url = process.env["SEED_DATABASE_URL"];
  if (url === undefined || url.length === 0) throw new Error("SEED_DATABASE_URL is required");
  return new PrismaClient({ adapter: new PrismaPg(new pg.Pool({ connectionString: url })) });
}

/** One provider replacement: an injection token (or provider class) and the test double that stands in for it. */
export type ProviderOverride = readonly [token: symbol | string | (abstract new (...args: never[]) => unknown), value: unknown];

export async function bootApp(checkout?: GitCheckoutPort, overrides: readonly ProviderOverride[] = []): Promise<INestApplication> {
  const builder = Test.createTestingModule({ imports: [AppModule] });
  if (checkout !== undefined) builder.overrideProvider(GIT_CHECKOUT_PORT).useValue(checkout);
  for (const [token, value] of overrides) builder.overrideProvider(token).useValue(value);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication({ logger: ["error"], abortOnError: false });
  applyRouting(app);
  app.use(cookieParser());
  await app.init();
  return app;
}

export function server(app: INestApplication): Parameters<typeof request>[0] {
  const value: unknown = app.getHttpServer();
  if (typeof value !== "object" || value === null) throw new Error("HTTP server missing");
  return value as Parameters<typeof request>[0];
}

export async function createUser(
  prisma: PrismaClient,
  user: { email: string; permissions: readonly string[]; customerIds?: readonly string[] },
): Promise<string> {
  const passwordHash = await argon2.hash(PASSWORD, { type: argon2.argon2id });
  const isAdmin = hasAdminPermissions(user.permissions.map((code) => ({ permission: { code } })));
  const row = await prisma.user.create({ data: { email: user.email, passwordHash } });
  if (isAdmin) {
    const cipher = new TotpCipherService(new ConfigService({ VAULT_MASTER_KEY: TEST_VAULT_KEY }), new SystemIdGenerator());
    await prisma.user.update({ where: { id: row.id }, data: { totpSecret: cipher.seal(E2E_ADMIN_TOTP_SECRET, row.id), totpEnabled: true } });
  }
  for (const code of user.permissions) {
    const permission = await prisma.permission.upsert({ where: { code }, update: {}, create: { code } });
    await prisma.userPermission.create({ data: { userId: row.id, permissionId: permission.id } });
  }
  for (const customerId of user.customerIds ?? []) {
    await prisma.userCustomerScope.create({ data: { userId: row.id, customerId } });
  }
  return row.id;
}

function cookieValue(res: request.Response, name: string): string {
  const prefix = `${name}=`;
  const line = headerLines(res.headers["set-cookie"]).find((item) => item.startsWith(prefix)) ?? "";
  const end = line.indexOf(";");
  return line.slice(prefix.length, end === -1 ? undefined : end);
}

/** Authenticated client: cookies + matching `x-csrf-token` on every request. */
export interface Session {
  get(path: string): Promise<ApiResponse>;
  post(path: string, body?: object): Promise<ApiResponse>;
  patch(path: string, body?: object): Promise<ApiResponse>;
  put(path: string, body?: object): Promise<ApiResponse>;
  delete(path: string): Promise<ApiResponse>;
}

/** Loose test-side view over every JSON response shape the API returns (pages, records, problems). */
export interface ApiBody {
  readonly id: string;
  readonly items: readonly ApiBody[];
  readonly total: number;
  readonly errors: readonly ApiBody[];
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly deletedAt: string | null;
  readonly eventKey: string;
  readonly slug: string;
  readonly path: string;
  readonly createdAt: string;
  readonly correlationId: string | null;
  readonly customerId: string;
  readonly discoveredEndpoints: readonly ApiBody[];
  readonly [key: string]: unknown;
}

export interface ApiResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly text: string;
  readonly body: ApiBody;
}

async function settle(test: request.Test): Promise<ApiResponse> {
  const res = await test;
  const headers = res.headers as Record<string, string | string[] | undefined>;
  return { status: res.status, headers, text: res.text, body: res.body as ApiBody };
}

/** Raw session cookies, for tests that need to omit the CSRF header on purpose. */
export async function sessionCookies(app: INestApplication, email: string): Promise<{ access: string; csrf: string }> {
  const totpCode = generateTotpCode(E2E_ADMIN_TOTP_SECRET, Date.now()) ?? undefined;
  const res = await request(server(app)).post("/api/v1/auth/login").send({ email, password: PASSWORD, totpCode });
  if (res.status !== 201) throw new Error(`login failed for ${email}: ${String(res.status)}`);
  return { access: `access_token=${cookieValue(res, "access_token")}`, csrf: cookieValue(res, "csrf_token") };
}

export async function login(app: INestApplication, email: string): Promise<Session> {
  const { access, csrf } = await sessionCookies(app, email);
  const cookies = [access, `csrf_token=${csrf}`];
  const agent = request(server(app));
  const auth = (test: request.Test): request.Test => test.set("Cookie", cookies).set("x-csrf-token", csrf);
  return {
    get: (path) => settle(auth(agent.get(path))),
    post: (path, body) => settle(auth(agent.post(path)).send(body ?? {})),
    patch: (path, body) => settle(auth(agent.patch(path)).send(body ?? {})),
    put: (path, body) => settle(auth(agent.put(path)).send(body ?? {})),
    delete: (path) => settle(auth(agent.delete(path))),
  };
}

export const ALL_PERMISSIONS = [
  "clients:ver",
  "clients:crear",
  "clients:editar",
  "clients:eliminar",
  "clients:restaurar",
  "productos:ver",
  "productos:crear",
  "productos:editar",
  "productos:eliminar",
  "productos:restaurar",
  "repositorios:ver",
  "repositorios:crear",
  "repositorios:editar",
  "repositorios:eliminar",
  "repositorios:restaurar",
  "repositorios:escanear",
  "repositorios:provisionar",
  "secretos:ver",
  "secretos:crear",
  "secretos:rotar",
  "secretos:probar",
  "secretos:revocar",
  "herramientas_mcp:ver",
  "herramientas_mcp:crear",
  "herramientas_mcp:cambiar_estado",
  "auditoria:ver",
  "auditoria:exportar",
  "mcp_factory:ver",
  "mcp_factory:crear",
  "mcp_factory:aprobar",
  "mcp_factory:publicar",
  "integraciones:ver",
  "integraciones:configurar",
  "servidores_mcp:ver",
  "servidores_mcp:registrar",
  "servidores_mcp:sincronizar",
] as const;

export const ADMIN_PERMISSIONS = [...ALL_PERMISSIONS, "plataforma:global"] as const;

/** Customer + product + both repositories through the public API. */
export async function seedTenant(
  session: Session,
  slug: string,
): Promise<{ customerId: string; productId: string; mcpRepoId: string; appRepoId: string }> {
  const customer = await session.post("/api/v1/clients", { slug, displayName: `Cliente ${slug}` });
  const customerId = customer.body.id;
  const product = await session.post("/api/v1/products", {
    customerId,
    slug: `${slug}-lms`,
    displayName: "LMS",
    stackType: "moodle5-portal",
  });
  const productId = product.body.id;
  const repo = (role: string, name: string) =>
    session.post("/api/v1/repositories", {
      customerId,
      productId,
      repoRole: role,
      gitUrl: `https://git.fixture.test/${slug}/${name}.git`,
      forbiddenPaths: ["secrets"],
    });
  const mcp = await repo("mcp_server", "mcp");
  const appRepo = await repo("product_app", "app");
  return { customerId, productId, mcpRepoId: mcp.body.id, appRepoId: appRepo.body.id };
}
