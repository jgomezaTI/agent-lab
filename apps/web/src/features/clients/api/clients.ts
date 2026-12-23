import { customerResponseSchema, productResponseSchema, repositoryResponseSchema } from "@agentlab/contracts/clients";
import type {
  CustomerCreate,
  CustomerMcpConfigUpdate,
  CustomerView,
  ProductCreate,
  ProductView,
  RepositoryCreate,
  RepositoryUpdate,
  RepositoryView,
} from "@agentlab/contracts/clients";
import { MAX_PAGE_SIZE, pageResponseSchema, type Page } from "@agentlab/contracts/pagination";
import { usePermission } from "../../auth/index";
import { scanSnapshotResponseSchema, type ScanSnapshotView } from "@agentlab/contracts/scanner";
import { secretResponseSchema, type SecretView } from "@agentlab/contracts/vault";
import { useMutation, useQuery, useQueryClient, type UseMutationResult, type UseQueryResult } from "@tanstack/react-query";
import { apiRequest, toQuery } from "../../../shared/api/http";

const MAX_OPTIONS = 100;
const CUSTOMERS = "customers";
const PRODUCTS = "products";
const REPOSITORIES = "repositories";
const CUSTOMER_SECRETS = "customer-secrets";

export function useCustomers(page = 1, q = ""): UseQueryResult<Page<CustomerView>> {
  return useQuery({
    queryKey: [CUSTOMERS, page, q],
    queryFn: () =>
      apiRequest({ path: `/api/v1/clients${toQuery({ page, pageSize: MAX_OPTIONS, sort: "displayName", q })}`, schema: pageResponseSchema(customerResponseSchema) }),
  });
}

export function useProducts(customerId: string): UseQueryResult<Page<ProductView>> {
  return useQuery({
    queryKey: [PRODUCTS, customerId],
    enabled: customerId !== "",
    queryFn: () =>
      apiRequest({ path: `/api/v1/products${toQuery({ customerId, pageSize: MAX_OPTIONS })}`, schema: pageResponseSchema(productResponseSchema) }),
  });
}

export function useProductsPage(page: number, customerId = ""): UseQueryResult<Page<ProductView>> {
  return useQuery({
    queryKey: [PRODUCTS, "page", page, customerId],
    queryFn: () =>
      apiRequest({
        path: `/api/v1/products${toQuery({ page, customerId: customerId === "" ? undefined : customerId })}`,
        schema: pageResponseSchema(productResponseSchema),
      }),
  });
}

export function useCustomerSecrets(customerId: string, isEnabled: boolean): UseQueryResult<Page<SecretView>> {
  return useQuery({
    queryKey: [CUSTOMER_SECRETS, customerId],
    enabled: isEnabled && customerId !== "",
    queryFn: () =>
      apiRequest({
        path: `/api/v1/secrets${toQuery({ customerId, status: "active", pageSize: MAX_OPTIONS })}`,
        schema: pageResponseSchema(secretResponseSchema),
      }),
  });
}

export function useRepositories(page: number): UseQueryResult<Page<RepositoryView>> {
  return useQuery({
    queryKey: [REPOSITORIES, page],
    queryFn: () => apiRequest({ path: `/api/v1/repositories${toQuery({ page })}`, schema: pageResponseSchema(repositoryResponseSchema) }),
  });
}

export function useCreateCustomer(): UseMutationResult<CustomerView, Error, CustomerCreate> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: CustomerCreate) => apiRequest({ path: "/api/v1/clients", method: "POST", body, schema: customerResponseSchema }),
    onSuccess: () => client.invalidateQueries({ queryKey: [CUSTOMERS] }),
  });
}

export function useUpdateCustomerMcpConfig(customerId: string): UseMutationResult<CustomerView, Error, CustomerMcpConfigUpdate> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: CustomerMcpConfigUpdate) =>
      apiRequest({ path: `/api/v1/clients/${customerId}/mcp-config`, method: "PATCH", body, schema: customerResponseSchema }),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: [CUSTOMERS] }),
        client.invalidateQueries({ queryKey: [PRODUCTS] }),
      ]);
    },
  });
}

export function useCreateProduct(): UseMutationResult<ProductView, Error, ProductCreate> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: ProductCreate) => apiRequest({ path: "/api/v1/products", method: "POST", body, schema: productResponseSchema }),
    onSuccess: () => client.invalidateQueries({ queryKey: [PRODUCTS] }),
  });
}

export function useRegisterRepository(): UseMutationResult<RepositoryView, Error, RepositoryCreate> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: RepositoryCreate) => apiRequest({ path: "/api/v1/repositories", method: "POST", body, schema: repositoryResponseSchema }),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: [REPOSITORIES] }),
        client.invalidateQueries({ queryKey: [PRODUCTS] }),
      ]);
    },
  });
}

export function useScanRepository(): UseMutationResult<ScanSnapshotView, Error, string> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (repositoryId: string) =>
      apiRequest({ path: `/api/v1/repositories/${repositoryId}/scans`, method: "POST", body: {}, schema: scanSnapshotResponseSchema }),
    onSuccess: () => client.invalidateQueries({ queryKey: [REPOSITORIES] }),
  });
}

export function useCustomerActiveSecrets(customerId: string): UseQueryResult<Page<SecretView>> {
  const canViewSecrets = usePermission("secretos:ver");
  return useQuery({
    queryKey: ["client-secrets", customerId],
    enabled: customerId.length > 0 && canViewSecrets,
    queryFn: () =>
      apiRequest({
        path: `/api/v1/secrets${toQuery({ customerId, status: "active", pageSize: MAX_PAGE_SIZE })}`,
        schema: pageResponseSchema(secretResponseSchema),
      }),
  });
}

export function useUpdateRepository(): UseMutationResult<
  RepositoryView,
  Error,
  { readonly id: string; readonly body: RepositoryUpdate }
> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }) =>
      apiRequest({ path: `/api/v1/repositories/${id}`, method: "PATCH", body, schema: repositoryResponseSchema }),
    onSuccess: () => client.invalidateQueries({ queryKey: [REPOSITORIES] }),
  });
}
