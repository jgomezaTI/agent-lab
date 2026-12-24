import { mcpProvisionResponseSchema, type McpProvisionRequest, type McpProvisionResponse } from "@agentlab/contracts/mcp-provisioning";
import type { SecretView } from "@agentlab/contracts/vault";
import { useMutation, useQueryClient, type UseMutationResult } from "@tanstack/react-query";
import { apiRequest } from "../../../shared/api/http";

const PRODUCTS = "products";
const REPOSITORIES = "repositories";

/** Filters active Vault secrets eligible for GitHub MCP provisioning & org MCP configuration. */
export function filterGithubPatSecrets(secrets: readonly SecretView[]): readonly SecretView[] {
  return secrets.filter((secret) => secret.providerType === "github_pat" && secret.allowedHost === "github.com");
}

export function useProvisionMcpRepository(productId: string): UseMutationResult<McpProvisionResponse, Error, McpProvisionRequest> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: McpProvisionRequest) =>
      apiRequest({
        path: `/api/v1/products/${productId}/mcp-repository/provision`,
        method: "POST",
        body,
        schema: mcpProvisionResponseSchema,
      }),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: [PRODUCTS] }),
        client.invalidateQueries({ queryKey: [REPOSITORIES] }),
      ]);
    },
  });
}
