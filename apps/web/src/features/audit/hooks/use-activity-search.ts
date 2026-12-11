import { isAuditEventKey, type ActivitySearch } from "@agentlab/contracts/audit";
import { getRouteApi } from "@tanstack/react-router";
import type { ActivityFilters } from "../api/audit";

const activityRoute = getRouteApi("/activity");
const FIRST_PAGE = 1;

export function filtersFromSearch(search: ActivitySearch): ActivityFilters {
  return { page: search.page ?? FIRST_PAGE, eventKey: search.eventKey ?? "", customerId: search.customerId ?? "" };
}

export function searchFromFilters(filters: ActivityFilters): ActivitySearch {
  return {
    page: filters.page === FIRST_PAGE ? undefined : filters.page,
    eventKey: isAuditEventKey(filters.eventKey) ? filters.eventKey : undefined,
    customerId: filters.customerId === "" ? undefined : filters.customerId,
  };
}

/** Filters live in the URL (validated by the route's contract schema), so a link reproduces the view. */
export function useActivitySearch(): readonly [ActivityFilters, (next: ActivityFilters) => void] {
  const search = activityRoute.useSearch();
  const navigate = activityRoute.useNavigate();
  const update = (next: ActivityFilters): void => {
    void navigate({ search: searchFromFilters(next) });
  };
  return [filtersFromSearch(search), update] as const;
}
