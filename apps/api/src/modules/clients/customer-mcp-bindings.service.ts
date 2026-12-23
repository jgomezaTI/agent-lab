import { Injectable, type OnModuleInit } from "@nestjs/common";
import { SecretBindingRegistry, type SecretBindingCheck } from "../vault/index.js";
import { CustomersRepository } from "./customers.repository.js";

const CUSTOMER_MCP_BINDING_REASON = "bound_to_customer_mcp_config";

/** Blocks revoking a Vault credential while any non-deleted organization's MCP config references it. */
@Injectable()
export class CustomerMcpSecretBindings implements SecretBindingCheck, OnModuleInit {
  constructor(
    private readonly customers: CustomersRepository,
    private readonly registry: SecretBindingRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  isSecretBound(secretRefId: string): Promise<boolean> {
    return this.customers.isSecretBoundByCustomer(secretRefId);
  }

  async bindingReason(secretRefId: string): Promise<string | null> {
    return (await this.customers.isSecretBoundByCustomer(secretRefId)) ? CUSTOMER_MCP_BINDING_REASON : null;
  }
}
