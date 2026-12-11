import { Injectable, type OnModuleInit } from "@nestjs/common";
import { SecretBindingRegistry, type SecretBindingCheck } from "../vault/index.js";
import { KnowledgeMcpRepository } from "./knowledge-mcp.repository.js";

/** A vault secret that is the bearer of a live knowledge server cannot be revoked (409 `secret_bound`, as in 016 M5). */
@Injectable()
export class KnowledgeSecretBindings implements SecretBindingCheck, OnModuleInit {
  constructor(
    private readonly registry: SecretBindingRegistry,
    private readonly repository: KnowledgeMcpRepository,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async isSecretBound(secretRefId: string): Promise<boolean> {
    return (await this.repository.liveServersUsing(secretRefId)) > 0;
  }
}
