import { HttpStatus } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { ConflictProblem, RemoteProblem, ValidationProblem } from "../../http/problem.js";
import { TenantDeniedException } from "../authz/index.js";
import { McpProvisioningSecretBindings } from "./mcp-provisioning-bindings.service.js";
import { ProvisioningRemoteError } from "./mcp-provisioning.token.js";

import { PRODUCT_ID, REPO_URL, PERM_PROVISION, PERM_SECRETS, SECRET_ID, REPO_ID, JOB_ID, FINISH_DOWN, AUDIT_DOWN, FORBIDDEN_KEY_RE, makeTenant, makeJobRow, VALID_INPUT, makeHarness } from "./mcp-provisioning-fixtures.spec.js";

describe("025 AC-01..AC-09 McpProvisioningService", () => {
  it("025 AC-01 AC-02 AC-08 provisions, registers mcp_server repo, and emits audit events with safe metadata keys", async () => {
    const { service, repositories, auditEvents } = makeHarness();
    const tenant = await makeTenant([PERM_PROVISION, PERM_SECRETS]);
    const result = await service.provision(tenant, { productId: PRODUCT_ID, correlationId: "req-1" }, VALID_INPUT);

    expect(result.job.status).toBe("succeeded");
    expect(result.repository.id).toBe(REPO_ID);
    expect(repositories.registerProvisionedIn).toHaveBeenCalledTimes(1);
    expect(auditEvents.map((e) => e.eventKey)).toEqual([
      "mcp_provisioning.started",
      "clients.repository_registered",
      "mcp_provisioning.succeeded",
    ]);
    for (const event of auditEvents) {
      for (const key of Object.keys(event.metadata ?? {})) {
        expect(FORBIDDEN_KEY_RE.test(key)).toBe(false);
      }
    }
  });

  it("025 AC-05 rejects already-assigned MCP repo and concurrent active lock with 409 before remote calls", async () => {
    const tenant = await makeTenant([PERM_PROVISION, PERM_SECRETS]);
    const assigned = makeHarness({ isMcpConnected: true });
    await expect(
      assigned.service.provision(tenant, { productId: PRODUCT_ID, correlationId: "req-2" }, VALID_INPUT),
    ).rejects.toMatchObject({ reason: "mcp_repo_already_assigned" });
    expect(assigned.provisionSpy).not.toHaveBeenCalled();

    const lockError = Object.assign(new Error("unique"), {
      code: "P2002",
      meta: { target: ["mcp_repo_provisioning_jobs_active_product_key"] },
    });
    const locked = makeHarness({ createActive: () => Promise.reject(lockError) });
    await expect(
      locked.service.provision(tenant, { productId: PRODUCT_ID, correlationId: "req-3" }, VALID_INPUT),
    ).rejects.toMatchObject({ reason: "provisioning_in_progress" });
  });

  it("025 AC-06 AC-09 enforces secretos:ver for explicit secretRefId, inherits org default without it, and masks listJobs", async () => {
    const tenantNoSecrets = await makeTenant([PERM_PROVISION, "repositorios:ver"]);
    const h1 = makeHarness();
    await expect(h1.service.provision(tenantNoSecrets, { productId: PRODUCT_ID, correlationId: "req-4" }, VALID_INPUT)).rejects.toBeInstanceOf(
      TenantDeniedException,
    );

    const inherited = await h1.service.provision(
      tenantNoSecrets,
      { productId: PRODUCT_ID, correlationId: "req-5" },
      { ...VALID_INPUT, secretRefId: null },
    );
    expect(inherited.job.secretRefId).toBeNull();
    expect(inherited.job.hasGitCredential).toBe(true);

    const noOrgDefault = makeHarness({ orgSecretId: null });
    await expect(
      noOrgDefault.service.provision(tenantNoSecrets, { productId: PRODUCT_ID, correlationId: "req-6" }, { ...VALID_INPUT, secretRefId: null }),
    ).rejects.toBeInstanceOf(ValidationProblem);

    const listed = await h1.service.listJobs(tenantNoSecrets, PRODUCT_ID);
    expect(listed.items[0]?.secretRefId).toBeNull();
    expect(listed.items[0]?.hasGitCredential).toBe(true);
  });

  it("025 AC-04 025 AC-07 maps remote conflict and partial failure preserving remoteRepoUrl and records stale sweep + active Vault binding", async () => {
    const tenant = await makeTenant([PERM_PROVISION, PERM_SECRETS]);
    const conflictUrl = REPO_URL;
    const hConflict = makeHarness({
      github: {
        provisionRepository: vi.fn().mockRejectedValue(new ProvisioningRemoteError("github_repo_already_exists", HttpStatus.CONFLICT, conflictUrl)),
      },
    });
    await expect(
      hConflict.service.provision(tenant, { productId: PRODUCT_ID, correlationId: "req-7" }, VALID_INPUT),
    ).rejects.toMatchObject({ reason: "github_repo_already_exists", meta: { jobId: JOB_ID, existingGitUrl: conflictUrl } });
    expect(hConflict.auditEvents.at(-1)?.eventKey).toBe("mcp_provisioning.conflict_blocked");

    const hPartial = makeHarness({
      github: {
        provisionRepository: vi.fn().mockImplementation(async (req: { onRepositoryCreated: (url: string) => Promise<void> }) => {
          await req.onRepositoryCreated(conflictUrl);
          throw new Error("network reset");
        }),
      },
    });
    await expect(
      hPartial.service.provision(tenant, { productId: PRODUCT_ID, correlationId: "req-8" }, VALID_INPUT),
    ).rejects.toMatchObject({ fieldErrors: [expect.objectContaining({ code: "remote_init_failed" })], meta: { jobId: JOB_ID, remoteRepoUrl: conflictUrl } });
    await expect(
      hPartial.service.provision(tenant, { productId: PRODUCT_ID, correlationId: "req-9" }, VALID_INPUT),
    ).rejects.toBeInstanceOf(RemoteProblem);

    const hStale = makeHarness({ staleRows: [makeJobRow({ id: "stale-1" })] });
    await hStale.service.onModuleInit();
    expect(hStale.auditEvents.map((e) => e.eventKey)).toContain("mcp_provisioning.failed");

    const registry = { register: vi.fn() };
    const bindings = new McpProvisioningSecretBindings(
      { hasActiveJobForSecret: vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false) } as never,
      registry as never,
    );
    bindings.onModuleInit();
    expect(registry.register).toHaveBeenCalledWith(bindings);
    expect(await bindings.bindingReason(SECRET_ID)).toBe("bound_to_provisioning_job");
    expect(await bindings.bindingReason(SECRET_ID)).toBeNull();
    expect(ConflictProblem).toBeDefined();
  });

  it("025 AC-06 acquires the provisioning lock before revealing the PAT and fails closed if secret was revoked under lock", async () => {
    const tenant = await makeTenant([PERM_PROVISION, PERM_SECRETS]);
    const callOrder: string[] = [];
    const hOrder = makeHarness({
      createActive: vi.fn().mockImplementation(() => {
        callOrder.push("createActive");
        return Promise.resolve(makeJobRow());
      }),
    });
    hOrder.vault.revealBound.mockImplementation(() => {
      callOrder.push("revealBound");
      return Promise.resolve("ghp_secret");
    });
    await hOrder.service.provision(tenant, { productId: PRODUCT_ID, correlationId: "req-order" }, VALID_INPUT);
    expect(callOrder).toEqual(["createActive", "revealBound"]);

    const hRevoked = makeHarness({ createActive: vi.fn().mockResolvedValue(null) });
    await expect(
      hRevoked.service.provision(tenant, { productId: PRODUCT_ID, correlationId: "req-revoked" }, VALID_INPUT),
    ).rejects.toBeInstanceOf(ValidationProblem);
    expect(hRevoked.vault.revealBound).not.toHaveBeenCalled();
  });

  it("025 O-1 rejects a githubOwner different from the configured organization owner before locking", async () => {
    const tenant = await makeTenant([PERM_PROVISION, PERM_SECRETS]);
    const mismatch = makeHarness({ mcpGithubOwner: "mas-consultores" });
    await expect(
      mismatch.service.provision(tenant, { productId: PRODUCT_ID, correlationId: "req-owner" }, { ...VALID_INPUT, githubOwner: "other-org" }),
    ).rejects.toMatchObject({ fieldErrors: [expect.objectContaining({ path: "githubOwner", code: "github_owner_mismatch" })] });
    expect(mismatch.jobs.createActive).not.toHaveBeenCalled();

    const sameOwner = makeHarness({ mcpGithubOwner: "mas-consultores" });
    const ok = await sameOwner.service.provision(tenant, { productId: PRODUCT_ID, correlationId: "req-owner-2" }, VALID_INPUT);
    expect(ok.job.status).toBe("succeeded");

    const unconfigured = makeHarness({ mcpGithubOwner: null });
    const free = await unconfigured.service.provision(
      tenant,
      { productId: PRODUCT_ID, correlationId: "req-owner-3" },
      { ...VALID_INPUT, githubOwner: "chosen-owner" },
    );
    expect(free.job.status).toBe("succeeded");
  });

  it("025 N-3 B9 answers 500 audit_log_failed with the auditFailed key and marks the job failed when the started audit event fails", async () => {
    const tenant = await makeTenant([PERM_PROVISION, PERM_SECRETS]);
    const h = makeHarness({ shouldFailAudit: true });
    const auditCall = h.service.provision(tenant, { productId: PRODUCT_ID, correlationId: "req-audit" }, VALID_INPUT);
    await expect(auditCall).rejects.toMatchObject({
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      fieldErrors: [{ path: "", code: "audit_log_failed", message: "mcpProvisioning.errors.auditFailed" }],
      meta: { jobId: JOB_ID },
    });
    expect(h.jobs.finish).toHaveBeenCalledWith(JOB_ID, expect.objectContaining({ status: "failed", errorCode: "audit_log_failed" }));
    expect(h.provisionSpy).not.toHaveBeenCalled();
  });

  it("025 N-4 R3-3 does not register, audit succeeded or answer success when the sweep closed the job first", async () => {
    const tenant = await makeTenant([PERM_PROVISION, PERM_SECRETS]);
    const h = makeHarness({ isSweptBeforeSuccess: true });
    await expect(
      h.service.provision(tenant, { productId: PRODUCT_ID, correlationId: "req-late" }, VALID_INPUT),
    ).rejects.toMatchObject({
      fieldErrors: [expect.objectContaining({ code: "provisioning_timeout" })],
      meta: { jobId: JOB_ID, remoteRepoUrl: REPO_URL },
    });
    expect(h.repositories.registerProvisionedIn).not.toHaveBeenCalled();
    expect(h.auditEvents.map((e) => e.eventKey)).not.toContain("mcp_provisioning.succeeded");
    expect(h.auditEvents.map((e) => e.eventKey)).not.toContain("clients.repository_registered");
    expect(h.jobs.finish).not.toHaveBeenCalledWith(JOB_ID, expect.objectContaining({ status: "succeeded" }));
  });

  it("025 N-6 R6-1 still answers 500 audit_log_failed when closing the job also fails after the start audit fails", async () => {
    const tenant = await makeTenant([PERM_PROVISION, PERM_SECRETS]);
    const h = makeHarness({ shouldFailAudit: true, shouldFailFinish: true });
    const failure: unknown = await h.service
      .provision(tenant, { productId: PRODUCT_ID, correlationId: "req-audit-finish" }, VALID_INPUT)
      .then(() => null, (error: unknown) => error);
    expect(failure).toBeInstanceOf(RemoteProblem);
    expect(failure).toMatchObject({
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      fieldErrors: [{ path: "", code: "audit_log_failed", message: "mcpProvisioning.errors.auditFailed" }],
      meta: { jobId: JOB_ID },
    });
    const problem = failure as RemoteProblem;
    const exposed = JSON.stringify({
      message: problem.message,
      status: problem.getStatus(),
      fieldErrors: problem.fieldErrors,
      meta: problem.meta,
      response: problem.getResponse(),
    });
    expect(exposed).not.toContain(AUDIT_DOWN);
    expect(exposed).not.toContain(FINISH_DOWN);
    expect(h.jobs.finish).toHaveBeenCalledWith(JOB_ID, expect.objectContaining({ status: "failed", errorCode: "audit_log_failed" }));
    expect(h.provisionSpy).not.toHaveBeenCalled();
  });
});
