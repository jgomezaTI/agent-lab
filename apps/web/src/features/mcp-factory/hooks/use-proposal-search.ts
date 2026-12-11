import type { ProposalSearch } from "@agentlab/contracts/mcp-factory";
import { getRouteApi } from "@tanstack/react-router";
import type { ProposalFilters } from "../api/mcp-factory";

/** Pages that list change proposals; both validate their search with `proposalSearchQuery`. */
export type ProposalRoute = "/mcp-factory" | "/approvals";

const FIRST_PAGE = 1;

export function filtersFromSearch(search: ProposalSearch, fallback: ProposalFilters["status"] = ""): ProposalFilters {
  return { page: search.page ?? FIRST_PAGE, status: search.status ?? fallback, proposalId: search.proposalId ?? "" };
}

export function searchFromFilters(filters: ProposalFilters): ProposalSearch {
  return {
    page: filters.page === FIRST_PAGE ? undefined : filters.page,
    status: filters.status === "" ? undefined : filters.status,
    proposalId: filters.proposalId === "" ? undefined : filters.proposalId,
  };
}

/** Page, status filter and the open proposal live in the URL, so a link reproduces the view. */
export function useProposalSearch(
  path: ProposalRoute,
  fallback: ProposalFilters["status"] = "",
): readonly [ProposalFilters, (next: ProposalFilters) => void] {
  const route = getRouteApi(path);
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const update = (next: ProposalFilters): void => {
    void navigate({ search: searchFromFilters(next) });
  };
  return [filtersFromSearch(search, fallback), update] as const;
}
