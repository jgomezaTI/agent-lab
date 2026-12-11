export { AwsSecretsModule } from "./aws-secrets.module.js";
export { AwsSecretStore, type ExternalSecretTarget } from "./aws-secret-store.service.js";
export { PrefixViolationError, SecretBackendError, SECRETS_MANAGER_CLIENT, SSM_CLIENT } from "./aws-clients.token.js";
export { gatewayFor, secretsManagerClientFor, ssmClientFor } from "./aws-secrets.module.js";
export { DisabledGateway, SecretsManagerGateway, SsmGateway, type SecretGateway } from "./secret-gateway.service.js";
