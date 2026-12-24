import type { McpProvisionRequest } from "@agentlab/contracts/mcp-provisioning";
import { describe, expect, it, vi, type Mock } from "vitest";
import { TenantAccessService, type TenantContext } from "../authz/index.js";
import { McpProvisioningAuditService } from "./mcp-provisioning-audit.service.js";
import type { ProvisioningJobRow } from "./mcp-provisioning.repository.js";
import { McpProvisioningService } from "./mcp-provisioning.service.js";
import { type GitHubProvisioningPort } from "./mcp-provisioning.token.js";


export const CUSTOMER_ID = "11111111-1111-4111-8111-111111111111";
export const PRODUCT_ID = "22222222-2222-4222-8222-222222222222";
export const OWNER = "MAS-Consultores";
export const REPO_URL = "https://github.com/MAS-Consultores/mcp-enaex-sgdhabitat.git";
export const PERM_PROVISION = "repositorios:provisionar";
export const PERM_SECRETS = "secretos:ver";
export const SECRET_ID = "44444444-4444-4444-8444-444444444444";
export const REPO_ID = "55555555-5555-4555-8555-555555555555";
export const JOB_ID = "66666666-6666-4666-8666-666666666666";
export const AUDIT_DOWN = "audit down";
export const FINISH_DOWN = "finish down";
export const NOW = new Date("2026-12-23T12:00:00Z");
export const FORBIDDEN_KEY_RE = /password|passwd|secret|token|hash|authorization|cookie|ciphertext|plaintext|^value$/i;

export function makeTenant(permissions: readonly string[]): Promise<TenantContext> {
  const access = new TenantAccessService({ customerIdsFor: () => Promise.resolve([CUSTOMER_ID]) } as never);
  return access.contextFor({ sub: "actor-1", scopes: permissions }, "req-1");
}

export function makeJobRow(overrides: Partial<ProvisioningJobRow> = {}): ProvisioningJobRow {
  return {
    id: JOB_ID,
    customerId: CUSTOMER_ID,
    productId: PRODUCT_ID,
    requestedBy: "actor-1",
    githubOwner: OWNER,
    repoName: "mcp-enaex-sgdhabitat",
    templateMode: "builtin",
    templateRepo: null,
    productionBranch: "master",
    integrationBranch: "testing",
    secretRefId: SECRET_ID,
    status: "provisioning",
    repositoryId: null,
    remoteRepoUrl: null,
    errorCode: null,
    correlationId: "req-1",
    createdAt: NOW,
    completedAt: null,
    ...overrides,
  };
}

export const VALID_INPUT: McpProvisionRequest = {
  githubOwner: OWNER,
  repoName: "mcp-enaex-sgdhabitat",
  templateMode: "builtin",
  templateRepo: null,
  productionBranch: "master",
  integrationBranch: "testing",
  secretRefId: SECRET_ID,
  visibility: "private",
};

export function makeHarness(overrides: {
  isMcpConnected?: boolean;
  orgSecretId?: string | null;
  mcpGithubOwner?: string | null;
  shouldFailAudit?: boolean;
  shouldFailFinish?: boolean;
  isSweptBeforeSuccess?: boolean;
  github?: GitHubProvisioningPort;
  createActive?: () => Promise<ProvisioningJobRow | null>;
  staleRows?: ProvisioningJobRow[];
} = {}): {
  service: McpProvisioningService;
  jobs: {
    createActive: Mock | (() => Promise<ProvisioningJobRow | null>);
    setRemoteRepoUrl: Mock;
    finish: Mock;
    completeIfActive: Mock;
    listByProduct: Mock;
    hasActiveJobForSecret: Mock;
    sweepStale: Mock;
  };
  repositories: { registerProvisionedIn: Mock };
  auditEvents: { eventKey: string; metadata?: Record<string, unknown> }[];
  github: GitHubProvisioningPort;
  provisionSpy: Mock;
  vault: { assertCustomerMcpSecret: Mock; revealBound: Mock };
  customers: { requireActive: Mock };
} {
  const auditEvents: { eventKey: string; metadata?: Record<string, unknown> }[] = [];
  const jobRow = makeJobRow();
  const jobs = {
    createActive: overrides.createActive ?? vi.fn().mockResolvedValue(jobRow),
    setRemoteRepoUrl: vi.fn().mockResolvedValue(jobRow),
    finish: vi.fn().mockImplementation((_id: string, input: Partial<ProvisioningJobRow>) =>
      overrides.shouldFailFinish === true ? Promise.reject(new Error(FINISH_DOWN)) : Promise.resolve({ ...jobRow, ...input }),
    ),
    completeIfActive: vi.fn().mockImplementation(async (_id: string, register: () => Promise<{ id: string }>, completion: { remoteRepoUrl: string }) => {
      if (overrides.isSweptBeforeSuccess === true) {
        return { isCompleted: false, row: { ...jobRow, status: 'failed', errorCode: 'provisioning_timeout' }, repository: null };
      }
      const repository = await register();
      return { isCompleted: true, row: { ...jobRow, status: 'succeeded', repositoryId: repository.id, remoteRepoUrl: completion.remoteRepoUrl }, repository };
    }),
    listByProduct: vi.fn().mockResolvedValue([makeJobRow({ status: "succeeded", repositoryId: REPO_ID, completedAt: NOW })]),
    hasActiveJobForSecret: vi.fn().mockResolvedValue(true),
    sweepStale: vi.fn().mockResolvedValue(overrides.staleRows ?? []),
  };
  const products = {
    requireLive: vi.fn().mockResolvedValue({
      id: PRODUCT_ID,
      customerId: CUSTOMER_ID,
      mcpRepo: { isConnected: overrides.isMcpConnected ?? false },
    }),
  };
  const customers = {
    requireActive: vi.fn().mockResolvedValue({ id: CUSTOMER_ID, mcpSecretRefId: overrides.orgSecretId === undefined ? SECRET_ID : overrides.orgSecretId, mcpGithubOwner: overrides.mcpGithubOwner ?? null }),
  };
  const repositories = {
    registerProvisionedIn: vi.fn().mockResolvedValue({
      id: REPO_ID,
      customerId: CUSTOMER_ID,
      productId: PRODUCT_ID,
      repoRole: "mcp_server",
      gitUrl: REPO_URL,
      productionBranch: "master",
      integrationBranch: "testing",
      allowedPaths: [],
      forbiddenPaths: [".env"],
      secretRefId: SECRET_ID,
      hasGitCredential: true,
      lastScannedAt: null,
      createdAt: NOW.toISOString(),
    }),
  };
  const vault = {
    assertCustomerMcpSecret: vi.fn().mockResolvedValue(undefined),
    revealBound: vi.fn().mockResolvedValue("ghp_runtime_only"),
  };
  const audit = { record: vi.fn().mockImplementation((entry: { eventKey: string; metadata?: Record<string, unknown> }) => { if (overrides.shouldFailAudit === true && entry.eventKey === "mcp_provisioning.started") return Promise.reject(new Error(AUDIT_DOWN)); auditEvents.push(entry); return Promise.resolve(); }) };
  const blueprint = { loadStarterFiles: vi.fn().mockReturnValue([{ path: "README.md", content: "# ok" }]) };
  const provisionSpy = vi.fn().mockImplementation(async (req: { onRepositoryCreated: (url: string) => Promise<void> }) => {
    await req.onRepositoryCreated(REPO_URL);
    return { gitUrl: REPO_URL, initialCommitSha: "abc" };
  });
  const github: GitHubProvisioningPort = overrides.github ?? { provisionRepository: provisionSpy };
  const service = new McpProvisioningService(
    jobs as never,
    products as never,
    customers as never,
    repositories as never,
    vault as never,
    new McpProvisioningAuditService(audit as never),
    blueprint as never,
    github,
    { uuid: () => JOB_ID } as never,
    { now: () => NOW.getTime() },
  );
  return { service, jobs, repositories, auditEvents, github, provisionSpy, vault, customers };
}

describe("025 McpProvisioningService test fixtures", () => {
  it("builds a tenant, a provisioning job row and a service harness", async () => {
    const tenant = await makeTenant([PERM_PROVISION]);
    expect(tenant.actorId).toBe("actor-1");
    expect(makeJobRow({ status: "failed" })).toMatchObject({ id: JOB_ID, status: "failed" });
    expect(makeHarness().service).toBeInstanceOf(McpProvisioningService);
  });
});
