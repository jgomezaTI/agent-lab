import { auditLogResponseSchema, type AuditExportFormat, type AuditLogView } from "@agentlab/contracts/audit";
import { pageResponseSchema, type Page } from "@agentlab/contracts/pagination";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { apiRequest, toQuery } from "../../../shared/api/http";

export interface ActivityFilters {
  readonly page: number;
  readonly eventKey: string;
  readonly customerId: string;
}

export function useAuditLogs(filters: ActivityFilters): UseQueryResult<Page<AuditLogView>> {
  return useQuery({
    queryKey: ["audit-logs", filters],
    queryFn: () => apiRequest({ path: `/api/v1/audit-logs${toQuery({ ...filters })}`, schema: pageResponseSchema(auditLogResponseSchema) }),
  });
}

/** Same filters as the table; the browser downloads it with the session cookie (GET, no CSRF needed). */
export function exportHref(format: AuditExportFormat, filters: ActivityFilters): string {
  return `/api/v1/audit-logs/export${toQuery({ format, eventKey: filters.eventKey, customerId: filters.customerId })}`;
}
