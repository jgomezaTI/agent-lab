import { Body, Controller, HttpCode, Param, Post } from "@nestjs/common";
import { idParamSchema } from "@agentlab/contracts/clients";
import { decisionSchema, type Decision, type PublishView } from "@agentlab/contracts/pr-governance";
import { zodPipe } from "../../http/zod.pipe.js";
import { Audit } from "../audit/index.js";
import { Can } from "../auth/index.js";
import { CurrentTenant, type TenantContext } from "../authz/index.js";
import { PrGovernanceService, type DecisionView } from "./pr-governance.service.js";

const OK = 200;

@Controller("change-proposals/:id")
export class PrGovernanceController {
  constructor(private readonly governance: PrGovernanceService) {}

  @Can("mcp_factory:aprobar")
  @Audit("pr_governance.proposal_approved", {
    entity: "ChangeProposal",
    fields: { customerId: "customerId", proposalId: "id", riskTier: "riskTier", reason: "reason" },
  })
  @HttpCode(OK)
  @Post("approve")
  approve(
    @CurrentTenant() tenant: TenantContext,
    @Param(zodPipe(idParamSchema)) params: { id: string },
    @Body(zodPipe(decisionSchema)) body: Decision,
  ): Promise<DecisionView> {
    return this.governance.decide(tenant, params.id, { outcome: "approved", reason: body.reason });
  }

  @Can("mcp_factory:aprobar")
  @Audit("pr_governance.proposal_rejected", {
    entity: "ChangeProposal",
    fields: { customerId: "customerId", proposalId: "id", reason: "reason" },
  })
  @HttpCode(OK)
  @Post("reject")
  reject(
    @CurrentTenant() tenant: TenantContext,
    @Param(zodPipe(idParamSchema)) params: { id: string },
    @Body(zodPipe(decisionSchema)) body: Decision,
  ): Promise<DecisionView> {
    return this.governance.decide(tenant, params.id, { outcome: "rejected", reason: body.reason });
  }

  /** Clone, gates, push and PR run outside the request transaction (like a repository scan). */
  @Can("mcp_factory:publicar")
  @Audit("pr_governance.pr_opened", {
    entity: "ChangeProposal",
    fields: {
      customerId: "customerId",
      proposalId: "id",
      baseBranch: "baseBranch",
      featureBranch: "featureBranch",
      targetBranch: "targetBranch",
      prNumber: "prNumber",
      prUrl: "prUrl",
    },
    isTransactional: false,
  })
  @HttpCode(OK)
  @Post("publish")
  publish(@CurrentTenant() tenant: TenantContext, @Param(zodPipe(idParamSchema)) params: { id: string }): Promise<PublishView> {
    return this.governance.publish(tenant, params.id);
  }
}
