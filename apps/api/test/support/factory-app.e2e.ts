/** 015 e2e app: real Nest + Postgres; git remotes are local bare repos, LLM and GitHub are in-memory doubles. */
import type { INestApplication } from "@nestjs/common";
import type { PrismaClient } from "../../src/generated/prisma/client.js";
import { GIT_WORKSPACE_PORT, LLM_PORT } from "../../src/modules/mcp-factory/index.js";
import { GIT_HOSTING_PORT } from "../../src/modules/pr-governance/index.js";
import { FixtureWorkspaces, governedRemote, InMemoryGitHosting, ScriptedLlm, type GovernedRemote, type Scenario } from "./factory-fixtures.e2e.js";
import { ADMIN_PERMISSIONS, bootApp, createUser, login, resetDatabase, seedTenant, testPrisma, type ApiBody, type ProviderOverride, type Session } from "./harness.e2e.js";

export const LLM_HOST = "llm.agentlab.test";
const TERMINAL_WAIT_MS = 15_000;
const POLL_MS = 50;

export interface FactoryApp {
  readonly app: INestApplication;
  readonly prisma: PrismaClient;
  /** Requests every proposal (author). */
  readonly author: Session;
  /** A second admin: the only one who may approve the author's proposals (four eyes). */
  readonly approver: Session;
  readonly tenant: Awaited<ReturnType<typeof seedTenant>>;
  readonly llm: ScriptedLlm;
  readonly workspaces: FixtureWorkspaces;
  readonly hosting: InMemoryGitHosting;
  readonly mcpRemote: GovernedRemote;
  readonly appRemote: GovernedRemote;
}

export async function bootFactoryApp(
  slug: string,
  scenarios: Readonly<Record<string, Scenario>>,
  extra: readonly ProviderOverride[] = [],
): Promise<FactoryApp> {
  resetDatabase();
  process.env["AGENTLAB_LLM_BASE_URL"] = `https://${LLM_HOST}`;
  process.env["AGENTLAB_LLM_MODEL"] = "mas-default";
  const prisma = testPrisma();
  await createUser(prisma, { email: `author@${slug}.test`, permissions: ADMIN_PERMISSIONS });
  await createUser(prisma, { email: `approver@${slug}.test`, permissions: ADMIN_PERMISSIONS });
  const llm = new ScriptedLlm(scenarios);
  const workspaces = new FixtureWorkspaces();
  const hosting = new InMemoryGitHosting();
  const app = await bootApp(undefined, [
    [GIT_WORKSPACE_PORT, workspaces],
    [LLM_PORT, llm],
    [GIT_HOSTING_PORT, hosting],
    ...extra,
  ]);
  const author = await login(app, `author@${slug}.test`);
  const approver = await login(app, `approver@${slug}.test`);
  const tenant = await seedTenant(author, slug);
  // Product changes fail closed without an allow-list (SCOPE-007): scope them to `src/`.
  await author.patch(`/api/v1/repositories/${tenant.appRepoId}`, { allowedPaths: ["src"] });
  const mcpRemote = governedRemote({});
  const appRemote = governedRemote({ "src/app.php": "<?php\n", "secrets/keep.txt": "keep\n" }, { isMcp: false });
  workspaces.add(`https://git.fixture.test/${slug}/mcp.git`, mcpRemote);
  workspaces.add(`https://git.fixture.test/${slug}/app.git`, appRemote);
  const key = ["fixture", "llm", "key", "5c4d3e"].join("-");
  await author.post("/api/v1/secrets", { customerId: tenant.customerId, name: "litellm", providerType: "litellm_api_key", value: key, allowedHost: LLM_HOST });
  return { app, prisma, author, approver, tenant, llm, workspaces, hosting, mcpRemote, appRemote };
}

export async function closeFactoryApp(kit: FactoryApp): Promise<void> {
  await kit.app.close();
  await kit.prisma.$disconnect();
}

/** Polls the detail route until generation leaves `queued`/`generating`. */
export async function settled(session: Session, id: string): Promise<ApiBody> {
  const deadline = Date.now() + TERMINAL_WAIT_MS;
  for (;;) {
    const res = await session.get(`/api/v1/change-proposals/${id}`);
    const status = String(res.body["status"]);
    if (status !== "queued" && status !== "generating") return res.body;
    if (Date.now() > deadline) throw new Error(`proposal ${id} still ${status}`);
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

/** Creates an `mcp_custom_tool` proposal whose prompt selects the scripted LLM answer. */
export async function requestTool(kit: FactoryApp, options: { scenario: string; toolName: string; riskTier?: string }): Promise<{ status: number; id: string }> {
  const res = await kit.author.post("/api/v1/change-proposals", {
    customerId: kit.tenant.customerId,
    productId: kit.tenant.productId,
    repositoryId: kit.tenant.mcpRepoId,
    mode: "mcp_custom_tool",
    toolName: options.toolName,
    riskTier: options.riskTier ?? "read_only",
    prompt: `Listar usuarios del LMS paginados [[scenario:${options.scenario}]]`,
  });
  return { status: res.status, id: res.body.id };
}

/** Creates a `product_repo_change` proposal against the product_app repository. */
export async function requestChange(kit: FactoryApp, scenario: string): Promise<{ status: number; id: string }> {
  const res = await kit.author.post("/api/v1/change-proposals", {
    customerId: kit.tenant.customerId,
    productId: kit.tenant.productId,
    repositoryId: kit.tenant.appRepoId,
    mode: "product_repo_change",
    riskTier: "write_reversible",
    prompt: `Agregar un saludo al portal [[scenario:${scenario}]]`,
  });
  return { status: res.status, id: res.body.id };
}
