import { knowledgeServerResponseSchema, type KnowledgeServerRegister, type KnowledgeServerView } from "@agentlab/contracts/knowledge-mcp";
import { MAX_PAGE_SIZE, pageResponseSchema, type Page } from "@agentlab/contracts/pagination";
import { secretResponseSchema, type SecretView } from "@agentlab/contracts/vault";
import { useMutation, useQuery, useQueryClient, type UseMutationResult, type UseQueryResult } from "@tanstack/react-query";
import { apiRequest, toQuery } from "../../../shared/api/http";

const SERVERS_PATH = "/api/v1/knowledge-mcp-servers";
const SERVERS_KEY = "knowledge-mcp-servers";

/** Registered knowledge MCP servers (spec 017), newest first; the API scopes them to the caller's customers. */
export function useKnowledgeServers(): UseQueryResult<Page<KnowledgeServerView>> {
  return useQuery({
    queryKey: [SERVERS_KEY],
    queryFn: () => apiRequest({ path: `${SERVERS_PATH}${toQuery({ pageSize: MAX_PAGE_SIZE })}`, schema: pageResponseSchema(knowledgeServerResponseSchema) }),
  });
}

/** Active `client_service_token` secrets of one customer: only the reference is sent, the bearer stays in the vault. */
export function useServiceTokens(customerId: string): UseQueryResult<readonly SecretView[]> {
  return useQuery({
    queryKey: ["secrets", "service-tokens", customerId],
    enabled: customerId !== "",
    queryFn: async () => {
      const secrets = await apiRequest({ path: `/api/v1/secrets${toQuery({ customerId, status: "active", pageSize: MAX_PAGE_SIZE })}`, schema: pageResponseSchema(secretResponseSchema) });
      return secrets.items.filter((secret) => secret.providerType === "client_service_token");
    },
  });
}

export function useRegisterKnowledgeServer(): UseMutationResult<KnowledgeServerView, Error, KnowledgeServerRegister> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: KnowledgeServerRegister) => apiRequest({ path: SERVERS_PATH, method: "POST", body, schema: knowledgeServerResponseSchema }),
    onSuccess: () => client.invalidateQueries({ queryKey: [SERVERS_KEY] }),
  });
}

export function useSyncKnowledgeServer(): UseMutationResult<KnowledgeServerView, Error, string> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiRequest({ path: `${SERVERS_PATH}/${id}/sync`, method: "POST", schema: knowledgeServerResponseSchema }),
    onSuccess: () => client.invalidateQueries({ queryKey: [SERVERS_KEY] }),
  });
}
