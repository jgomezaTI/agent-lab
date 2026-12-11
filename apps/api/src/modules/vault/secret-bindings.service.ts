import { Injectable } from "@nestjs/common";

/** One module that can hold a secret reference (for example a Jira connection). */
export interface SecretBindingCheck {
  /** True while a live record of that module still references the secret. */
  isSecretBound(secretRefId: string): Promise<boolean>;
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

  async isBound(secretRefId: string): Promise<boolean> {
    for (const check of this.checks) {
      if (await check.isSecretBound(secretRefId)) return true;
    }
    return false;
  }
}
