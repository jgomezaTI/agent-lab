import { Body, Controller, Get, HttpCode, Param, Post, Query } from "@nestjs/common";
import { idParamSchema } from "@agentlab/contracts/clients";
import { proposalCreateSchema, proposalListQuery } from "@agentlab/contracts/mcp-factory";
import type { ProposalAccepted, ProposalCreate, ProposalDetailView, ProposalListQuery, ProposalView } from "@agentlab/contracts/mcp-factory";
import type { Page } from "@agentlab/contracts/pagination";
import { zodPipe } from "../../http/zod.pipe.js";
import { Audit } from "../audit/index.js";
import { Can } from "../auth/index.js";
import { CurrentTenant, type TenantContext } from "../authz/index.js";
import { SensitiveThrottle } from "../throttle/index.js";
import { McpFactoryService } from "./mcp-factory.service.js";

const ACCEPTED = 202;

@Controller("change-proposals")
export class McpFactoryController {
  constructor(private readonly factory: McpFactoryService) {}

  @Can("mcp_factory:ver")
  @Get()
  list(@CurrentTenant() tenant: TenantContext, @Query(zodPipe(proposalListQuery)) query: ProposalListQuery): Promise<Page<ProposalView>> {
    return this.factory.list(tenant, query);
  }

  @Can("mcp_factory:ver")
  @Get(":id")
  detail(@CurrentTenant() tenant: TenantContext, @Param(zodPipe(idParamSchema)) params: { id: string }): Promise<ProposalDetailView> {
    return this.factory.detail(tenant, params.id);
  }

  /** LLM generation is expensive: sensitive throttle, and the work runs after the response (202). */
  @Can("mcp_factory:crear")
  @SensitiveThrottle()
  @Audit("mcp_factory.proposal_created", {
    entity: "ChangeProposal",
    fields: { customerId: "customerId", proposalId: "id", mode: "mode", repositoryId: "repositoryId", riskTier: "riskTier" },
    isTransactional: false,
  })
  @HttpCode(ACCEPTED)
  @Post()
  create(@CurrentTenant() tenant: TenantContext, @Body(zodPipe(proposalCreateSchema)) body: ProposalCreate): Promise<ProposalAccepted> {
    return this.factory.create(tenant, body);
  }
}
