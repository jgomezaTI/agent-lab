import type { SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import type { SSMClient } from "@aws-sdk/client-ssm";

/** SDK clients as providers so tests replace `send` with deterministic stubs (no network, no AWS). */
export const SSM_CLIENT = Symbol("SSM_CLIENT");
export const SECRETS_MANAGER_CLIENT = Symbol("SECRETS_MANAGER_CLIENT");
/** Gateway of the configured AWS backend (a disabled gateway for the local backend). */
export const SECRET_GATEWAY = Symbol("SECRET_GATEWAY");

export type SsmSender = Pick<SSMClient, "send">;
export type SecretsManagerSender = Pick<SecretsManagerClient, "send">;

/** SDK retries and socket timeouts stay inside the request transaction budget (15 s). */
export const AWS_MAX_ATTEMPTS = 2;
export const AWS_CONNECTION_TIMEOUT_MS = 2000;
export const AWS_REQUEST_TIMEOUT_MS = 5000;

/** Failure of the secret backend. `code` is stable and never carries the path or the value. */
export class SecretBackendError extends Error {
  constructor(readonly code: "not_found" | "unavailable" | "disabled") {
    super(code);
    this.name = "SecretBackendError";
  }
}

/** A read or write outside `/agentlab/<env>/<customerSlug>/`. The audit row is already written. */
export class PrefixViolationError extends Error {
  constructor() {
    super("prefix_violation");
    this.name = "PrefixViolationError";
  }
}
