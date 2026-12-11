import { CreateSecretCommand, GetSecretValueCommand, PutSecretValueCommand } from "@aws-sdk/client-secrets-manager";
import { GetParameterCommand, PutParameterCommand } from "@aws-sdk/client-ssm";
import { SecretBackendError, type SecretsManagerSender, type SsmSender } from "./aws-clients.token.js";

/** Thin port over one AWS secret service. `get` answers null when the name does not exist. */
export interface SecretGateway {
  get(name: string): Promise<string | null>;
  put(name: string, value: string): Promise<void>;
}

function errorName(error: unknown): string {
  return typeof error === "object" && error !== null && "name" in error && typeof error.name === "string" ? error.name : "";
}

/** SDK error text can echo resource names, so only a stable code leaves the gateway. */
function unavailable(): SecretBackendError {
  return new SecretBackendError("unavailable");
}

/** `{ KeyId }` / `{ KmsKeyId }` only when a customer managed key is configured (empty: the AWS managed key). */
function withKey<K extends string>(field: K, kmsKeyId: string): Partial<Record<K, string>> {
  return kmsKeyId === "" ? {} : ({ [field]: kmsKeyId } as Record<K, string>);
}

/**
 * SSM Parameter Store: SecureString parameters encrypted with the AgentLab CMK (`AWS_KMS_KEY_ID`) and
 * decrypted with the instance role's KMS grant on that key only.
 */
export class SsmGateway implements SecretGateway {
  constructor(
    private readonly client: SsmSender,
    private readonly kmsKeyId = "",
  ) {}

  async get(name: string): Promise<string | null> {
    try {
      const output = await this.client.send(new GetParameterCommand({ Name: name, WithDecryption: true }));
      return output.Parameter?.Value ?? null;
    } catch (error) {
      if (errorName(error) === "ParameterNotFound") return null;
      throw unavailable();
    }
  }

  async put(name: string, value: string): Promise<void> {
    try {
      await this.client.send(new PutParameterCommand({ Name: name, Value: value, Type: "SecureString", Overwrite: true, ...withKey("KeyId", this.kmsKeyId) }));
    } catch {
      throw unavailable();
    }
  }
}

/** Secrets Manager: `PutSecretValue` adds a version; the first write creates the secret under the AgentLab CMK. */
export class SecretsManagerGateway implements SecretGateway {
  constructor(
    private readonly client: SecretsManagerSender,
    private readonly kmsKeyId = "",
  ) {}

  async get(name: string): Promise<string | null> {
    try {
      const output = await this.client.send(new GetSecretValueCommand({ SecretId: name }));
      return output.SecretString ?? null;
    } catch (error) {
      if (errorName(error) === "ResourceNotFoundException") return null;
      throw unavailable();
    }
  }

  async put(name: string, value: string): Promise<void> {
    try {
      await this.client.send(new PutSecretValueCommand({ SecretId: name, SecretString: value }));
    } catch (error) {
      if (errorName(error) !== "ResourceNotFoundException") throw unavailable();
      await this.create(name, value);
    }
  }

  private async create(name: string, value: string): Promise<void> {
    try {
      await this.client.send(new CreateSecretCommand({ Name: name, SecretString: value, ...withKey("KmsKeyId", this.kmsKeyId) }));
    } catch {
      throw unavailable();
    }
  }
}

/** Local backend: AWS is never called. */
export class DisabledGateway implements SecretGateway {
  get(): Promise<string | null> {
    return Promise.reject(new SecretBackendError("disabled"));
  }

  put(): Promise<void> {
    return Promise.reject(new SecretBackendError("disabled"));
  }
}
