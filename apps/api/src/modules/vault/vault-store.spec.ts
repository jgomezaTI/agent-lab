import { GetParameterCommand, PutParameterCommand } from "@aws-sdk/client-ssm";
import { ForbiddenException, NotFoundException } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { ValidationProblem } from "../../http/problem.js";
import { TenantAccessService, type TenantContext } from "../authz/index.js";
import { AwsSecretStore, DisabledGateway, gatewayFor, SecretsManagerGateway, secretsManagerClientFor, SsmGateway, ssmClientFor } from "../aws-secrets/index.js";
import { AwsVaultStore } from "./aws-vault-store.service.js";
import { LocalSecretStore } from "./local-secret-store.service.js";
import { storeFor } from "./vault.module.js";
import { vaultPermissions } from "./vault.permissions.js";
import type { SecretRow, StoredSecret } from "./vault.repository.js";
import { VaultService } from "./vault.service.js";

const A = "11111111-1111-4111-8111-111111111111";
const ID = "0b8e5d0e-1c1f-4c55-9a43-6f2d7a3b9c10";
const NOW = new Date("2026-12-11T12:00:00.000Z");
const VALUE = ["aws", "vault", "canary", "4e1f"].join("-");
const JIRA_SITE = "https://enaex.atlassian.net";
const PATH = `/agentlab/prod/enaex_brasil/jira_api/${ID}`;

function tenant(): Promise<TenantContext> {
  const scopes = { customerIdsFor: () => Promise.resolve([A]), grant: () => Promise.resolve() };
  return new TenantAccessService(scopes as never).contextFor({ sub: "u1", scopes: vaultPermissions.actions.map((action) => `secretos:${action.code}`) });
}

function row(overrides: Partial<SecretRow> = {}): SecretRow {
  return {
    id: ID,
    customerId: A,
    name: "jira_api",
    providerType: "jira_api_token",
    secretKeyPath: PATH,
    allowedHost: "enaex.atlassian.net",
    version: 1,
    status: "active",
    lastRotatedAt: null,
    createdAt: NOW,
    customer: { deletedAt: null, slug: "enaex_brasil" },
    ...overrides,
  } as SecretRow;
}

function awsKit(stored: SecretRow = row()) {
  const values = new Map<string, string>();
  const sent: unknown[] = [];
  const client = {
    send(command: unknown): Promise<unknown> {
      sent.push(command);
      if (command instanceof PutParameterCommand) values.set(command.input.Name ?? "", command.input.Value ?? "");
      if (command instanceof GetParameterCommand) {
        const value = values.get(command.input.Name ?? "");
        return value === undefined ? Promise.reject(Object.assign(new Error("x"), { name: "ParameterNotFound" })) : Promise.resolve({ Parameter: { Value: value } });
      }
      return Promise.resolve({});
    },
  };
  const audits: { eventKey: string }[] = [];
  const config = { get: (name: string) => ({ VAULT_BACKEND: "aws_ssm", AGENTLAB_ENV: "prod" })[name] };
  const aws = new AwsSecretStore(new SsmGateway(client as never), config as never, { recordDetached: (entry: { eventKey: string }) => Promise.resolve(audits.push(entry)) } as never);
  const created: StoredSecret[] = [];
  const rotations: unknown[] = [];
  const repo = {
    create: async (_secret: unknown, persist: (draft: SecretRow) => Promise<StoredSecret>) => {
      const result = await persist(row({ secretKeyPath: `pending://${ID}` }));
      created.push(result);
      return row({ secretKeyPath: result.secretKeyPath });
    },
    findById: () => Promise.resolve(stored),
    findForBinding: () => Promise.resolve(stored),
    latestVersion: () => Promise.resolve(null),
    rotate: async (args: unknown, persist: () => Promise<unknown>, findRotationBlockReason: (id: string) => Promise<string | null>) => {
      const reason = await findRotationBlockReason('');
      if (reason !== null) return { kind: 'blocked' as const, reason };
      await persist();
      return { kind: 'rotated' as const, row: rotations.push(args) && row({ version: 2 }) };
    },
  };
  const service = new VaultService(repo as never, new AwsVaultStore(aws), { uuid: () => ID } as never, { now: () => NOW.getTime() });
  return { service, values, sent, audits, created, rotations };
}

describe("016/AC-03 vault over AWS SSM keeps values out of PostgreSQL and inside the tenant prefix", () => {
  it("AC-03 create writes the derived /agentlab/<env>/<slug>/<name>/<id> path; no ciphertext row; reveal reads it back", async () => {
    // covers: AC-03
    const run = awsKit();
    const view = await run.service.create(await tenant(), { customerId: A, name: "jira_api", providerType: "jira_api_token", value: VALUE, allowedHost: "enaex.atlassian.net" });
    expect(view.secretKeyPath).toBe(PATH);
    expect(run.created).toEqual([{ secretKeyPath: PATH, sealed: null }]);
    expect(run.values.get(PATH)).toBe(VALUE);
    expect(await run.service.revealBound({ secretRefId: ID, customerId: A, providerType: "jira_api_token", url: JIRA_SITE })).toBe(VALUE);
    expect(await run.service.revealBound({ secretRefId: ID, customerId: A, providerType: "jira_api_token", url: "https://evil.atlassian.net" })).toBeNull();
    expect(await run.service.revealBound({ secretRefId: ID, customerId: A, providerType: "jira_webhook_secret" })).toBeNull();
    const rotated = await run.service.rotate(await tenant(), ID, `${VALUE}-2`);
    expect(rotated.previousVersion).toBe(1);
    expect(run.rotations).toEqual([expect.objectContaining({ nextVersion: 2 })]);
    expect(await run.service.ping()).toBe(true);
  });

  it("AC-03 a stored path outside the tenant prefix: 403 on test and rotate, null on reveal, zero SDK calls, prefix_violation audited", async () => {
    // covers: AC-03
    const run = awsKit(row({ secretKeyPath: `/agentlab/prod/enaex/jira_api/${ID}` }));
    await expect(run.service.test(await tenant(), ID)).rejects.toThrow(ForbiddenException);
    await expect(run.service.rotate(await tenant(), ID, VALUE)).rejects.toThrow(ForbiddenException);
    expect(await run.service.revealBound({ secretRefId: ID, customerId: A, providerType: "jira_api_token", url: JIRA_SITE })).toBeNull();
    expect(run.sent).toHaveLength(0);
    expect(run.audits.map((entry) => entry.eventKey)).toEqual(Array.from({ length: 3 }, () => "aws_secrets.prefix_violation"));
  });

  it("AC-03 a slug that would escape the prefix is refused on create with 403 before any write", async () => {
    // covers: AC-03
    const run = awsKit();
    Object.assign(run.service, {
      secrets: { create: (_secret: unknown, persist: (draft: SecretRow) => Promise<StoredSecret>) => persist(row({ customer: { deletedAt: null, slug: "../enaex" } })) },
    });
    await expect(run.service.create(await tenant(), { customerId: A, name: "jira_api", providerType: "generic", value: VALUE })).rejects.toThrow();
    expect(run.sent).toHaveLength(0);
  });

  it("integration bindings: inbound secrets need no host, outbound ones need the URL host; deleted customers never bind", async () => {
    const inbound = awsKit(row({ providerType: "jira_webhook_secret", allowedHost: null }));
    await expect(inbound.service.assertBoundUsable({ secretRefId: ID, customerId: A, providerType: "jira_webhook_secret" }, "webhookSecretRefId")).resolves.toBeUndefined();
    await expect(inbound.service.assertBoundUsable({ secretRefId: ID, customerId: A, providerType: "jira_api_token", url: JIRA_SITE }, "apiCredentialRefId")).rejects.toThrow(ValidationProblem);
    const orphan = awsKit(row({ customer: { deletedAt: NOW, slug: "enaex_brasil" } }));
    await expect(orphan.service.assertBoundUsable({ secretRefId: ID, customerId: A, providerType: "jira_api_token", url: JIRA_SITE }, "apiCredentialRefId")).rejects.toThrow(ValidationProblem);
    Object.assign(orphan.service, { secrets: { create: (_s: unknown, persist: (draft: SecretRow) => Promise<StoredSecret>) => persist(row({ customer: { deletedAt: NOW, slug: "x" } })) } });
    await expect(orphan.service.create(await tenant(), { customerId: A, name: "late", providerType: "generic", value: VALUE })).rejects.toThrow(NotFoundException);
  });

  it("the store is chosen by VAULT_BACKEND and SDK clients exist only for the configured backend", async () => {
    const config = (backend?: string) => ({ get: (name: string) => ({ VAULT_BACKEND: backend, AWS_REGION: "us-east-1" })[name] }) as never;
    const local = new LocalSecretStore({ seal: () => ({ ciphertext: "c", iv: "i", authTag: "t", keyVersion: 1 }), open: () => VALUE } as never);
    const aws = new AwsVaultStore({} as never);
    expect(storeFor(config("local_dev_encrypted"), local, aws)).toBe(local);
    expect(storeFor(config(), local, aws)).toBe(local);
    expect(storeFor(config("aws_ssm"), local, aws)).toBe(aws);
    expect(ssmClientFor(config("aws_ssm"))).not.toBeNull();
    expect(ssmClientFor(config("aws_secrets_manager"))).toBeNull();
    expect(secretsManagerClientFor(config("aws_secrets_manager"))).not.toBeNull();
    expect(secretsManagerClientFor(config())).toBeNull();
    expect(gatewayFor(config("aws_ssm"), { send: () => Promise.resolve({}) }, null)).toBeInstanceOf(SsmGateway);
    expect(gatewayFor(config("aws_secrets_manager"), null, { send: () => Promise.resolve({}) })).toBeInstanceOf(SecretsManagerGateway);
    expect(gatewayFor(config("aws_ssm"), null, null)).toBeInstanceOf(DisabledGateway);
    expect(local.locate({ customerId: A, customerSlug: "x", secretRefId: ID, name: "n" })).toBe(`local://${A}/n`);
    expect(await local.ping()).toBe(true);
    const at = { customerId: A, customerSlug: "x", secretRefId: ID, name: "n", version: 1, secretKeyPath: "local://x", actorId: "u1" };
    await expect(local.read(at, null)).rejects.toThrow("vault_version_missing");
    expect(await local.read(at, { ciphertext: "c", iv: "i", authTag: "t", keyVersion: 1 } as never)).toBe(VALUE);
  });
});
