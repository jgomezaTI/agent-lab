import { GetParameterCommand, PutParameterCommand } from "@aws-sdk/client-ssm";
import type { INestApplication } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { SSM_CLIENT } from "../src/modules/aws-secrets/index.js";
import { ADMIN_PERMISSIONS, bootApp, createUser, login, resetDatabase, seedTenant, testPrisma, type Session } from "./support/harness.e2e.js";

/** Built at runtime so no literal credential lives in the repository. */
const PLAINTEXT = ["agentlab", "aws", "canary", "9c41e7"].join("-");
const ROTATED = ["agentlab", "aws", "rotated", "52be0d"].join("-");
const AWS_ENV = { VAULT_BACKEND: "aws_ssm", AGENTLAB_ENV: "e2e", AWS_REGION: "us-east-1" } as const;
const ENV_KEYS = ["VAULT_BACKEND", "AGENTLAB_ENV", "AWS_REGION", "NODE_ENV"] as const;
const SLUG = "enaex_brasil";

/** Local SSM double: SecureString parameters in a Map; zero network calls. */
class InMemorySsm {
  readonly values = new Map<string, string>();
  readonly sent: { readonly kind: string; readonly name: string }[] = [];

  send(command: unknown): Promise<unknown> {
    if (command instanceof PutParameterCommand) {
      const name = command.input.Name ?? "";
      this.sent.push({ kind: "put", name });
      this.values.set(name, command.input.Value ?? "");
      return Promise.resolve({});
    }
    if (command instanceof GetParameterCommand) {
      const name = command.input.Name ?? "";
      this.sent.push({ kind: "get", name });
      const value = this.values.get(name);
      return value === undefined ? Promise.reject(Object.assign(new Error("missing"), { name: "ParameterNotFound" })) : Promise.resolve({ Parameter: { Value: value } });
    }
    return Promise.reject(new Error("unexpected SSM command"));
  }
}

function snapshotEnv(): Record<string, string | undefined> {
  return Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
}

function restoreEnv(saved: Record<string, string | undefined>): void {
  for (const key of ENV_KEYS) {
    const value = saved[key];
    if (value === undefined) Reflect.deleteProperty(process.env, key);
    else process.env[key] = value;
  }
}

describe("AC-03 vault secrets resolve from AWS SSM under the tenant prefix", () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let admin: Session;
  let tenant: Awaited<ReturnType<typeof seedTenant>>;
  let secretId = "";
  const ssm = new InMemorySsm();
  const saved = snapshotEnv();

  beforeAll(async () => {
    resetDatabase();
    Object.assign(process.env, AWS_ENV);
    prisma = testPrisma();
    await createUser(prisma, { email: "admin@aws.test", permissions: ADMIN_PERMISSIONS });
    app = await bootApp(undefined, [[SSM_CLIENT, ssm]]);
    admin = await login(app, "admin@aws.test");
    tenant = await seedTenant(admin, SLUG);
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
    restoreEnv(saved);
  });

  it("AC-03 writes the value to SSM under /agentlab/<env>/<customer>/ and keeps no ciphertext in Postgres", async () => {
    const res = await admin.post("/api/v1/secrets", { customerId: tenant.customerId, name: "jira-api", providerType: "jira_api_token", value: PLAINTEXT, allowedHost: "mas.atlassian.net" });
    expect(res.status).toBe(201);
    expect(res.text).not.toContain(PLAINTEXT);
    secretId = res.body.id;
    const expected = `/agentlab/e2e/${SLUG}/jira-api/${secretId}`;
    expect(ssm.sent).toEqual([{ kind: "put", name: expected }]);
    expect(ssm.values.get(expected)).toBe(PLAINTEXT);
    const row = await prisma.secretReference.findUniqueOrThrow({ where: { id: secretId } });
    expect(row.secretKeyPath).toBe(expected);
    expect(await prisma.secretVersion.count({ where: { secretRefId: secretId } })).toBe(0);
  });

  it("AC-03 rotation overwrites the same SSM parameter and still writes no secret_versions row", async () => {
    const rotated = await admin.post(`/api/v1/secrets/${secretId}/rotate`, { value: ROTATED });
    expect(rotated.status).toBe(200);
    expect(rotated.text).not.toContain(ROTATED);
    const expected = `/agentlab/e2e/${SLUG}/jira-api/${secretId}`;
    expect(ssm.sent.at(-1)).toEqual({ kind: "put", name: expected });
    expect(ssm.values.get(expected)).toBe(ROTATED);
    expect(await prisma.secretVersion.count({ where: { secretRefId: secretId } })).toBe(0);
  });

  it("AC-03 resolves the stored path through SSM for the connection test", async () => {
    const tested = await admin.post(`/api/v1/secrets/${secretId}/test`);
    expect(tested.status).toBe(200);
    expect(tested.body.isOk).toBe(true);
    expect(ssm.sent.at(-1)).toEqual({ kind: "get", name: `/agentlab/e2e/${SLUG}/jira-api/${secretId}` });
  });

  it("AC-03 refuses a tampered path outside the tenant prefix (403) before any AWS call and audits the violation", async () => {
    await prisma.secretReference.update({ where: { id: secretId }, data: { secretKeyPath: `/agentlab/e2e/otro_cliente/jira-api/${secretId}` } });
    const before = ssm.sent.length;
    const res = await admin.post(`/api/v1/secrets/${secretId}/test`);
    expect(res.status).toBe(403);
    expect(ssm.sent).toHaveLength(before);
    const rows = await prisma.auditLog.findMany({ where: { action: "aws_secrets.prefix_violation" } });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.customerId).toBe(tenant.customerId);
    expect(JSON.stringify(rows)).not.toContain("otro_cliente");
    expect(JSON.stringify(rows)).not.toContain(ROTATED);
  });
});

describe("AC-04 production refuses the local vault backend", () => {
  it("AC-04 boot fails closed with NODE_ENV=production and local_dev_encrypted", async () => {
    const saved = snapshotEnv();
    try {
      process.env["NODE_ENV"] = "production";
      process.env["VAULT_BACKEND"] = "local_dev_encrypted";
      await expect(bootApp()).rejects.toThrow("VAULT_BACKEND");
    } finally {
      restoreEnv(saved);
    }
  });
});
