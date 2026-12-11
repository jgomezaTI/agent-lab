/** 016 e2e doubles: an in-memory Jira (no network) and helpers to wire a tenant's connection and rule. */
import request from "supertest";
import type { JiraClient, JiraCommentRequest } from "../../src/modules/jira-intake/index.js";
import type { FactoryApp } from "./factory-app.e2e.js";
import { server, type ApiBody, type ApiResponse, type Session } from "./harness.e2e.js";

const WAIT_MS = 15_000;
const POLL_MS = 50;
export const JIRA_SITE = "https://enaex.atlassian.net";
export const DELIVERIES = "/api/v1/integrations/jira/deliveries";

export class InMemoryJira implements JiraClient {
  readonly comments: JiraCommentRequest[] = [];

  addComment(comment: JiraCommentRequest): Promise<string> {
    this.comments.push(comment);
    return Promise.resolve(String(10_000 + this.comments.length));
  }
}

export interface JiraTenant {
  readonly connectionId: string;
  readonly ruleId: string;
  readonly webhookSecret: string;
  readonly credential: string;
}

/** Secrets + connection + routing rule (project LMS, label agentlab -> MCP repository) through the public API. */
export async function wireJira(session: Session, tenant: FactoryApp["tenant"], suffix: string): Promise<JiraTenant> {
  const webhookSecret = ["whsec", "e2e", suffix, "8d1c"].join("-");
  const credential = ["bot@enaex.cl", ["jira", "e2e", suffix].join("-")].join(":");
  const hook = await session.post("/api/v1/secrets", { customerId: tenant.customerId, name: `jira-hook-${suffix}`, providerType: "jira_webhook_secret", value: webhookSecret });
  const api = await session.post("/api/v1/secrets", { customerId: tenant.customerId, name: `jira-api-${suffix}`, providerType: "jira_api_token", value: credential, allowedHost: "enaex.atlassian.net" });
  const connection = await session.post("/api/v1/integrations/jira/connections", { customerId: tenant.customerId, siteUrl: JIRA_SITE, apiCredentialRefId: api.body.id, webhookSecretRefId: hook.body.id });
  const rule = await session.post("/api/v1/integrations/jira/routing-rules", {
    customerId: tenant.customerId,
    jiraProjectKey: "LMS",
    triggerLabel: "agentlab",
    productId: tenant.productId,
    repositoryId: tenant.mcpRepoId,
    defaultMode: "mcp_custom_tool",
  });
  if (connection.status !== 201 || rule.status !== 201) throw new Error(`jira wiring failed: ${String(connection.status)} ${String(rule.status)}`);
  return { connectionId: connection.body.id, ruleId: rule.body.id, webhookSecret, credential };
}

export function ticket(issueKey: string, deliveryId: string, labels: readonly string[] = ["agentlab"]): Record<string, unknown> {
  return {
    deliveryId,
    issue: {
      key: issueKey,
      fields: { project: { key: issueKey.split("-")[0] }, labels, summary: "Listar usuarios del LMS paginados [[scenario:good]]", description: "Contacto: ana.perez@enaex.cl" },
    },
    agentlab: { toolName: "moodle_usuarios_listar" },
  };
}

/** Unauthenticated POST as Jira Automation would send it. */
export async function deliver(kit: FactoryApp, connectionId: string, options: { secret?: string; body: unknown }): Promise<ApiResponse> {
  let test = request(server(kit.app)).post(`/api/v1/integrations/jira/webhook/${connectionId}`).send(options.body as object);
  if (options.secret !== undefined) test = test.set("X-AgentLab-Webhook-Secret", options.secret);
  const res = await test;
  return { status: res.status, headers: res.headers, text: res.text, body: res.body as ApiBody };
}

/** Polls the delivery history until the delivery for `issueKey` has its comment (or an error code). */
export async function settledDelivery(session: Session, issueKey: string): Promise<ApiBody> {
  const deadline = Date.now() + WAIT_MS;
  for (;;) {
    const page = await session.get(`${DELIVERIES}?pageSize=100`);
    const found = page.body.items.find((item) => item["jiraIssueKey"] === issueKey);
    if (found !== undefined && (found["jiraCommentId"] !== null || found["errorCode"] !== null)) return found;
    if (Date.now() > deadline) throw new Error(`delivery ${issueKey} not settled`);
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}
