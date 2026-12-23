import { randomBytes } from "node:crypto";
import { ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { isSafeGitUrl, normalizedGitUrl } from "@agentlab/contracts/clients";
import { allowedHostSchema, hostAllowed } from "@agentlab/contracts/vault";
import { describe, expect, it } from "vitest";
import { ValidationProblem } from "../../http/problem.js";
import { TenantAccessService, type TenantContext } from "../authz/index.js";
import { LocalSecretStore } from "./local-secret-store.service.js";
import { SecretBindingRegistry } from "./secret-bindings.service.js";
import { LocalEncryptedVault } from "./vault-cipher.service.js";
import { VaultController } from "./vault.controller.js";
import { vaultPermissions } from "./vault.permissions.js";
import { VaultRepository, type SecretRow } from "./vault.repository.js";
import { VaultService } from "./vault.service.js";
import { secretAad, type SealedSecret } from "./vault.token.js";

const GITHUB = "github.com";
const REPO_URL = "https://github.com/mas/x.git";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const NOW = new Date("2026-12-10T12:00:00Z");
const KEY = "0f".repeat(32);
const PLAINTEXT = ["vault", "unit", "canary", "93a1"].join("-");
const ids = { uuid: () => "55555555-5555-4555-8555-555555555555", bytes: (size: number) => randomBytes(size) };
const clock = { now: () => NOW.getTime() };
const config = { get: (name: string) => (name === "VAULT_MASTER_KEY" ? KEY : undefined) };
const cipher = new LocalEncryptedVault(config as never, ids);
const localStore = new LocalSecretStore(cipher);

function tenant(customerIds: string[]): Promise<TenantContext> {
  const scopes = { customerIdsFor: () => Promise.resolve(customerIds), grant: () => Promise.resolve() };
  const codes = vaultPermissions.actions.map((action) => `secretos:${action.code}`);
  return new TenantAccessService(scopes as never).contextFor({ sub: "u1", scopes: codes });
}

function secret(overrides: Partial<SecretRow> = {}): SecretRow {
  return {
    id: "s1",
    customerId: A,
    name: "github",
    providerType: "github_pat",
    secretKeyPath: `local://${A}/github`,
    allowedHost: GITHUB,
    version: 1,
    status: "active",
    lastRotatedAt: null,
    createdAt: NOW,
    deletedAt: null,
    customer: { deletedAt: null, slug: "acme" },
    ...overrides,
  };
}

function fakeRepo(rows: Record<string, SecretRow>, bound = 0): { repo: VaultRepository; versions: Map<string, SealedSecret> } {
  const versions = new Map<string, SealedSecret>();
  const store = new Map(Object.entries(rows));
  const repo = {
    page: () => Promise.resolve({ rows: [...store.values()], total: store.size }),
    findById: (id: string) => Promise.resolve(store.get(id) ?? null),
    findForBinding: (id: string) => Promise.resolve(store.get(id) ?? null),
    findActiveByProvider: (customerId: string, providerType: string) =>
      Promise.resolve([...store.values()].find((row) => row.customerId === customerId && row.providerType === providerType && row.status === "active") ?? null),
    create: async (row: { id: string; allowedHost: string | null; providerType: string }, persist: (draft: SecretRow) => Promise<{ secretKeyPath: string; sealed: SealedSecret | null }>) => {
      const stored = await persist(secret({ id: row.id, allowedHost: row.allowedHost, providerType: row.providerType }));
      if (stored.sealed !== null) versions.set(`${row.id}:1`, stored.sealed);
      const created = secret({ id: row.id, allowedHost: row.allowedHost, providerType: row.providerType, secretKeyPath: stored.secretKeyPath });
      store.set(row.id, created);
      return created;
    },
    rotate: (args: { id: string; nextVersion: number; sealed: SealedSecret | null }) => {
      if (args.sealed !== null) versions.set(`${args.id}:${String(args.nextVersion)}`, args.sealed);
      const rotated = secret({ id: args.id, version: args.nextVersion, lastRotatedAt: NOW });
      store.set(args.id, rotated);
      return Promise.resolve(rotated);
    },
    latestVersion: (id: string, version: number) => Promise.resolve(versions.get(`${id}:${String(version)}`) ?? null),
    revokeUnbound: async (
      id: string,
      _mark: unknown,
      findExternalReason: (secretRefId: string) => Promise<string | null>,
    ) => {
      if (bound > 0) return { kind: "bound" as const, reason: "bound_to_repository" };
      const reason = await findExternalReason(id);
      if (reason !== null) return { kind: "bound" as const, reason };
      return { kind: "revoked" as const, row: secret({ id, status: "revoked", deletedAt: NOW }) };
    },
  } as unknown as VaultRepository;
  return { repo, versions };
}

describe("AC-04 AES-256-GCM local vault", () => {
  it("AC-04 seals with a fresh IV and opens only with the same AAD", () => {
    const aad = secretAad(A, "s1", 1);
    const sealed = cipher.seal(PLAINTEXT, aad);
    expect(Buffer.from(sealed.ciphertext).toString("utf8")).not.toContain("canary");
    expect(sealed.iv).toHaveLength(12);
    expect(cipher.open(sealed, aad)).toBe(PLAINTEXT);
    expect(sealed.authTag).toHaveLength(16);
    expect(() => cipher.open({ ...sealed, iv: Buffer.alloc(16) }, aad)).toThrow("vault_sealed_shape");
    expect(() => cipher.open({ ...sealed, authTag: Buffer.from(sealed.authTag).subarray(0, 4) }, aad)).toThrow("vault_sealed_shape");
    expect(() => cipher.open(sealed, secretAad(B, "s1", 1))).toThrow();
    expect(Buffer.from(cipher.seal(PLAINTEXT, aad).iv).equals(Buffer.from(sealed.iv))).toBe(false);
  });
});

describe("AC-04 vault service never returns plaintext", () => {
  it("AC-04 creates, rotates and tests a secret; responses hold metadata only", async () => {
    const { repo } = fakeRepo({});
    const service = new VaultService(repo, localStore, ids, clock);
    const scoped = await tenant([A]);
    const created = await service.create(scoped, { customerId: A, name: "github", providerType: "github_pat", value: PLAINTEXT });
    const rotated = await service.rotate(scoped, created.id, `${PLAINTEXT}-2`);
    expect(rotated).toMatchObject({ version: 2, previousVersion: 1 });
    const tested = await service.test(scoped, created.id);
    expect(tested).toMatchObject({ isOk: true, providerType: "github_pat", latencyMs: 0 });
    expect(JSON.stringify([created, rotated, tested])).not.toContain(PLAINTEXT);
    const github = REPO_URL;
    expect(created.allowedHost).toBe(GITHUB);
    expect(await service.revealForGit(created.id, A, github)).toEqual({ kind: "token", token: `${PLAINTEXT}-2` });
    expect(await service.revealForGit(created.id, A, "https://evil.test/mas/x.git")).toEqual({ kind: "host_mismatch" });
    expect(await service.revealForGit(created.id, A, "https://github.com.evil.test/x.git")).toEqual({ kind: "host_mismatch" });
    expect(await service.revealForGit(created.id, B, github)).toEqual({ kind: "unavailable" });
    expect(await service.revealForGit("missing", A, github)).toEqual({ kind: "unavailable" });
    const generic = await service.create(scoped, { customerId: A, name: "svc", providerType: "generic", value: "v" });
    expect(generic.allowedHost).toBeNull();
    const pinned = await service.create(scoped, { customerId: A, name: "gl", providerType: "generic", value: "v", allowedHost: "gitlab.mas.cl" });
    expect(pinned.allowedHost).toBe("gitlab.mas.cl");
  });

  it("AC-04 a concurrent rotation is a 409, not a 500", async () => {
    const { repo } = fakeRepo({ s1: secret() });
    Reflect.set(repo, "rotate", () => Promise.reject(Object.assign(new Error("unique"), { code: "P2002" })));
    const service = new VaultService(repo, localStore, ids, clock);
    await expect(service.rotate(await tenant([A]), "s1", "v2")).rejects.toThrow(ConflictException);
  });

  it("AC-04 reports isOk=false when the ciphertext cannot be opened", async () => {
    const { repo, versions } = fakeRepo({ s1: secret() });
    versions.set("s1:1", cipher.seal(PLAINTEXT, secretAad(B, "s1", 1)));
    const service = new VaultService(repo, localStore, ids, clock);
    expect((await service.test(await tenant([A]), "s1")).isOk).toBe(false);
    const empty = new VaultService(fakeRepo({ s1: secret() }).repo, localStore, ids, clock);
    expect((await empty.test(await tenant([A]), "s1")).isOk).toBe(false);
  });

  it("AC-04 lists metadata, enforces tenant filters and revocation rules", async () => {
    const scoped = await tenant([A]);
    const service = new VaultService(fakeRepo({ s1: secret() }).repo, localStore, ids, clock);
    expect((await service.list(scoped, { page: 1, pageSize: 20, sort: "name", order: "asc", customerId: A })).total).toBe(1);
    expect((await service.list(scoped, { page: 1, pageSize: 20, sort: "name", order: "asc", status: "revoked" })).total).toBe(1);
    await expect(service.list(scoped, { page: 1, pageSize: 20, sort: "name", order: "asc", customerId: B })).rejects.toThrow(ForbiddenException);
    await expect(service.create(scoped, { customerId: B, name: "x1", providerType: "generic", value: "v" })).rejects.toThrow(ForbiddenException);
    expect((await service.revoke(scoped, "s1")).status).toBe("revoked");
    const bound = new VaultService(fakeRepo({ s1: secret() }, 1).repo, localStore, ids, clock);
    await expect(bound.revoke(scoped, "s1")).rejects.toThrow(ConflictException);
    const registry = new SecretBindingRegistry();
    const asked: string[] = [];
    registry.register({ isSecretBound: (id) => Promise.resolve(asked.push(id) > 0 && id === "s1") });
    const jiraBound = new VaultService(fakeRepo({ s1: secret() }).repo, localStore, ids, clock, registry);
    await expect(jiraBound.revoke(scoped, "s1")).rejects.toMatchObject({ response: { reason: "secret_bound" } });
    expect(asked).toEqual(["s1"]);
    const mcpRegistry = new SecretBindingRegistry();
    mcpRegistry.register({
      isSecretBound: (id) => Promise.resolve(id === "s1"),
      bindingReason: (id) => Promise.resolve(id === "s1" ? "bound_to_customer_mcp_config" : null),
    });
    const mcpBound = new VaultService(fakeRepo({ s1: secret() }).repo, localStore, ids, clock, mcpRegistry);
    await expect(mcpBound.revoke(scoped, "s1")).rejects.toMatchObject({
      response: { reason: "bound_to_customer_mcp_config", customerId: A },
    });
    const revoked = new VaultService(fakeRepo({ s1: secret({ status: "revoked" }) }).repo, localStore, ids, clock);
    await expect(revoked.test(scoped, "s1")).rejects.toThrow(NotFoundException);
    await expect(revoked.rotate(scoped, "missing", "v")).rejects.toThrow(NotFoundException);
  });

  it("AC-04 only active same-customer secrets can be bound to repositories", async () => {
    const service = new VaultService(fakeRepo({ s1: secret(), s2: secret({ id: "s2", status: "revoked" }) }).repo, localStore, ids, clock);
    const url = REPO_URL;
    await expect(service.assertBindable("s1", A, url)).resolves.toBeUndefined();
    await expect(service.assertBindable("s1", A, "https://evil.test/x.git")).rejects.toThrow(ValidationProblem);
    await expect(service.assertBindable("s1", B, url)).rejects.toThrow(ValidationProblem);
    await expect(service.assertBindable("s2", A, url)).rejects.toThrow(ValidationProblem);
    await expect(service.assertBindable("nope", A, url)).rejects.toThrow(ValidationProblem);
  });

  it("N4 a soft-deleted customer's secrets cannot be revealed, bound, rotated or created", async () => {
    const orphan = secret({ customer: { deletedAt: NOW, slug: "acme" } });
    const { repo } = fakeRepo({ s1: orphan });
    const service = new VaultService(repo, localStore, ids, clock);
    const url = REPO_URL;
    expect(await service.revealForGit("s1", A, url)).toEqual({ kind: "unavailable" });
    await expect(service.assertBindable("s1", A, url)).rejects.toThrow(ValidationProblem);
    await expect(service.rotate(await tenant([A]), "s1", PLAINTEXT)).rejects.toThrow(NotFoundException);
    Object.assign(repo, { create: (_row: unknown, persist: (draft: SecretRow) => Promise<unknown>) => persist(orphan) });
    await expect(service.create(await tenant([A]), { customerId: A, name: "late", providerType: "github_pat", value: PLAINTEXT })).rejects.toThrow(NotFoundException);
  });

  it("AC-04 the controller delegates every route", async () => {
    const echo = new Proxy({}, { get: (_t, name) => () => Promise.resolve(name) });
    const controller = new VaultController(echo as never);
    const scoped = await tenant([A]);
    expect(await Promise.all([
      controller.list(scoped, { page: 1, pageSize: 20, sort: "name", order: "asc" }),
      controller.create(scoped, { customerId: A, name: "n1", providerType: "generic", value: "v" }),
      controller.rotate(scoped, { id: "s1" }, { value: "v" }),
      controller.test(scoped, { id: "s1" }),
      controller.revoke(scoped, { id: "s1" }),
    ])).toEqual(["list", "create", "rotate", "test", "revoke"]);
  });
});

describe("AC-04 vault repository stores ciphertext rows atomically", () => {
  it("AC-04 create, rotate, read and revoke go through secret delegates", async () => {
    const created: unknown[] = [];
    let boundCount = 2;
    const locks: unknown[] = [];
    const tx = {
      secretReference: {
        create: () => Promise.resolve(secret()),
        update: () => Promise.resolve(secret({ version: 2, status: "revoked" })),
        findUnique: () => Promise.resolve({ _count: { repositories: boundCount } }),
      },
      secretVersion: { create: (args: unknown) => Promise.resolve(created.push(args)) },
      $queryRaw: (...args: unknown[]) => Promise.resolve(locks.push(args)),
    };
    const prisma = {
      secretReference: {
        findMany: () => Promise.resolve([secret()]),
        count: () => Promise.resolve(1),
        findUnique: (args: { select?: Record<string, unknown> }) =>
          Promise.resolve("_count" in (args.select ?? {}) ? { _count: { repositories: 2 } } : secret()),
      },
      secretVersion: { findUnique: () => Promise.resolve(null) },
      $queryRaw: (...args: unknown[]) => Promise.resolve(locks.push(args)),
      $transaction: (work: unknown) => (typeof work === "function" ? (work as (t: unknown) => unknown)(tx) : Promise.all(work as Promise<unknown>[])),
    };
    const repo = new VaultRepository(prisma as never);
    const sealed = cipher.seal(PLAINTEXT, "aad");
    expect((await repo.page({ where: {}, skip: 0, take: 20, orderBy: { name: "asc" } })).total).toBe(1);
    expect(await repo.findById("s1")).toMatchObject({ id: "s1" });
    expect(await repo.findForBinding("s1")).toMatchObject({ id: "s1" });
    expect(await repo.create({ id: "s1", customerId: A, name: "n", providerType: "generic", secretKeyPath: "pending://s1", allowedHost: null }, () => Promise.resolve({ secretKeyPath: "local://x", sealed }))).toMatchObject({ id: "s1" });
    expect(await repo.rotate({ id: "s1", nextVersion: 2, rotatedAt: NOW, sealed })).toMatchObject({ version: 2 });
    expect(created).toHaveLength(2);
    expect(await repo.latestVersion("s1", 1)).toBeNull();
    const unboundElsewhere = (): Promise<string | null> => Promise.resolve(null);
    expect(await repo.revokeUnbound("s1", { deletedAt: NOW, deletedBy: "u1" }, unboundElsewhere)).toEqual({
      kind: "bound",
      reason: "bound_to_repository",
    });
    boundCount = 0;
    expect(
      await repo.revokeUnbound("s1", { deletedAt: NOW, deletedBy: "u1" }, () => Promise.resolve("bound_to_customer_mcp_config")),
    ).toEqual({ kind: "bound", reason: "bound_to_customer_mcp_config" });
    expect(await repo.revokeUnbound("s1", { deletedAt: NOW, deletedBy: "u1" }, unboundElsewhere)).toMatchObject({
      kind: "revoked",
      row: { status: "revoked" },
    });
    expect(locks).toHaveLength(4);
  });
});

const BACKSLASH_AT = "https://github.com\\@evil.test/x.git";
const CUSTOM_PORT_HOST = "git.example.cl:8443";

describe("N2/N8 git URL and allowed host hardening", () => {
  it("N2 rejects parser-differential git URLs: backslash, userinfo, whitespace, control characters, fragments", () => {
    const unsafe = [
      BACKSLASH_AT,
      "https://github.com\\evil.test/x.git",
      "https://token@github.com/x.git",
      "https://user:pw@github.com/x.git",
      "https://github.com/a b.git",
      "https://github.com/a\u0000b.git",
      "https://github.com/a.git#frag",
      "http://github.com/a.git",
      "not a url",
    ];
    for (const url of unsafe) expect(isSafeGitUrl(url), url).toBe(false);
    expect(normalizedGitUrl(BACKSLASH_AT)).toBeNull();
  });

  it("N2 hands git the normalized href (lowercase host, default port dropped)", () => {
    expect(normalizedGitUrl("HTTPS://GitHub.COM:443/Org/Repo.git")).toBe("https://github.com/Org/Repo.git");
  });

  it("N2 hostAllowed compares the parsed host and refuses unsafe URLs outright", () => {
    expect(hostAllowed("https://github.com/a.git", GITHUB)).toBe(true);
    expect(hostAllowed("https://GITHUB.com/a.git", GITHUB)).toBe(true);
    expect(hostAllowed(BACKSLASH_AT, GITHUB)).toBe(false);
    expect(hostAllowed(BACKSLASH_AT, "evil.test")).toBe(false);
    expect(hostAllowed("https://github.com@evil.test/x.git", "evil.test")).toBe(false);
    expect(hostAllowed("https://git.example.cl:8443/a.git", "git.example.cl")).toBe(false);
    expect(hostAllowed("https://git.example.cl:8443/a.git", CUSTOM_PORT_HOST)).toBe(true);
    expect(hostAllowed("https://github.com/a.git", null)).toBe(false);
  });

  it("N8 allowedHost normalizes case and rejects IP literals, localhost and internal names", () => {
    expect(allowedHostSchema.parse(" GitHub.COM ")).toBe(GITHUB);
    expect(allowedHostSchema.parse(CUSTOM_PORT_HOST)).toBe(CUSTOM_PORT_HOST);
    for (const host of ["127.0.0.1", "10.0.0.1:8443", "2130706433", "0x7f000001", "localhost", "api.localhost", "nas.local", "git.internal", "router.home.arpa", "[::1]"]) {
      expect(allowedHostSchema.safeParse(host).success, host).toBe(false);
    }
  });
});

describe("015/AC-01 LiteLLM key for generation", () => {
  it("AC-01 reveals the customer's active litellm_api_key only for its allowed host", async () => {
    const { repo } = fakeRepo({});
    const service = new VaultService(repo, localStore, ids, clock);
    const scoped = await tenant([A]);
    await service.create(scoped, { customerId: A, name: "llm", providerType: "litellm_api_key", value: PLAINTEXT, allowedHost: "llm.mas.test" });
    expect(await service.revealProviderSecret(A, "litellm_api_key", "https://llm.mas.test/v1")).toEqual({ kind: "token", token: PLAINTEXT });
    expect(await service.revealProviderSecret(A, "litellm_api_key", "https://evil.test")).toEqual({ kind: "host_mismatch" });
    expect(await service.revealProviderSecret(B, "litellm_api_key", "https://llm.mas.test")).toEqual({ kind: "unavailable" });
    expect(await service.revealProviderSecret(A, "github_pat", "https://github.com")).toEqual({ kind: "unavailable" });
  });
});
