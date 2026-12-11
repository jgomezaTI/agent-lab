import { Body, Controller, Delete, Get, Param, Post, Query } from "@nestjs/common";
import { idParamSchema } from "@agentlab/contracts/clients";
import { routingRuleCreateSchema, routingRuleListQuery } from "@agentlab/contracts/integrations";
import type { RoutingRuleCreate, RoutingRuleListQuery, RoutingRuleView } from "@agentlab/contracts/integrations";
import type { Page } from "@agentlab/contracts/pagination";
import { zodPipe } from "../../http/zod.pipe.js";
import { Audit } from "../audit/index.js";
import { Can } from "../auth/index.js";
import { CurrentTenant, type TenantContext } from "../authz/index.js";
import { JiraConfigService } from "./jira-config.service.js";

const RULE_FIELDS = { customerId: "customerId", ruleId: "id", jiraProjectKey: "jiraProjectKey", triggerLabel: "triggerLabel", repositoryId: "repositoryId", defaultMode: "defaultMode" } as const;

@Controller("integrations/jira/routing-rules")
export class JiraRulesController {
  constructor(private readonly integrations: JiraConfigService) {}

  @Can("integraciones:ver")
  @Get()
  list(@CurrentTenant() tenant: TenantContext, @Query(zodPipe(routingRuleListQuery)) query: RoutingRuleListQuery): Promise<Page<RoutingRuleView>> {
    return this.integrations.rules(tenant, query);
  }

  @Can("integraciones:configurar")
  @Audit("jira_intake.routing_rule_created", { entity: "JiraRoutingRule", fields: RULE_FIELDS })
  @Post()
  create(@CurrentTenant() tenant: TenantContext, @Body(zodPipe(routingRuleCreateSchema)) body: RoutingRuleCreate): Promise<RoutingRuleView> {
    return this.integrations.createRule(tenant, body);
  }

  @Can("integraciones:configurar")
  @Audit("jira_intake.routing_rule_deleted", { entity: "JiraRoutingRule", fields: RULE_FIELDS })
  @Delete(":id")
  remove(@CurrentTenant() tenant: TenantContext, @Param(zodPipe(idParamSchema)) params: { id: string }): Promise<RoutingRuleView> {
    return this.integrations.deleteRule(tenant, params.id);
  }
}
