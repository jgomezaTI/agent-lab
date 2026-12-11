import type { ClientsSearch } from "@agentlab/contracts/clients";
import { getRouteApi } from "@tanstack/react-router";

const route = getRouteApi("/clients");
const FIRST_PAGE = 1;

export function pageFromSearch(search: ClientsSearch): number {
  return search.page ?? FIRST_PAGE;
}

export function searchFromPage(page: number): ClientsSearch {
  return { page: page === FIRST_PAGE ? undefined : page };
}

/** The page number lives in the URL (validated by the route's contract schema), so a link reproduces the view. */
export function useClientsPage(): readonly [number, (page: number) => void] {
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const update = (page: number): void => {
    void navigate({ search: searchFromPage(page) });
  };
  return [pageFromSearch(search), update] as const;
}
