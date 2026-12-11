import { proposalResponseSchema, type ProposalView } from "@agentlab/contracts/mcp-factory";
import { publishResponseSchema, type Decision, type PublishView } from "@agentlab/contracts/pr-governance";
import { useMutation, type UseMutationResult } from "@tanstack/react-query";
import { apiRequest } from "../../../shared/api/http";
import { useInvalidateProposals } from "../../mcp-factory/index";

export type DecisionOutcome = "approve" | "reject";

export interface DecisionRequest {
  readonly id: string;
  readonly outcome: DecisionOutcome;
  readonly decision: Decision;
}

/** Four eyes: the API refuses (403 `four_eyes`) when the author decides on their own proposal. */
export function useDecide(): UseMutationResult<ProposalView, Error, DecisionRequest> {
  const invalidate = useInvalidateProposals();
  return useMutation({
    mutationFn: ({ id, outcome, decision }: DecisionRequest) =>
      apiRequest({ path: `/api/v1/change-proposals/${id}/${outcome}`, method: "POST", body: decision, schema: proposalResponseSchema }),
    onSuccess: invalidate,
  });
}

export function usePublish(): UseMutationResult<PublishView, Error, string> {
  const invalidate = useInvalidateProposals();
  return useMutation({
    mutationFn: (id: string) => apiRequest({ path: `/api/v1/change-proposals/${id}/publish`, method: "POST", body: {}, schema: publishResponseSchema }),
    onSuccess: invalidate,
  });
}
