import { repositoryResponseSchema, type RepositoryView } from "@agentlab/contracts/clients";
import { connectionResponseSchema, deliveryResponseSchema, routingRuleResponseSchema, vaultStatusResponseSchema } from "@agentlab/contracts/integrations";
import type { ConnectionCreate, DeliveryView, JiraConnectionView, RoutingRuleCreateInput, RoutingRuleView, VaultStatusView } from "@agentlab/contracts/integrations";
import { MAX_PAGE_SIZE, pageResponseSchema, type Page } from "@agentlab/contracts/pagination";
import { secretResponseSchema, type SecretView } from "@agentlab/contracts/vault";
import { useMutation, useQuery, useQueryClient, type UseMutationResult, type UseQueryResult } from "@tanstack/react-query";
import { apiRequest, toQuery } from "../../../shared/api/http";

const JIRA = "/api/v1/integrations/jira";
const CONNECTIONS = "jira-connections";
const RULES = "jira-rules";
const DELIVERIES = "jira-deliveries";

export function useConnections(): UseQueryResult<Page<JiraConnectionView>> {
  return useQuery({
    queryKey: [CONNECTIONS],
    queryFn: () => apiRequest({ path: `${JIRA}/connections${toQuery({ pageSize: MAX_PAGE_SIZE })}`, schema: pageResponseSchema(connectionResponseSchema) }),
  });
}

export function useRules(page: number): UseQueryResult<Page<RoutingRuleView>> {
  return useQuery({
    queryKey: [RULES, page],
    queryFn: () => apiRequest({ path: `${JIRA}/routing-rules${toQuery({ page })}`, schema: pageResponseSchema(routingRuleResponseSchema) }),
  });
}

export function useDeliveries(page: number): UseQueryResult<Page<DeliveryView>> {
  return useQuery({
    queryKey: [DELIVERIES, page],
    queryFn: () => apiRequest({ path: `${JIRA}/deliveries${toQuery({ page })}`, schema: pageResponseSchema(deliveryResponseSchema) }),
  });
}

export function useVaultStatus(): UseQueryResult<VaultStatusView> {
  return useQuery({
    queryKey: ["vault-status"],
    queryFn: () => apiRequest({ path: "/api/v1/integrations/vault-status", schema: vaultStatusResponseSchema }),
  });
}

/** Active secrets of one customer (metadata only), to pick the Jira credential and webhook secret. */
export function useCustomerSecrets(customerId: string): UseQueryResult<Page<SecretView>> {
  return useQuery({
    queryKey: ["secrets", "customer", customerId],
    enabled: customerId !== "",
    queryFn: () =>
      apiRequest({ path: `/api/v1/secrets${toQuery({ customerId, status: "active", pageSize: MAX_PAGE_SIZE })}`, schema: pageResponseSchema(secretResponseSchema) }),
  });
}

export function useProductRepositories(customerId: string, productId: string): UseQueryResult<Page<RepositoryView>> {
  return useQuery({
    queryKey: ["repositories", "product", productId],
    enabled: productId !== "",
    queryFn: () =>
      apiRequest({ path: `/api/v1/repositories${toQuery({ customerId, productId, pageSize: MAX_PAGE_SIZE })}`, schema: pageResponseSchema(repositoryResponseSchema) }),
  });
}

function useInvalidate(key: string): () => Promise<void> {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: [key] });
}

export function useCreateConnection(): UseMutationResult<JiraConnectionView, Error, ConnectionCreate> {
  const invalidate = useInvalidate(CONNECTIONS);
  return useMutation({
    mutationFn: (body: ConnectionCreate) => apiRequest({ path: `${JIRA}/connections`, method: "POST", body, schema: connectionResponseSchema }),
    onSuccess: invalidate,
  });
}

export function useDeleteConnection(): UseMutationResult<JiraConnectionView, Error, string> {
  const invalidate = useInvalidate(CONNECTIONS);
  return useMutation({
    mutationFn: (id: string) => apiRequest({ path: `${JIRA}/connections/${id}`, method: "DELETE", schema: connectionResponseSchema }),
    onSuccess: invalidate,
  });
}

export function useCreateRule(): UseMutationResult<RoutingRuleView, Error, RoutingRuleCreateInput> {
  const invalidate = useInvalidate(RULES);
  return useMutation({
    mutationFn: (body: RoutingRuleCreateInput) => apiRequest({ path: `${JIRA}/routing-rules`, method: "POST", body, schema: routingRuleResponseSchema }),
    onSuccess: invalidate,
  });
}

export function useDeleteRule(): UseMutationResult<RoutingRuleView, Error, string> {
  const invalidate = useInvalidate(RULES);
  return useMutation({
    mutationFn: (id: string) => apiRequest({ path: `${JIRA}/routing-rules/${id}`, method: "DELETE", schema: routingRuleResponseSchema }),
    onSuccess: invalidate,
  });
}
