import type { INestApplication } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GITHUB_PROVISIONING_PORT } from "../src/modules/mcp-provisioning/index.js";
import { ADMIN_PERMISSIONS, bootApp, createUser, login, resetDatabase, testPrisma, type Session } from "./support/harness.e2e.js";
import { startGitHubMock, stopGitHubMock, type GitHubMock } from "./support/mcp-provisioning-github.e2e.js";

const OWNER = "MAS-Consultores";
const PRODUCT_PATH = "/api/v1/products";
const SECRETS_PATH = "/api/v1/secrets";
const RAW_PAT = "ghp_" + "9".repeat(36);
const GITHUB_PAT = "github_pat";
const GITHUB_HOST = "github.com";
const MOODLE_STACK = "moodle5-portal";

async function testPrismaSecretVersion(id: string): Promise<number> {
  const prisma = testPrisma();
  try {
    const row = await prisma.secretReference.findUniqueOrThrow({ where: { id }, select: { version: true } });
    return row.version;
  } finally {
    await prisma.$disconnect();
  }
}

describe("025 Vault revocation and rotation versus in-flight provisioning (e2e)", () => {
  let app: INestApplication;
  let admin: Session;
  let mock: GitHubMock;
  let customerId = "";
  let orgSecretId = "";

  beforeAll(async () => {
    mock = await startGitHubMock();
    resetDatabase();
    const prisma = testPrisma();
    app = await bootApp(undefined, [[GITHUB_PROVISIONING_PORT, mock.adapter]]);
    await createUser(prisma, { email: "admin@mcp025-race.test", permissions: ADMIN_PERMISSIONS });
    await prisma.$disconnect();
    admin = await login(app, "admin@mcp025-race.test");
    customerId = (await admin.post("/api/v1/clients", { slug: "enaex", displayName: "Enaex", mcpGithubOwner: OWNER })).body.id;
    orgSecretId = (await admin.post(SECRETS_PATH, { customerId, name: "gh-pat-org-025", providerType: GITHUB_PAT, allowedHost: GITHUB_HOST, value: RAW_PAT })).body.id;
    await admin.patch("/api/v1/clients/" + customerId + "/mcp-config", { mcpGithubOwner: OWNER, mcpSecretRefId: orgSecretId });
  });

  afterAll(async () => {
    await app.close();
    await stopGitHubMock(mock);
  });

  it("025 AC-06 serializes concurrent Vault revocation and provisioning so a revoked secret never backs an active job", async () => {
    const dedicatedSecret = await admin.post(SECRETS_PATH, {
      customerId,
      name: "gh-pat-race-025",
      providerType: GITHUB_PAT,
      allowedHost: GITHUB_HOST,
      value: RAW_PAT,
    });
    expect(dedicatedSecret.status).toBe(201);
    const raceSecretId = dedicatedSecret.body.id;
    const inflightProd = (await admin.post(PRODUCT_PATH, { customerId, slug: "inflight-race", displayName: "Inflight Race", stackType: MOODLE_STACK })).body.id;

    let enteredCreate!: () => void;
    const createEntered = new Promise<void>((resolve) => { enteredCreate = resolve; });
    let releaseCreate!: () => void;
    const createReleased = new Promise<void>((resolve) => { releaseCreate = resolve; });

    mock.state.mode = "ok";
    mock.state.onCreateRepo = async () => {
      enteredCreate();
      await createReleased;
    };
    const provisionPromise = admin.post(`/api/v1/products/${inflightProd}/mcp-repository/provision`, {
      githubOwner: OWNER,
      repoName: "mcp-enaex-inflight-race",
      templateMode: "builtin",
      secretRefId: raceSecretId,
    });
    await createEntered;
    const revokeInflight = await admin.delete(`/api/v1/secrets/${raceSecretId}`);
    expect(revokeInflight.status).toBe(409);
    expect(revokeInflight.body).toMatchObject({
      errors: [expect.objectContaining({ code: "bound_to_provisioning_job" })],
    });
    releaseCreate();
    const provisionDone = await provisionPromise;
    mock.state.onCreateRepo = undefined;
    expect(provisionDone.status).toBe(201);

    const raceSecret2 = (await admin.post(SECRETS_PATH, {
      customerId,
      name: "gh-pat-race-025-b",
      providerType: GITHUB_PAT,
      allowedHost: GITHUB_HOST,
      value: RAW_PAT,
    })).body.id;
    const raceProd2 = (await admin.post(PRODUCT_PATH, { customerId, slug: "parallel-race", displayName: "Parallel Race", stackType: MOODLE_STACK })).body.id;

    const [provRes, revRes] = await Promise.all([
      admin.post(`/api/v1/products/${raceProd2}/mcp-repository/provision`, {
        githubOwner: OWNER,
        repoName: "mcp-enaex-parallel-race",
        templateMode: "builtin",
        secretRefId: raceSecret2,
      }),
      admin.delete(`/api/v1/secrets/${raceSecret2}`),
    ]);
    // Serialized via FOR SHARE vs FOR UPDATE: never both succeed concurrently.
    expect(provRes.status === 201 && revRes.status === 200).toBe(false);
    if (revRes.status === 200) {
      expect(provRes.status).toBe(422);
    } else {
      expect(revRes.status).toBe(409);
      expect(provRes.status).toBe(201);
    }
  });

  it("025 O-2 blocks rotating a secret used by an in-flight provisioning job but allows rotating the org MCP credential", async () => {
    const rotateSecret = (await admin.post(SECRETS_PATH, {
      customerId,
      name: "gh-pat-rotate-025",
      providerType: GITHUB_PAT,
      allowedHost: GITHUB_HOST,
      value: RAW_PAT,
    })).body.id;
    const rotateProd = (await admin.post(PRODUCT_PATH, { customerId, slug: "rotate-race", displayName: "Rotate Race", stackType: MOODLE_STACK })).body.id;

    let enteredCreate!: () => void;
    const createEntered = new Promise<void>((resolve) => { enteredCreate = resolve; });
    let releaseCreate!: () => void;
    const createReleased = new Promise<void>((resolve) => { releaseCreate = resolve; });
    mock.state.mode = "ok";
    mock.state.onCreateRepo = async () => {
      enteredCreate();
      await createReleased;
    };
    const provisionPromise = admin.post(`/api/v1/products/${rotateProd}/mcp-repository/provision`, {
      githubOwner: OWNER,
      repoName: "mcp-enaex-rotate-race",
      templateMode: "builtin",
      secretRefId: rotateSecret,
    });
    await createEntered;
    const blocked = await admin.post(`/api/v1/secrets/${rotateSecret}/rotate`, { value: RAW_PAT + "x" });
    expect(blocked.status).toBe(409);
    expect(blocked.body).toMatchObject({ errors: [expect.objectContaining({ code: "bound_to_provisioning_job" })] });
    releaseCreate();
    expect((await provisionPromise).status).toBe(201);
    mock.state.onCreateRepo = undefined;

    const rotatedAfter = await admin.post(`/api/v1/secrets/${rotateSecret}/rotate`, { value: RAW_PAT + "y" });
    expect(rotatedAfter.status).toBe(200);

    // N-2 / R3-1: rotation racing provisioning in parallel is serialized by FOR UPDATE vs FOR SHARE.
    const parSecret = (await admin.post(SECRETS_PATH, {
      customerId,
      name: "gh-pat-rotate-parallel-025",
      providerType: GITHUB_PAT,
      allowedHost: GITHUB_HOST,
      value: RAW_PAT,
    })).body.id;
    const parProd = (await admin.post(PRODUCT_PATH, { customerId, slug: "rotate-parallel", displayName: "Rotate Parallel", stackType: MOODLE_STACK })).body.id;
    const [parProv, parRot] = await Promise.all([
      admin.post(`/api/v1/products/${parProd}/mcp-repository/provision`, {
        githubOwner: OWNER,
        repoName: "mcp-enaex-rotate-parallel",
        templateMode: "builtin",
        secretRefId: parSecret,
      }),
      admin.post(`/api/v1/secrets/${parSecret}/rotate`, { value: RAW_PAT + "p" }),
    ]);
    expect([200, 409]).toContain(parRot.status);
    // R4-1: whichever side wins the race, provisioning itself must succeed; a 422 is never a valid outcome.
    expect(parProv.status).toBe(201);
    if (parRot.status === 409) {
      expect(parRot.body).toMatchObject({ errors: [expect.objectContaining({ code: "bound_to_provisioning_job" })] });
      expect(parProv.status).toBe(201);
    }
    // Serialized outcome: the secret ends rotated only when rotation was not refused.
    const parRow = await testPrismaSecretVersion(parSecret);
    expect(parRow).toBe(parRot.status === 200 ? 2 : 1);

    // orgSecretId is bound only to the customer's MCP configuration: normal rotation stays allowed.
    const orgRotate = await admin.post(`/api/v1/secrets/${orgSecretId}/rotate`, { value: RAW_PAT + "z" });
    expect(orgRotate.status).toBe(200);
  });
});
