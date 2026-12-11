import type { ToolSearch } from "@agentlab/contracts/catalog";
import { getRouteApi } from "@tanstack/react-router";
import type { ToolFilters } from "../api/mcp-catalog";

const toolsRoute = getRouteApi("/mcp-tools");
const FIRST_PAGE = 1;

function emptyToUndefined<T extends string>(value: T | ""): T | undefined {
  return value === "" ? undefined : value;
}

function complianceFromSearch(isCompliant: boolean | undefined): ToolFilters["compliant"] {
  if (isCompliant === undefined) return "";
  return isCompliant ? "true" : "false";
}

export function filtersFromSearch(search: ToolSearch): ToolFilters {
  return {
    page: search.page ?? FIRST_PAGE,
    customerId: search.customerId ?? "",
    lifecycleStatus: search.lifecycleStatus ?? "",
    compliant: complianceFromSearch(search.compliant),
  };
}

export function searchFromFilters(filters: ToolFilters): ToolSearch {
  return {
    page: filters.page === FIRST_PAGE ? undefined : filters.page,
    customerId: emptyToUndefined(filters.customerId),
    lifecycleStatus: emptyToUndefined(filters.lifecycleStatus),
    compliant: filters.compliant === "" ? undefined : filters.compliant === "true",
  };
}

/** Filters live in the URL (validated by the route's contract schema), so a link reproduces the view. */
export function useToolSearch(): readonly [ToolFilters, (next: ToolFilters) => void] {
  const search = toolsRoute.useSearch();
  const navigate = toolsRoute.useNavigate();
  const update = (next: ToolFilters): void => {
    void navigate({ search: searchFromFilters(next) });
  };
  return [filtersFromSearch(search), update] as const;
}
