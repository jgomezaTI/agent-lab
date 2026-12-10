import { mcpToolResponseSchema, type LifecycleStatus, type McpToolView } from "@agentlab/contracts/catalog";
import { pageResponseSchema, type Page } from "@agentlab/contracts/pagination";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { apiRequest, toQuery } from "../../../shared/api/http";

export interface ToolFilters {
  readonly page: number;
  readonly customerId: string;
  readonly lifecycleStatus: LifecycleStatus | "";
  readonly compliant: "" | "true" | "false";
}

export function useMcpTools(filters: ToolFilters): UseQueryResult<Page<McpToolView>> {
  return useQuery({
    queryKey: ["mcp-tools", filters],
    queryFn: () =>
      apiRequest({
        path: `/api/v1/mcp-tools${toQuery({ ...filters, sort: "toolName" })}`,
        schema: pageResponseSchema(mcpToolResponseSchema),
      }),
  });
}
