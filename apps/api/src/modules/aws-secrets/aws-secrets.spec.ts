import { CreateSecretCommand, GetSecretValueCommand, PutSecretValueCommand } from "@aws-sdk/client-secrets-manager";
import { GetParameterCommand, PutParameterCommand } from "@aws-sdk/client-ssm";
import { describe, expect, it } from "vitest";
import { AuditService } from "../audit/index.js";
import { PrefixViolationError, SecretBackendError } from "./aws-clients.token.js";
import { AwsSecretStore, type ExternalSecretTarget } from "./aws-secret-store.service.js";
import { gatewayFor } from "./aws-secrets.module.js";
import { DisabledGateway, SecretsManagerGateway, SsmGateway, type SecretGateway } from "./secret-gateway.service.js";

const ID = "0b8e5d0e-1c1f-4c55-9a43-6f2d7a3b9c10";
const CUSTOMER = "11111111-1111-4111-8111-111111111111";
const VALUE = ["aws", "unit", "canary", "77f0"].join("-");
const PATH = `/agentlab/prod/enaex_brasil/jira_api/${ID}`;

function named(name: string): Error {
  const error = new Error(`boom ${PATH}`);
  error.name = name;
  return error;
}

function answerSsm(command: unknown, values: Map<string, string>): Promise<unknown> | null {
  if (command instanceof GetParameterCommand) return lookup(values.get(command.input.Name ?? ""), "ParameterNotFound", (value) => ({ Parameter: { Value: value } }));
  if (command instanceof PutParameterCommand) return store(values, command.input.Name, command.input.Value);
  return null;
}

function answerSecretsManager(command: unknown, values: Map<string, string>): Promise<unknown> | null {
  if (command instanceof GetSecretValueCommand) return lookup(values.get(command.input.SecretId ?? ""), "ResourceNotFoundException", (value) => ({ SecretString: value }));
  if (command instanceof PutSecretValueCommand) {
    return values.has(command.input.SecretId ?? "") ? store(values, command.input.SecretId, command.input.SecretString) : Promise.reject(named("ResourceNotFoundException"));
  }
  if (command instanceof CreateSecretCommand) return store(values, command.input.Name, command.input.SecretString);
  return null;
}

/** Stub SDK client: records every command, answers from an in-memory map. */
function stubClient(failWith?: string): { client: { send: (command: unknown) => Promise<unknown> }; sent: unknown[]; values: Map<string, string> } {
  const sent: unknown[] = [];
  const values = new Map<string, string>();
  const client = {
    send(command: unknown): Promise<unknown> {
      sent.push(command);
      if (failWith !== undefined) return Promise.reject(named(failWith));
      return answerSsm(command, values) ?? answerSecretsManager(command, values) ?? Promise.reject(named("UnknownCommand"));
    },
  };
  return { client, sent, values };
}

function lookup(value: string | undefined, missing: string, wrap: (value: string) => unknown): Promise<unknown> {
  return value === undefined ? Promise.reject(named(missing)) : Promise.resolve(wrap(value));
}

function store(values: Map<string, string>, name: string | undefined, value: string | undefined): Promise<unknown> {
  values.set(name ?? "", value ?? "");
  return Promise.resolve({});
}

/** Real AuditService over a no-op repository: every row still passes the event-key and metadata policy. */
const AUDIT_POLICY = new AuditService({ insert: () => Promise.resolve(), insertDetached: () => Promise.resolve() } as never);

function storeOver(gateway: SecretGateway, backend = "aws_ssm"): { store: AwsSecretStore; audits: unknown[] } {
  const audits: unknown[] = [];
  const config = { get: (name: string) => ({ VAULT_BACKEND: backend, AGENTLAB_ENV: "prod" })[name] };
  const audit = { recordDetached: (row: unknown) => AUDIT_POLICY.recordDetached(row as never).then(() => audits.push(row)) };
  return { store: new AwsSecretStore(gateway, config as never, audit as never), audits };
}

function target(secretKeyPath: string): ExternalSecretTarget {
  return { customerId: CUSTOMER, customerSlug: "enaex_brasil", secretRefId: ID, secretKeyPath, actorId: "u1" };
}

describe("016/AC-03 AWS SSM and Secrets Manager stores enforce the tenant prefix", () => {
  it("AC-03 SSM writes SecureString and reads WithDecryption inside /agentlab/<env>/enaex_brasil/", async () => {
    // covers: AC-03
    const { client, sent } = stubClient();
    const { store } = storeOver(new SsmGateway(client as never));
    expect(store.locate({ customerSlug: "enaex_brasil", name: "jira_api", secretRefId: ID })).toBe(PATH);
    await store.write(target(PATH), VALUE);
    expect(await store.read(target(PATH))).toBe(VALUE);
    const [put, get] = sent as [PutParameterCommand, GetParameterCommand];
    expect(put.input).toEqual({ Name: PATH, Value: VALUE, Type: "SecureString", Overwrite: true });
    expect(get.input).toEqual({ Name: PATH, WithDecryption: true });
    expect(store.backend).toBe("aws_ssm");
  });

  it("AC-03 writes are encrypted with the AgentLab CMK: KeyId on PutParameter, KmsKeyId on CreateSecret", async () => {
    // covers: AC-03
    const KEY = "arn:aws:kms:us-east-1:123456789012:key/0f1e2d3c-4b5a-4968-8776-655443322110";
    const ssm = stubClient();
    await storeOver(new SsmGateway(ssm.client as never, KEY)).store.write(target(PATH), VALUE);
    expect((ssm.sent[0] as PutParameterCommand).input).toEqual({ Name: PATH, Value: VALUE, Type: "SecureString", Overwrite: true, KeyId: KEY });
    const sm = stubClient();
    await storeOver(new SecretsManagerGateway(sm.client as never, KEY), "aws_secrets_manager").store.write(target(PATH), VALUE);
    expect((sm.sent[1] as CreateSecretCommand).input).toEqual({ Name: PATH, SecretString: VALUE, KmsKeyId: KEY });
    const config = { get: (name: string) => ({ VAULT_BACKEND: "aws_ssm", AWS_KMS_KEY_ID: KEY })[name] };
    const wired = stubClient();
    await gatewayFor(config as never, wired.client, null).put(PATH, VALUE);
    expect((wired.sent[0] as PutParameterCommand).input.KeyId).toBe(KEY);
  });

  it("AC-03 Secrets Manager creates on the first write, then puts a new version", async () => {
    // covers: AC-03
    const { client, sent } = stubClient();
    const { store } = storeOver(new SecretsManagerGateway(client as never), "aws_secrets_manager");
    await store.write(target(PATH), VALUE);
    await store.write(target(PATH), `${VALUE}-2`);
    expect(await store.read(target(PATH))).toBe(`${VALUE}-2`);
    expect(sent.map((command) => (command as object).constructor.name)).toEqual(["PutSecretValueCommand", "CreateSecretCommand", "PutSecretValueCommand", "GetSecretValueCommand"]);
  });

  it.each([
    ["another tenant", `/agentlab/prod/enaex/jira_api/${ID}`],
    ["traversal", `/agentlab/prod/enaex_brasil/../enaex/${ID}`],
    ["another environment", `/agentlab/dev/enaex_brasil/jira_api/${ID}`],
  ])("AC-03 %s: 0 SDK calls, PrefixViolationError and an aws_secrets.prefix_violation row with the hash only", async (_label, path) => {
    // covers: AC-03
    const { client, sent } = stubClient();
    const { store, audits } = storeOver(new SsmGateway(client as never));
    await expect(store.read(target(path))).rejects.toThrow(PrefixViolationError);
    await expect(store.write(target(path), VALUE)).rejects.toThrow(PrefixViolationError);
    expect(sent).toHaveLength(0);
    expect(audits).toHaveLength(2);
    const row = audits[0] as { eventKey: string; result: string; customerId: string; metadata: Record<string, string> };
    expect([row.eventKey, row.result, row.customerId]).toEqual(["aws_secrets.prefix_violation", "denied", CUSTOMER]);
    expect(Object.keys(row.metadata)).toEqual(["attemptedPrefixFingerprint"]);
    expect(JSON.stringify(audits)).not.toContain(path);
  });

  it("maps missing values to not_found and SDK failures to a stable code without the path or the value", async () => {
    const empty = storeOver(new SsmGateway(stubClient().client as never)).store;
    await expect(empty.read(target(PATH))).rejects.toMatchObject({ code: "not_found" });
    for (const gateway of [new SsmGateway(stubClient("AccessDeniedException").client as never), new SecretsManagerGateway(stubClient("ThrottlingException").client as never)]) {
      const failing = storeOver(gateway).store;
      const error = await failing.write(target(PATH), VALUE).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(SecretBackendError);
      expect((error as Error).message).toBe("unavailable");
      await expect(failing.read(target(PATH))).rejects.toMatchObject({ code: "unavailable" });
    }
    const createFails = new SecretsManagerGateway({ send: (command: unknown) => Promise.reject(named(command instanceof PutSecretValueCommand ? "ResourceNotFoundException" : "AccessDeniedException")) } as never);
    await expect(createFails.put(PATH, VALUE)).rejects.toMatchObject({ code: "unavailable" });
    const noValue = new SsmGateway({ send: () => Promise.resolve({}) } as never);
    expect(await noValue.get(PATH)).toBeNull();
    const noString = new SecretsManagerGateway({ send: () => Promise.resolve({}) } as never);
    expect(await noString.get(PATH)).toBeNull();
  });

  it("ping: a value or 'not found' is reachable, an SDK error or the disabled gateway is down", async () => {
    const reachable = stubClient();
    const { store } = storeOver(new SsmGateway(reachable.client as never));
    expect(await store.ping()).toBe(true);
    expect((reachable.sent[0] as GetParameterCommand).input.Name).toBe("/agentlab/prod/readyz");
    expect(await storeOver(new SsmGateway(stubClient("AccessDeniedException").client as never)).store.ping()).toBe(false);
    expect(await storeOver(new DisabledGateway()).store.ping()).toBe(false);
    await expect(new DisabledGateway().put()).rejects.toMatchObject({ code: "disabled" });
  });

  it("falls back to the local backend name and the system actor when the config or actor is missing", async () => {
    const audits: { actorId: string }[] = [];
    const store = new AwsSecretStore(new DisabledGateway(), { get: () => undefined } as never, { recordDetached: (row: { actorId: string }) => Promise.resolve(audits.push(row)) } as never);
    expect(store.backend).toBe("local_dev_encrypted");
    await expect(store.read({ ...target(PATH), actorId: "" })).rejects.toThrow(PrefixViolationError);
    expect(audits[0]?.actorId).toBe("system:vault");
  });
});
