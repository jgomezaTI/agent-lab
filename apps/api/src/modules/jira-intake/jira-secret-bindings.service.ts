import { Injectable, type OnModuleInit } from "@nestjs/common";
import { SecretBindingRegistry, type SecretBindingCheck } from "../vault/index.js";
import { JiraIntakeRepository } from "./jira-intake.repository.js";

/** A secret used by a live Jira connection (API token or webhook secret) cannot be revoked (`secret_bound`). */
@Injectable()
export class JiraSecretBindings implements SecretBindingCheck, OnModuleInit {
  constructor(
    private readonly registry: SecretBindingRegistry,
    private readonly repository: JiraIntakeRepository,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async isSecretBound(secretRefId: string): Promise<boolean> {
    return (await this.repository.liveConnectionsUsing(secretRefId)) > 0;
  }
}
