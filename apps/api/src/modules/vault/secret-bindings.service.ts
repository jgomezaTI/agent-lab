import { Injectable } from "@nestjs/common";

/** One module that can hold a secret reference (for example a Jira connection or Customer MCP config). */
export interface SecretBindingCheck {
  /** True while a live record of that module still references the secret. */
  isSecretBound(secretRefId: string): Promise<boolean>;
  /** Optional structured conflict reason when bound (defaults to `"secret_bound"`). */
  bindingReason?(secretRefId: string): Promise<string | null>;
  /**
   * Optional: true when this binding must also block rotating the secret value (for example an
   * in-flight provisioning job). Bindings without it (such as a Customer MCP config) never block rotation.
   */
  blocksRotation?(secretRefId: string): Promise<boolean>;
}

/**
 * Port for modules that depend on the vault and bind its secrets, without a vault -> module import
 * cycle: each one registers a check at init, and revocation asks all of them under the row lock.
 */
@Injectable()
export class SecretBindingRegistry {
  private readonly checks: SecretBindingCheck[] = [];

  register(check: SecretBindingCheck): void {
    this.checks.push(check);
  }

  async findBindingReason(secretRefId: string): Promise<string | null> {
    for (const check of this.checks) {
      if (check.bindingReason !== undefined) {
        const reason = await check.bindingReason(secretRefId);
        if (reason !== null) return reason;
      } else if (await check.isSecretBound(secretRefId)) {
        return "secret_bound";
      }
    }
    return null;
  }

  /** Reason reported by a binding that blocks rotation, or null when rotation is allowed. */
  async findRotationBlockReason(secretRefId: string): Promise<string | null> {
    for (const check of this.checks) {
      if (check.blocksRotation === undefined || !(await check.blocksRotation(secretRefId))) continue;
      const reason = check.bindingReason === undefined ? null : await check.bindingReason(secretRefId);
      return reason ?? "secret_bound";
    }
    return null;
  }

  async isBound(secretRefId: string): Promise<boolean> {
    return (await this.findBindingReason(secretRefId)) !== null;
  }
}
