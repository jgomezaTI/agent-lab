import { randomBytes } from "node:crypto";
import { VAULT_MESSAGES } from "@agentlab/contracts/vault";
import { describe, expect, it } from "vitest";
import { ConflictProblem } from "../../http/problem.js";
import { TenantAccessService } from "../authz/index.js";
import { LocalSecretStore } from "./local-secret-store.service.js";
import { SecretBindingRegistry } from "./secret-bindings.service.js";
import { LocalEncryptedVault } from "./vault-cipher.service.js";
import type { SecretRow, VaultRepository } from "./vault.repository.js";
import { VaultService } from "./vault.service.js";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const NOW = new Date("2026-12-23T00:00:00Z");
const GITHUB = "github.com";
const KEY = "0f".repeat(32);

function makeRow(overrides: Partial<SecretRow> = {}): SecretRow {
  return {
    id: "sec-1",
    customerId: A,
    name: "gh-ok",
    providerType: "github_pat",
    secretKeyPath: "/agentlab/dev/enaex/gh-ok/sec-1",
    allowedHost: GITHUB,
    version: 1,
    status: "active",
    lastRotatedAt: null,
    createdAt: NOW,
    deletedAt: null,
    customer: { slug: "enaex", deletedAt: null },
    ...overrides,
  };
}

describe("024 AC-02 AC-04 VaultService customer MCP secret validation", () => {
  it("024 AC-02 validates assertCustomerMcpSecret and isSecretActiveForBinding across active, revoked, and mismatched rows", async () => {
    const rows = new Map<string, SecretRow>([
      ["ok", makeRow({ id: "ok" })],
      ["bad-host", makeRow({ id: "bad-host", allowedHost: "gitlab.mas.cl" })],
      ["revoked", makeRow({ id: "revoked", status: "revoked", deletedAt: NOW })],
    ]);
    const repo = { findForBinding: (id: string) => Promise.resolve(rows.get(id) ?? null) } as unknown as VaultRepository;
    const ids = { uuid: () => "id", bytes: (size: number) => randomBytes(size) };
    const config = { get: (name: string) => (name === "VAULT_MASTER_KEY" ? KEY : undefined) };
    const cipher = new LocalEncryptedVault(config as never, ids);
    const store = new LocalSecretStore(cipher);
    const service = new VaultService(repo, store, ids, { now: () => NOW.getTime() });

    await expect(service.assertCustomerMcpSecret("ok", A)).resolves.toBeUndefined();
    await expect(service.assertCustomerMcpSecret("bad-host", A)).rejects.toThrow();
    await expect(service.assertCustomerMcpSecret("ok", B)).rejects.toThrow();
    await expect(service.assertCustomerMcpSecret("missing", A)).rejects.toThrow();

    expect(await service.isSecretActiveForBinding("ok", A)).toBe(true);
    expect(await service.isSecretActiveForBinding("ok", B)).toBe(false);
    expect(await service.isSecretActiveForBinding("missing", A)).toBe(false);
    expect(await service.isSecretActiveForBinding("revoked", A)).toBe(false);
  });

  it("025 AC-06 blocks Vault revocation while an active provisioning job binds the secret", async () => {
    const row = makeRow({ id: "sec-busy" });
    const bindings = new SecretBindingRegistry();
    bindings.register({
      isSecretBound: () => Promise.resolve(true),
      bindingReason: () => Promise.resolve("bound_to_provisioning_job"),
    });
    const repo = {
      findById: () => Promise.resolve(row),
      revokeUnbound: async (secretId: string, _audit: unknown, findReason: (id: string) => Promise<string | null>) => {
        const reason = await findReason(secretId);
        return reason === null ? { kind: "revoked" as const, row } : { kind: "bound" as const, reason };
      },
    } as unknown as VaultRepository;
    const ids = { uuid: () => "id", bytes: (size: number) => randomBytes(size) };
    const config = { get: (name: string) => (name === "VAULT_MASTER_KEY" ? KEY : undefined) };
    const store = new LocalSecretStore(new LocalEncryptedVault(config as never, ids));
    const service = new VaultService(repo, store, ids, { now: () => NOW.getTime() }, bindings);
    const access = new TenantAccessService({ customerIdsFor: () => Promise.resolve([A]) } as never);
    const tenant = await access.contextFor({ sub: "u1", scopes: ["secretos:revocar"] }, "req-1");

    await expect(service.revoke(tenant, "sec-busy")).rejects.toMatchObject({
      reason: "bound_to_provisioning_job",
      fieldErrors: [{ path: "secretRefId", code: "bound_to_provisioning_job", message: VAULT_MESSAGES.revokeBlockedByProvisioning.i18nKey }],
    });
    await expect(service.revoke(tenant, "sec-busy")).rejects.toBeInstanceOf(ConflictProblem);
  });

  const ROTATE_ID = "sec-rotate";

  it("025 O-2 blocks rotation only for bindings that opt into blocksRotation", async () => {
    const row = makeRow({ id: ROTATE_ID });
    const rotated: string[] = [];
    const repo = {
      findById: () => Promise.resolve(row),
      rotate: async (
        input: { id: string },
        persist: () => Promise<unknown>,
        findRotationBlockReason: (id: string) => Promise<string | null>,
      ) => {
        const reason = await findRotationBlockReason(input.id);
        if (reason !== null) return { kind: 'blocked' as const, reason };
        await persist();
        rotated.push(input.id);
        return { kind: 'rotated' as const, row: { ...row, version: 2 } };
      },
    } as unknown as VaultRepository;
    const ids = { uuid: () => "id", bytes: (size: number) => randomBytes(size) };
    const config = { get: (name: string) => (name === "VAULT_MASTER_KEY" ? KEY : undefined) };
    const store = new LocalSecretStore(new LocalEncryptedVault(config as never, ids));
    const access = new TenantAccessService({ customerIdsFor: () => Promise.resolve([A]) } as never);
    const tenant = await access.contextFor({ sub: "u1", scopes: ["secretos:rotar"] }, "req-2");

    const customerOnly = new SecretBindingRegistry();
    customerOnly.register({
      isSecretBound: () => Promise.resolve(true),
      bindingReason: () => Promise.resolve("bound_to_customer_mcp_config"),
    });
    customerOnly.register({ isSecretBound: () => Promise.resolve(false) });
    expect(await customerOnly.findRotationBlockReason(ROTATE_ID)).toBeNull();
    const allowed = new VaultService(repo, store, ids, { now: () => NOW.getTime() }, customerOnly);
    expect((await allowed.rotate(tenant, ROTATE_ID, "new-value")).previousVersion).toBe(1);

    const idle = new SecretBindingRegistry();
    idle.register({ isSecretBound: () => Promise.resolve(false), blocksRotation: () => Promise.resolve(false) });
    expect(await idle.findRotationBlockReason(ROTATE_ID)).toBeNull();

    const busy = new SecretBindingRegistry();
    busy.register({
      isSecretBound: () => Promise.resolve(true),
      blocksRotation: () => Promise.resolve(true),
      bindingReason: () => Promise.resolve("bound_to_provisioning_job"),
    });
    expect(await busy.findRotationBlockReason(ROTATE_ID)).toBe("bound_to_provisioning_job");
    const blocked = new VaultService(repo, store, ids, { now: () => NOW.getTime() }, busy);
    await expect(blocked.rotate(tenant, ROTATE_ID, "new-value")).rejects.toMatchObject({
      reason: "bound_to_provisioning_job",
      fieldErrors: [{ path: "secretRefId", code: "bound_to_provisioning_job", message: VAULT_MESSAGES.revokeBlockedByProvisioning.i18nKey }],
    });

    const generic = new SecretBindingRegistry();
    generic.register({ isSecretBound: () => Promise.resolve(true), blocksRotation: () => Promise.resolve(true) });
    expect(await generic.findRotationBlockReason(ROTATE_ID)).toBe("secret_bound");
    const nullReason = new SecretBindingRegistry();
    nullReason.register({
      isSecretBound: () => Promise.resolve(true),
      blocksRotation: () => Promise.resolve(true),
      bindingReason: () => Promise.resolve(null),
    });
    const genericBlocked = new VaultService(repo, store, ids, { now: () => NOW.getTime() }, nullReason);
    await expect(genericBlocked.rotate(tenant, ROTATE_ID, "new-value")).rejects.toMatchObject({
      reason: "secret_bound",
      fieldErrors: [{ path: "secretRefId", code: "secret_bound", message: VAULT_MESSAGES.revokeBlocked.i18nKey }],
    });
    expect(rotated).toEqual([ROTATE_ID]);
  });
});
