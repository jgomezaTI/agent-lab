import { auditLogResponseSchema, type AuditLogView } from "@agentlab/contracts/audit";
import { customerResponseSchema } from "@agentlab/contracts/clients";
import { connectionResponseSchema, deliveryResponseSchema } from "@agentlab/contracts/integrations";
import { proposalResponseSchema } from "@agentlab/contracts/mcp-factory";
import { pageResponseSchema } from "@agentlab/contracts/pagination";
import { secretResponseSchema } from "@agentlab/contracts/vault";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import type { z } from "zod";
import { apiRequest, toQuery } from "../../../shared/api/http";

const STALE_MS = 30_000;
const RECENT_EVENTS = 5;

type DashboardLink = "/clients" | "/vault" | "/approvals" | "/integrations";

/** One summary card: an existing list endpoint read with pageSize=1 for its \`total\` (spec 018 FR-008, plan.md). */
export interface CountCard {
  readonly id: string;
  readonly labelKey: string;
  readonly hint: { readonly i18nKey: string };
  readonly ability: string;
  readonly linkTo: DashboardLink;
  readonly path: string;
  readonly params: Readonly<Record<string, string>>;
  readonly schema: z.ZodType;
}

export const COUNT_CARDS: readonly CountCard[] = [
  { id: "active-clients", labelKey: "dashboard.activeClients", hint: { i18nKey: "dashboard.hint.noClients" }, ability: "clients:ver", linkTo: "/clients", path: "/api/v1/clients", params: { status: "active" }, schema: customerResponseSchema },
  { id: "active-secrets", labelKey: "dashboard.activeSecrets", hint: { i18nKey: "dashboard.hint.noSecrets" }, ability: "secretos:ver", linkTo: "/vault", path: "/api/v1/secrets", params: { status: "active" }, schema: secretResponseSchema },
  { id: "pending-approvals", labelKey: "dashboard.pendingApprovals", hint: { i18nKey: "dashboard.hint.noPending" }, ability: "mcp_factory:ver", linkTo: "/approvals", path: "/api/v1/change-proposals", params: { status: "pending_approval" }, schema: proposalResponseSchema },
  { id: "jira-connections", labelKey: "dashboard.jiraConnections", hint: { i18nKey: "dashboard.hint.noConnections" }, ability: "integraciones:ver", linkTo: "/integrations", path: "/api/v1/integrations/jira/connections", params: {}, schema: connectionResponseSchema },
  { id: "failed-deliveries", labelKey: "dashboard.failedDeliveries", hint: { i18nKey: "dashboard.hint.noFailures" }, ability: "integraciones:ver", linkTo: "/integrations", path: "/api/v1/integrations/jira/deliveries", params: { status: "failed" }, schema: deliveryResponseSchema },
];

export function countPath(card: CountCard): string {
  return `${card.path}${toQuery({ ...card.params, pageSize: 1 })}`;
}

export function useCount(card: CountCard, isEnabled: boolean): UseQueryResult<number> {
  return useQuery({
    queryKey: ["home", card.id],
    queryFn: async () => (await apiRequest({ path: countPath(card), schema: pageResponseSchema(card.schema) })).total,
    enabled: isEnabled,
    staleTime: STALE_MS,
    retry: false,
  });
}

export const RECENT_ACTIVITY_PATH = `/api/v1/audit-logs${toQuery({ pageSize: RECENT_EVENTS })}`;

export function useRecentActivity(isEnabled: boolean): UseQueryResult<readonly AuditLogView[]> {
  return useQuery({
    queryKey: ["home", "recent-activity"],
    queryFn: async () => (await apiRequest({ path: RECENT_ACTIVITY_PATH, schema: pageResponseSchema(auditLogResponseSchema) })).items,
    enabled: isEnabled,
    staleTime: STALE_MS,
    retry: false,
  });
}
