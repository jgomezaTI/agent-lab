import { SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { SSMClient } from "@aws-sdk/client-ssm";
import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { VaultBackend } from "@agentlab/contracts/integrations";
import { AuditModule } from "../audit/index.js";
import {
  AWS_CONNECTION_TIMEOUT_MS,
  AWS_MAX_ATTEMPTS,
  AWS_REQUEST_TIMEOUT_MS,
  SECRET_GATEWAY,
  SECRETS_MANAGER_CLIENT,
  SSM_CLIENT,
  type SecretsManagerSender,
  type SsmSender,
} from "./aws-clients.token.js";
import { AwsSecretStore } from "./aws-secret-store.service.js";
import { DisabledGateway, SecretsManagerGateway, SsmGateway, type SecretGateway } from "./secret-gateway.service.js";

function backendOf(config: ConfigService): VaultBackend {
  return config.get<VaultBackend>("VAULT_BACKEND") ?? "local_dev_encrypted";
}

/**
 * Region from the validated env; credentials from the default chain, which on the MAS host resolves to
 * the EC2 instance role: the env loader refuses static AWS keys and profiles for AWS backends (M3).
 */
function clientOptions(config: ConfigService): { region: string; maxAttempts: number; requestHandler: { connectionTimeout: number; requestTimeout: number } } {
  return {
    region: config.get<string>("AWS_REGION") ?? "",
    maxAttempts: AWS_MAX_ATTEMPTS,
    requestHandler: { connectionTimeout: AWS_CONNECTION_TIMEOUT_MS, requestTimeout: AWS_REQUEST_TIMEOUT_MS },
  };
}

/** SDK clients exist only for the configured backend (no AWS client at all on `local_dev_encrypted`). */
export function ssmClientFor(config: ConfigService): SsmSender | null {
  return backendOf(config) === "aws_ssm" ? new SSMClient(clientOptions(config)) : null;
}

export function secretsManagerClientFor(config: ConfigService): SecretsManagerSender | null {
  return backendOf(config) === "aws_secrets_manager" ? new SecretsManagerClient(clientOptions(config)) : null;
}

/** Writes use the customer managed key from the validated env (required outside local development). */
export function gatewayFor(config: ConfigService, ssm: SsmSender | null, secretsManager: SecretsManagerSender | null): SecretGateway {
  const backend = backendOf(config);
  const kmsKeyId = config.get<string>("AWS_KMS_KEY_ID") ?? "";
  if (backend === "aws_ssm" && ssm !== null) return new SsmGateway(ssm, kmsKeyId);
  if (backend === "aws_secrets_manager" && secretsManager !== null) return new SecretsManagerGateway(secretsManager, kmsKeyId);
  return new DisabledGateway();
}

@Module({
  imports: [AuditModule],
  providers: [
    { provide: SSM_CLIENT, inject: [ConfigService], useFactory: ssmClientFor },
    { provide: SECRETS_MANAGER_CLIENT, inject: [ConfigService], useFactory: secretsManagerClientFor },
    { provide: SECRET_GATEWAY, inject: [ConfigService, SSM_CLIENT, SECRETS_MANAGER_CLIENT], useFactory: gatewayFor },
    AwsSecretStore,
  ],
  exports: [AwsSecretStore],
})
export class AwsSecretsModule {
  readonly label = "aws-secrets";
}
