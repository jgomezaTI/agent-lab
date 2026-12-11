import { Inject, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { VaultBackend } from "@agentlab/contracts/integrations";
import { AuditService } from "../audit/index.js";
import { PrefixViolationError, SECRET_GATEWAY, SecretBackendError } from "./aws-clients.token.js";
import type { SecretGateway } from "./secret-gateway.service.js";
import { attemptedPrefixFingerprint, buildSecretPath, isWithinPrefix } from "./secret-path.guard.js";

/** One secret of one tenant as the vault sees it. `secretKeyPath` is the stored path (reads) or the derived one (writes). */
export interface ExternalSecretTarget {
  readonly customerId: string;
  readonly customerSlug: string;
  readonly secretRefId: string;
  readonly secretKeyPath: string;
  /** Who asked (user id or `system:*`), for the violation audit row. */
  readonly actorId: string;
}

const SYSTEM_ACTOR = "system:vault";
/** Probe name inside the environment prefix: "not found" proves reachability without extra IAM actions. */
const PROBE_NAME = "readyz";

/**
 * AWS SSM / Secrets Manager store. Every read and write is checked against `/agentlab/<env>/<customerSlug>/`
 * BEFORE any SDK call; a violation writes `aws_secrets.prefix_violation` (prefix hash only) and throws.
 * Values are never logged, cached or persisted in PostgreSQL.
 */
@Injectable()
export class AwsSecretStore {
  constructor(
    @Inject(SECRET_GATEWAY) private readonly gateway: SecretGateway,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
  ) {}

  get backend(): VaultBackend {
    return this.config.get<VaultBackend>("VAULT_BACKEND") ?? "local_dev_encrypted";
  }

  /** Server-derived path for a new secret: `/agentlab/<env>/<customerSlug>/<name>/<secretRefId>`. */
  locate(parts: { readonly customerSlug: string; readonly name: string; readonly secretRefId: string }): string {
    return buildSecretPath({ environment: this.environment(), ...parts });
  }

  async write(target: ExternalSecretTarget, value: string): Promise<void> {
    await this.guard(target);
    await this.gateway.put(target.secretKeyPath, value);
  }

  async read(target: ExternalSecretTarget): Promise<string> {
    await this.guard(target);
    const value = await this.gateway.get(target.secretKeyPath);
    if (value === null) throw new SecretBackendError("not_found");
    return value;
  }

  /** Reachable when the probe answers a value or "not found"; any other error is down. */
  async ping(): Promise<boolean> {
    try {
      await this.gateway.get(`/agentlab/${this.environment()}/${PROBE_NAME}`);
      return true;
    } catch (error) {
      Logger.warn({ event: "aws_secrets.ping_failed", code: error instanceof SecretBackendError ? error.code : "unknown" }, "AwsSecretStore");
      return false;
    }
  }

  private environment(): string {
    return this.config.get<string>("AGENTLAB_ENV") ?? "";
  }

  private async guard(target: ExternalSecretTarget): Promise<void> {
    if (isWithinPrefix(target.secretKeyPath, this.environment(), target.customerSlug)) return;
    await this.audit.recordDetached({
      eventKey: "aws_secrets.prefix_violation",
      result: "denied",
      actorId: target.actorId.length > 0 ? target.actorId : SYSTEM_ACTOR,
      subjectId: target.secretRefId,
      customerId: target.customerId,
      entityType: "SecretReference",
      metadata: { attemptedPrefixFingerprint: attemptedPrefixFingerprint(target.secretKeyPath) },
    });
    throw new PrefixViolationError();
  }
}
