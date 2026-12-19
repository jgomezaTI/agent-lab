import { csrfResponseSchema, mfaEnrollResponseSchema, sessionResponseSchema, type Login, type MfaConfirm, type MfaEnrollResponse, type SessionView } from "@agentlab/contracts/auth";
import { useMutation, useQuery, useQueryClient, type UseMutationResult, type UseQueryResult } from "@tanstack/react-query";
import { apiRequest } from "../../../shared/api/http";

const SESSION_KEY = ["session"] as const;

export function useSession(): UseQueryResult<SessionView> {
  return useQuery({
    queryKey: SESSION_KEY,
    queryFn: () => apiRequest({ path: "/api/v1/auth/me", schema: sessionResponseSchema }),
    retry: false,
    staleTime: 60_000,
  });
}

export function useLogin(): UseMutationResult<unknown, Error, Login> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: Login) => apiRequest({ path: "/api/v1/auth/login", method: "POST", body, schema: csrfResponseSchema }),
    onSuccess: () => client.invalidateQueries({ queryKey: SESSION_KEY }),
  });
}

export function useMfaEnroll(): UseMutationResult<MfaEnrollResponse, Error, void> {
  return useMutation({
    mutationFn: () => apiRequest({ path: "/api/v1/auth/mfa/enroll", method: "POST", body: {}, schema: mfaEnrollResponseSchema }),
  });
}

export function useMfaConfirm(): UseMutationResult<unknown, Error, MfaConfirm> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: MfaConfirm) => apiRequest({ path: "/api/v1/auth/mfa/confirm", method: "POST", body, schema: csrfResponseSchema }),
    onSuccess: () => client.invalidateQueries({ queryKey: SESSION_KEY }),
  });
}

export function useLogout(): UseMutationResult<unknown, Error, void> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => apiRequest({ path: "/api/v1/auth/logout", method: "POST", schema: csrfResponseSchema }),
    onSuccess: () => {
      client.clear();
    },
  });
}
