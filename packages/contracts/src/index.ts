import { z } from "zod";
import { auditExportQuery, auditListQuery } from "./audit/index.js";
import { loginSchema, mfaConfirmSchema } from "./auth/index.js";
import { toolListQuery, toolRegisterSchema, toolStatusSchema } from "./catalog/index.js";
import {
  customerCreateSchema,
  customerListQuery,
  customerMcpConfigUpdateSchema,
  customerUpdateSchema,
  productCreateSchema,
  productUpdateSchema,
  productListQuery,
  repositoryCreateSchema,
  repositoryListQuery,
  repositoryUpdateSchema,
} from "./clients/index.js";
import {
  connectionCreateSchema,
  connectionListQuery,
  deliveryListQuery,
  jiraWebhookPayloadSchema,
  routingRuleCreateSchema,
  routingRuleListQuery,
} from "./integrations/index.js";
import { knowledgeServerListQuery, knowledgeServerRegisterSchema } from "./knowledge-mcp/index.js";
import { proposalCreateSchema, proposalListQuery } from "./mcp-factory/index.js";
import { mcpProvisionRequestSchema } from "./mcp-provisioning/index.js";
import { PROBLEM_CONTENT_TYPE, problemResponseSchema } from "./problem/index.js";
import { decisionSchema } from "./pr-governance/index.js";
import { scanRequestSchema } from "./scanner/index.js";
import { secretCreateSchema, secretListQuery, secretRotateSchema } from "./vault/index.js";

const AUTHENTICATED = "@Authenticated";
const APPEND_ONLY = "Always 405 (append-only)";
const INTEGRATIONS_VIEW = "integraciones:ver";
const REPOS_VIEW = "repositorios:ver";
const INTEGRATIONS_CONFIGURE = "integraciones:configurar";

type HttpMethod = "get" | "post" | "patch" | "put" | "delete";

interface RouteSpec {
  readonly path: string;
  readonly method: HttpMethod;
  readonly summary: string;
  readonly permission: string;
  readonly status: string;
  readonly body?: z.ZodType;
  readonly query?: z.ZodObject;
  readonly auditKey?: string;
}

function jsonSchema(schema: z.ZodType): Record<string, unknown> {
  return z.toJSONSchema(schema, { io: "input", unrepresentable: "any" });
}

function queryParameters(query: z.ZodObject | undefined): Record<string, unknown>[] {
  if (query === undefined) return [];
  return Object.entries(query.shape).map(([name, field]) => ({
    name,
    in: "query",
    required: false,
    schema: jsonSchema(field as z.ZodType),
  }));
}

function pathParameters(path: string): Record<string, unknown>[] {
  return [...path.matchAll(/\{(\w+)\}/g)].map((match) => ({
    name: match[1],
    in: "path",
    required: true,
    schema: { type: "string", format: "uuid" },
  }));
}

const PROBLEM_STATUSES = ["400", "401", "403", "404", "405", "409", "422", "500", "502", "504"] as const;

function operation(route: RouteSpec): Record<string, unknown> {
  const problems = Object.fromEntries(
    PROBLEM_STATUSES.map((status) => [status, { $ref: "#/components/responses/Problem" }]),
  );
  return {
    summary: route.summary,
    "x-permission": route.permission,
    ...(route.auditKey === undefined ? {} : { "x-audit-event": route.auditKey }),
    parameters: [...pathParameters(route.path), ...queryParameters(route.query)],
    ...(route.body === undefined
      ? {}
      : { requestBody: { required: true, content: { "application/json": { schema: jsonSchema(route.body) } } } }),
    responses: { [route.status]: { description: route.summary }, ...problems },
  };
}

const ROUTES: readonly RouteSpec[] = [
  { path: "/api/v1/health", method: "get", summary: "Liveness", permission: "@Public", status: "200" },
  { path: "/api/v1/auth/login", method: "post", summary: "Login", permission: "@Public", status: "201", body: loginSchema, auditKey: "auth.login_succeeded" },
  { path: "/api/v1/auth/refresh", method: "post", summary: "Refresh session", permission: "@Public", status: "201", auditKey: "auth.refresh" },
  { path: "/api/v1/auth/logout", method: "post", summary: "Logout", permission: AUTHENTICATED, status: "201", auditKey: "auth.logout" },
  { path: "/api/v1/auth/me", method: "get", summary: "Current session", permission: AUTHENTICATED, status: "200" },
  { path: "/api/v1/auth/mfa/enroll", method: "post", summary: "Start TOTP MFA enrollment", permission: AUTHENTICATED, status: "201", auditKey: "auth.mfa_enrolled" },
  { path: "/api/v1/auth/mfa/confirm", method: "post", summary: "Confirm TOTP MFA enrollment", permission: AUTHENTICATED, status: "201", body: mfaConfirmSchema, auditKey: "auth.mfa_enabled" },
  { path: "/api/v1/clients", method: "get", summary: "List customers", permission: "clients:ver", status: "200", query: customerListQuery },
  { path: "/api/v1/clients", method: "post", summary: "Create customer", permission: "clients:crear", status: "201", body: customerCreateSchema, auditKey: "clients.customer_created" },
  { path: "/api/v1/clients/{id}", method: "patch", summary: "Update customer", permission: "clients:editar", status: "200", body: customerUpdateSchema, auditKey: "clients.customer_updated" },
  { path: "/api/v1/clients/{id}/mcp-config", method: "patch", summary: "Update customer MCP repository defaults", permission: "clients:editar", status: "200", body: customerMcpConfigUpdateSchema, auditKey: "clients.customer_mcp_config_updated" },
  { path: "/api/v1/clients/{id}", method: "delete", summary: "Soft-delete customer", permission: "clients:eliminar", status: "200", auditKey: "clients.customer_deleted" },
  { path: "/api/v1/clients/{id}/restore", method: "post", summary: "Restore customer", permission: "clients:restaurar", status: "200", auditKey: "clients.customer_restored" },
  { path: "/api/v1/products", method: "get", summary: "List products", permission: "productos:ver", status: "200", query: productListQuery },
  { path: "/api/v1/products", method: "post", summary: "Create product", permission: "productos:crear", status: "201", body: productCreateSchema, auditKey: "clients.product_created" },
  { path: "/api/v1/products/{id}", method: "patch", summary: "Update product", permission: "productos:editar", status: "200", body: productUpdateSchema, auditKey: "clients.product_updated" },
  { path: "/api/v1/products/{id}", method: "delete", summary: "Soft-delete product", permission: "productos:eliminar", status: "200", auditKey: "clients.product_deleted" },
  { path: "/api/v1/products/{id}/restore", method: "post", summary: "Restore product", permission: "productos:restaurar", status: "200", auditKey: "clients.product_restored" },
  { path: "/api/v1/products/{productId}/mcp-repository/provision", method: "post", summary: "Provision a private GitHub MCP server repository", permission: "repositorios:provisionar", status: "201", body: mcpProvisionRequestSchema, auditKey: "mcp_provisioning.succeeded" },
  { path: "/api/v1/products/{productId}/mcp-provisioning-jobs", method: "get", summary: "List MCP repository provisioning jobs for a product", permission: REPOS_VIEW, status: "200" },
  { path: "/api/v1/repositories", method: "get", summary: "List repositories", permission: REPOS_VIEW, status: "200", query: repositoryListQuery },
  { path: "/api/v1/repositories", method: "post", summary: "Register repository", permission: "repositorios:crear", status: "201", body: repositoryCreateSchema, auditKey: "clients.repository_registered" },
  { path: "/api/v1/repositories/{id}", method: "patch", summary: "Update repository", permission: "repositorios:editar", status: "200", body: repositoryUpdateSchema, auditKey: "clients.repository_updated" },
  { path: "/api/v1/repositories/{id}", method: "delete", summary: "Soft-delete repository", permission: "repositorios:eliminar", status: "200", auditKey: "clients.repository_deleted" },
  { path: "/api/v1/repositories/{id}/restore", method: "post", summary: "Restore repository", permission: "repositorios:restaurar", status: "200", auditKey: "clients.repository_restored" },
  { path: "/api/v1/repositories/{id}/scans", method: "post", summary: "Static scan", permission: "repositorios:escanear", status: "201", body: scanRequestSchema, auditKey: "scanner.repository_scanned" },
  { path: "/api/v1/repositories/{id}/scans", method: "get", summary: "Scan snapshots", permission: REPOS_VIEW, status: "200" },
  { path: "/api/v1/secrets", method: "get", summary: "List secret metadata", permission: "secretos:ver", status: "200", query: secretListQuery },
  { path: "/api/v1/secrets", method: "post", summary: "Create secret (write-only value)", permission: "secretos:crear", status: "201", body: secretCreateSchema, auditKey: "vault.secret_created" },
  { path: "/api/v1/secrets/{id}/rotate", method: "post", summary: "Rotate secret", permission: "secretos:rotar", status: "200", body: secretRotateSchema, auditKey: "vault.secret_rotated" },
  { path: "/api/v1/secrets/{id}/test", method: "post", summary: "Test secret", permission: "secretos:probar", status: "200", auditKey: "vault.secret_tested" },
  { path: "/api/v1/secrets/{id}", method: "delete", summary: "Revoke secret", permission: "secretos:revocar", status: "200", auditKey: "vault.secret_revoked" },
  { path: "/api/v1/mcp-tools", method: "get", summary: "List MCP tools", permission: "herramientas_mcp:ver", status: "200", query: toolListQuery },
  { path: "/api/v1/mcp-tools", method: "post", summary: "Register MCP tool", permission: "herramientas_mcp:crear", status: "201", body: toolRegisterSchema, auditKey: "mcp.tool_registered" },
  { path: "/api/v1/mcp-tools/{id}/status", method: "patch", summary: "Change MCP tool status", permission: "herramientas_mcp:cambiar_estado", status: "200", body: toolStatusSchema, auditKey: "mcp.tool_status_changed" },
  { path: "/api/v1/change-proposals", method: "get", summary: "List change proposals", permission: "mcp_factory:ver", status: "200", query: proposalListQuery },
  { path: "/api/v1/change-proposals", method: "post", summary: "Request a generated change", permission: "mcp_factory:crear", status: "202", body: proposalCreateSchema, auditKey: "mcp_factory.proposal_created" },
  { path: "/api/v1/change-proposals/{id}", method: "get", summary: "Change proposal detail", permission: "mcp_factory:ver", status: "200" },
  { path: "/api/v1/change-proposals/{id}/approve", method: "post", summary: "Approve a change proposal", permission: "mcp_factory:aprobar", status: "200", body: decisionSchema, auditKey: "pr_governance.proposal_approved" },
  { path: "/api/v1/change-proposals/{id}/reject", method: "post", summary: "Reject a change proposal", permission: "mcp_factory:aprobar", status: "200", body: decisionSchema, auditKey: "pr_governance.proposal_rejected" },
  { path: "/api/v1/change-proposals/{id}/publish", method: "post", summary: "Open the PR to testing", permission: "mcp_factory:publicar", status: "200", auditKey: "pr_governance.pr_opened" },
  { path: "/api/v1/integrations/jira/webhook/{connectionId}", method: "post", summary: "Jira Automation webhook (X-AgentLab-Webhook-Secret)", permission: "@Public", status: "202", body: jiraWebhookPayloadSchema, auditKey: "jira_intake.webhook_accepted" },
  { path: "/api/v1/integrations/jira/connections", method: "get", summary: "List Jira connections", permission: INTEGRATIONS_VIEW, status: "200", query: connectionListQuery },
  { path: "/api/v1/integrations/jira/connections", method: "post", summary: "Create Jira connection", permission: INTEGRATIONS_CONFIGURE, status: "201", body: connectionCreateSchema, auditKey: "jira_intake.connection_created" },
  { path: "/api/v1/integrations/jira/connections/{id}", method: "delete", summary: "Delete Jira connection", permission: INTEGRATIONS_CONFIGURE, status: "200", auditKey: "jira_intake.connection_deleted" },
  { path: "/api/v1/integrations/jira/routing-rules", method: "get", summary: "List Jira routing rules", permission: INTEGRATIONS_VIEW, status: "200", query: routingRuleListQuery },
  { path: "/api/v1/integrations/jira/routing-rules", method: "post", summary: "Create Jira routing rule", permission: INTEGRATIONS_CONFIGURE, status: "201", body: routingRuleCreateSchema, auditKey: "jira_intake.routing_rule_created" },
  { path: "/api/v1/integrations/jira/routing-rules/{id}", method: "delete", summary: "Delete Jira routing rule", permission: INTEGRATIONS_CONFIGURE, status: "200", auditKey: "jira_intake.routing_rule_deleted" },
  { path: "/api/v1/integrations/jira/deliveries", method: "get", summary: "Jira webhook delivery history", permission: INTEGRATIONS_VIEW, status: "200", query: deliveryListQuery },
  { path: "/api/v1/integrations/vault-status", method: "get", summary: "Secret backend status", permission: INTEGRATIONS_VIEW, status: "200" },
  { path: "/api/v1/knowledge-mcp-servers", method: "get", summary: "List knowledge MCP servers", permission: "servidores_mcp:ver", status: "200", query: knowledgeServerListQuery },
  { path: "/api/v1/knowledge-mcp-servers", method: "post", summary: "Register a knowledge MCP server (probes Slide 10)", permission: "servidores_mcp:registrar", status: "201", body: knowledgeServerRegisterSchema, auditKey: "knowledge_mcp.server_registered" },
  { path: "/api/v1/knowledge-mcp-servers/{id}/sync", method: "post", summary: "Re-probe a knowledge MCP server and refresh its corpus summary", permission: "servidores_mcp:sincronizar", status: "200", auditKey: "knowledge_mcp.corpus_reindexed" },
  { path: "/healthz", method: "get", summary: "Liveness without IO", permission: "@Public", status: "200" },
  { path: "/readyz", method: "get", summary: "Readiness (database and secret backend)", permission: "@Public", status: "200" },
  { path: "/api/v1/audit-logs", method: "get", summary: "Query audit logs", permission: "auditoria:ver", status: "200", query: auditListQuery },
  { path: "/api/v1/audit-logs/export", method: "get", summary: "Export audit logs", permission: "auditoria:exportar", status: "200", query: auditExportQuery, auditKey: "audit.logs_exported" },
  { path: "/api/v1/audit-logs", method: "put", summary: APPEND_ONLY, permission: AUTHENTICATED, status: "405" },
  { path: "/api/v1/audit-logs/{id}", method: "patch", summary: APPEND_ONLY, permission: AUTHENTICATED, status: "405" },
  { path: "/api/v1/audit-logs/{id}", method: "delete", summary: APPEND_ONLY, permission: AUTHENTICATED, status: "405" },
];

function buildPaths(): Record<string, Record<string, unknown>> {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const route of ROUTES) {
    paths[route.path] = { ...paths[route.path], [route.method]: operation(route) };
  }
  return paths;
}

/** Released API version (OpenAPI `info.version` and the MCP server version). */
export const API_VERSION = "0.17.0";

export const openApiDocument = {
  openapi: "3.1.0",
  info: { title: "AgentLab API", version: API_VERSION },
  paths: buildPaths(),
  components: {
    responses: {
      Problem: {
        description: "RFC 9457 problem details",
        content: { [PROBLEM_CONTENT_TYPE]: { schema: jsonSchema(problemResponseSchema) } },
      },
    },
    securitySchemes: {
      cookieAuth: { type: "apiKey", in: "cookie", name: "access_token" },
      csrfHeader: { type: "apiKey", in: "header", name: "x-csrf-token" },
    },
  },
  security: [{ cookieAuth: [], csrfHeader: [] }],
};
