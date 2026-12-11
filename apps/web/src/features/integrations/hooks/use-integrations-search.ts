import type { IntegrationsSearch } from "@agentlab/contracts/integrations";
import { getRouteApi } from "@tanstack/react-router";

const route = getRouteApi("/integrations");
const FIRST_PAGE = 1;

export interface IntegrationsPages {
  readonly rulesPage: number;
  readonly deliveriesPage: number;
}

export function pagesFromSearch(search: IntegrationsSearch): IntegrationsPages {
  return { rulesPage: search.rulesPage ?? FIRST_PAGE, deliveriesPage: search.deliveriesPage ?? FIRST_PAGE };
}

function pageParam(page: number): number | undefined {
  return page === FIRST_PAGE ? undefined : page;
}

export function searchFromPages(pages: IntegrationsPages): IntegrationsSearch {
  return { rulesPage: pageParam(pages.rulesPage), deliveriesPage: pageParam(pages.deliveriesPage) };
}

/** Both table pages live in the URL (validated by the route's contract schema), so a link reproduces the view. */
export function useIntegrationsSearch(): readonly [IntegrationsPages, (pages: IntegrationsPages) => void] {
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const update = (pages: IntegrationsPages): void => {
    void navigate({ search: searchFromPages(pages) });
  };
  return [pagesFromSearch(search), update] as const;
}
