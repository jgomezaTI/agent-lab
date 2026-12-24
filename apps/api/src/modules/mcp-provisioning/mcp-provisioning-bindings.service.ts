import { Injectable, type OnModuleInit } from "@nestjs/common";
import { SecretBindingRegistry, type SecretBindingCheck } from "../vault/index.js";
import { McpProvisioningRepository } from "./mcp-provisioning.repository.js";

/** Prevents Vault revocation ONLY while a provisioning job is actively in flight (spec 025 FR-010). */
@Injectable()
export class McpProvisioningSecretBindings implements SecretBindingCheck, OnModuleInit {
  constructor(
    private readonly jobs: McpProvisioningRepository,
    private readonly registry: SecretBindingRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  isSecretBound(secretRefId: string): Promise<boolean> {
    return this.jobs.hasActiveJobForSecret(secretRefId);
  }

  blocksRotation(secretRefId: string): Promise<boolean> {
    return this.jobs.hasActiveJobForSecret(secretRefId);
  }

  async bindingReason(secretRefId: string): Promise<string | null> {
    return (await this.jobs.hasActiveJobForSecret(secretRefId)) ? "bound_to_provisioning_job" : null;
  }
}
