import type { VaultSearch } from "@agentlab/contracts/vault";
import { getRouteApi } from "@tanstack/react-router";

const route = getRouteApi("/vault");
const FIRST_PAGE = 1;

export function pageFromSearch(search: VaultSearch): number {
  return search.page ?? FIRST_PAGE;
}

export function searchFromPage(page: number): VaultSearch {
  return { page: page === FIRST_PAGE ? undefined : page };
}

/** The page number lives in the URL (validated by the route's contract schema), so a link reproduces the view. */
export function useVaultPage(): readonly [number, (page: number) => void] {
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const update = (page: number): void => {
    void navigate({ search: searchFromPage(page) });
  };
  return [pageFromSearch(search), update] as const;
}
