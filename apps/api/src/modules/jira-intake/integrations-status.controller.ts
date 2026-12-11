import { Controller, Get, Query } from "@nestjs/common";
import { deliveryListQuery } from "@agentlab/contracts/integrations";
import type { DeliveryListQuery, DeliveryView, VaultStatusView } from "@agentlab/contracts/integrations";
import type { Page } from "@agentlab/contracts/pagination";
import { zodPipe } from "../../http/zod.pipe.js";
import { Can } from "../auth/index.js";
import { CurrentTenant, type TenantContext } from "../authz/index.js";
import { JiraConfigService } from "./jira-config.service.js";

@Controller("integrations")
export class IntegrationsStatusController {
  constructor(private readonly integrations: JiraConfigService) {}

  @Can("integraciones:ver")
  @Get("jira/deliveries")
  deliveries(@CurrentTenant() tenant: TenantContext, @Query(zodPipe(deliveryListQuery)) query: DeliveryListQuery): Promise<Page<DeliveryView>> {
    return this.integrations.deliveries(tenant, query);
  }

  /** Which secret store is active (backend + environment); never a path or a value. */
  @Can("integraciones:ver")
  @Get("vault-status")
  vaultStatus(): VaultStatusView {
    return this.integrations.vaultStatus();
  }
}
