import { auditLogResponseSchema, type AuditLogView } from "@agentlab/contracts/audit";
import { customerResponseSchema } from "@agentlab/contracts/clients";
import { connectionResponseSchema, deliveryResponseSchema } from "@agentlab/contracts/integrations";
import { proposalResponseSchema } from "@agentlab/contracts/mcp-factory";
import { MAX_PAGE_SIZE, pageResponseSchema } from "@agentlab/contracts/pagination";
import { secretResponseSchema } from "@agentlab/contracts/vault";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import type { z } from "zod";
import { apiRequest, toQuery } from "../../../shared/api/http";
import { buildSeries } from "../day-series";

const STALE_MS = 30_000;
const RECENT_EVENTS = 5;

type DashboardLink = "/clients" | "/vault" | "/approvals" | "/integrations";

/** Soft tone of a card's trend badge when its week count is above zero (spec 021 FR-016); zero is always neutral. */
export type TrendTone = "success" | "pending" | "danger";

/**
 * One summary card: an existing list endpoint read once, newest first, 100 items (spec 021 FR-017): `total` is the number and
 * the items' createdAt give the seven-day "new per day" series. No new backend endpoint.
 */
export interface CountCard {
  readonly id: string;
  readonly labelKey: string;
  readonly hint: { readonly i18nKey: string };
  readonly ability: string;
  readonly linkTo: DashboardLink;
  readonly path: string;
  readonly params: Readonly<Record<string, string>>;
  readonly schema: z.ZodType;
  readonly trend: TrendTone;
}

export const COUNT_CARDS: readonly CountCard[] = [
  { id: "active-clients", labelKey: "dashboard.activeClients", hint: { i18nKey: "dashboard.hint.noClients" }, ability: "clients:ver", linkTo: "/clients", path: "/api/v1/clients", params: { status: "active" }, schema: customerResponseSchema, trend: "success" },
  { id: "active-secrets", labelKey: "dashboard.activeSecrets", hint: { i18nKey: "dashboard.hint.noSecrets" }, ability: "secretos:ver", linkTo: "/vault", path: "/api/v1/secrets", params: { status: "active" }, schema: secretResponseSchema, trend: "success" },
  { id: "pending-approvals", labelKey: "dashboard.pendingApprovals", hint: { i18nKey: "dashboard.hint.noPending" }, ability: "mcp_factory:ver", linkTo: "/approvals", path: "/api/v1/change-proposals", params: { status: "pending_approval" }, schema: proposalResponseSchema, trend: "pending" },
  { id: "jira-connections", labelKey: "dashboard.jiraConnections", hint: { i18nKey: "dashboard.hint.noConnections" }, ability: "integraciones:ver", linkTo: "/integrations", path: "/api/v1/integrations/jira/connections", params: {}, schema: connectionResponseSchema, trend: "success" },
  { id: "failed-deliveries", labelKey: "dashboard.failedDeliveries", hint: { i18nKey: "dashboard.hint.noFailures" }, ability: "integraciones:ver", linkTo: "/integrations", path: "/api/v1/integrations/jira/deliveries", params: { status: "failed" }, schema: deliveryResponseSchema, trend: "danger" },
];

export function seriesPath(card: CountCard): string {
  return `${card.path}${toQuery({ ...card.params, sort: "createdAt", order: "desc", pageSize: MAX_PAGE_SIZE })}`;
}

export interface CardSeries {
  readonly total: number;
  /** New items per Santiago day, oldest to newest, over the last seven days. */
  readonly series: readonly number[];
  readonly weekCount: number;
}

function createdAtOf(item: unknown): string | null {
  if (typeof item !== "object" || item === null || !("createdAt" in item)) return null;
  return typeof item.createdAt === "string" ? item.createdAt : null;
}

export function toCardSeries(page: { readonly total: number; readonly items: readonly unknown[] }, now: Date): CardSeries {
  const series = buildSeries(page.items.flatMap((item) => createdAtOf(item) ?? []), now);
  return { total: page.total, series, weekCount: series.reduce((sum, value) => sum + value, 0) };
}

export function useCardSeries(card: CountCard, isEnabled: boolean): UseQueryResult<CardSeries> {
  return useQuery({
    queryKey: ["home", card.id],
    queryFn: async () => toCardSeries(await apiRequest({ path: seriesPath(card), schema: pageResponseSchema(card.schema) }), new Date()),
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
