import { proposalAcceptedResponseSchema, proposalDetailResponseSchema, proposalResponseSchema } from "@agentlab/contracts/mcp-factory";
import type { ProposalAccepted, ProposalCreate, ProposalDetailView, ProposalStatus, ProposalView } from "@agentlab/contracts/mcp-factory";
import { pageResponseSchema, type Page } from "@agentlab/contracts/pagination";
import { useMutation, useQuery, useQueryClient, type UseMutationResult, type UseQueryResult } from "@tanstack/react-query";
import { ApiError, apiRequest, toQuery } from "../../../shared/api/http";

const MAX_RETRIES = 3;
const FIRST_SERVER_ERROR = 500;

const PROPOSALS_KEY = "change-proposals";
const PROPOSALS_PATH = "/api/v1/change-proposals";
const POLL_MS = 2000;
const IN_FLIGHT: readonly ProposalStatus[] = ["queued", "generating", "publishing"];

export interface ProposalFilters {
  readonly page: number;
  readonly status: ProposalStatus | "";
  readonly proposalId: string;
}

/** Generation and publishing run out of band: the detail polls while the job is still moving. */
export function isInFlight(status: ProposalStatus | undefined): boolean {
  return status !== undefined && IN_FLIGHT.includes(status);
}

export function useProposals(filters: ProposalFilters): UseQueryResult<Page<ProposalView>> {
  return useQuery({
    queryKey: [PROPOSALS_KEY, "list", filters.page, filters.status],
    queryFn: () =>
      apiRequest({
        path: `${PROPOSALS_PATH}${toQuery({ page: filters.page, status: filters.status, sort: "createdAt", order: "desc" })}`,
        schema: pageResponseSchema(proposalResponseSchema),
      }),
  });
}

export function useProposal(id: string): UseQueryResult<ProposalDetailView> {
  return useQuery({
    queryKey: [PROPOSALS_KEY, "detail", id],
    enabled: id !== "",
    queryFn: () => apiRequest({ path: `${PROPOSALS_PATH}/${id}`, schema: proposalDetailResponseSchema }),
    retry: (failures, error) => !(error instanceof ApiError && error.status < FIRST_SERVER_ERROR) && failures < MAX_RETRIES,
    refetchInterval: (query) => (isInFlight(query.state.data?.status) ? POLL_MS : false),
  });
}

export function useInvalidateProposals(): () => Promise<void> {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: [PROPOSALS_KEY] });
}

export function useCreateProposal(): UseMutationResult<ProposalAccepted, Error, ProposalCreate> {
  const invalidate = useInvalidateProposals();
  return useMutation({
    mutationFn: (body: ProposalCreate) => apiRequest({ path: PROPOSALS_PATH, method: "POST", body, schema: proposalAcceptedResponseSchema }),
    onSuccess: invalidate,
  });
}
