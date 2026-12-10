import { pageResponseSchema, type Page } from "@agentlab/contracts/pagination";
import { secretResponseSchema, secretTestResponseSchema } from "@agentlab/contracts/vault";
import type { SecretCreate, SecretTestResult, SecretView } from "@agentlab/contracts/vault";
import { useMutation, useQuery, useQueryClient, type UseMutationResult, type UseQueryResult } from "@tanstack/react-query";
import { apiRequest, toQuery } from "../../../shared/api/http";

const SECRETS = "secrets";

export function useSecrets(page: number): UseQueryResult<Page<SecretView>> {
  return useQuery({
    queryKey: [SECRETS, page],
    queryFn: () => apiRequest({ path: `/api/v1/secrets${toQuery({ page })}`, schema: pageResponseSchema(secretResponseSchema) }),
  });
}

function useInvalidate(): () => Promise<void> {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: [SECRETS] });
}

export function useCreateSecret(): UseMutationResult<SecretView, Error, SecretCreate> {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (body: SecretCreate) => apiRequest({ path: "/api/v1/secrets", method: "POST", body, schema: secretResponseSchema }),
    onSuccess: invalidate,
  });
}

export function useRotateSecret(): UseMutationResult<SecretView, Error, { id: string; value: string }> {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, value }: { id: string; value: string }) =>
      apiRequest({ path: `/api/v1/secrets/${id}/rotate`, method: "POST", body: { value }, schema: secretResponseSchema }),
    onSuccess: invalidate,
  });
}

export function useTestSecret(): UseMutationResult<SecretTestResult, Error, string> {
  return useMutation({
    mutationFn: (id: string) => apiRequest({ path: `/api/v1/secrets/${id}/test`, method: "POST", body: {}, schema: secretTestResponseSchema }),
  });
}

export function useRevokeSecret(): UseMutationResult<SecretView, Error, string> {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => apiRequest({ path: `/api/v1/secrets/${id}`, method: "DELETE", schema: secretResponseSchema }),
    onSuccess: invalidate,
  });
}
