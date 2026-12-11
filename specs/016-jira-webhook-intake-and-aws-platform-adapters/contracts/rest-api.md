# REST contract: 016

Schemas live in `packages/contracts/src/integrations/index.ts` (Zod 4).

## POST /api/v1/integrations/jira/webhook/:connectionId (public)
Headers: `X-AgentLab-Webhook-Secret: <secret>` (required), `Content-Type: application/json`.

Body (unknown keys stripped):
```json
{
  "deliveryId": "ABC-123-1733920000",
  "issue": {
    "key": "ABC-123",
    "fields": {
      "project": { "key": "ABC" },
      "labels": ["agentlab-mcp-tool"],
      "summary": "Listar cursos",
      "description": "texto o documento ADF"
    }
  },
  "agentlab": { "toolName": "moodle_cursos_listar" }
}
```
Responses: `202 { "deliveryId", "status": "accepted" }` (new delivery), `200 { "deliveryId", "status": "duplicate" }`, `401` problem (`unauthorized`, no reason), `422` problem.

## Connections, rules, deliveries
- `GET /integrations/jira/connections?page&pageSize&customerId` -> `Page<JiraConnectionView>` (`id, customerId, siteUrl, apiCredentialRefId, webhookSecretRefId, webhookPath, createdAt`).
- `POST /integrations/jira/connections` `{ customerId, siteUrl, apiCredentialRefId, webhookSecretRefId }` -> `201 JiraConnectionView`.
- `DELETE /integrations/jira/connections/:id` -> `200 JiraConnectionView`.
- `GET /integrations/jira/routing-rules?page&pageSize&customerId&jiraProjectKey` -> `Page<JiraRoutingRuleView>`.
- `POST /integrations/jira/routing-rules` `{ customerId, jiraProjectKey, triggerLabel, productId, repositoryId, defaultMode, shouldAutoOpenDraftPr? }` -> `201`.
- `DELETE /integrations/jira/routing-rules/:id` -> `200`.
- `GET /integrations/jira/deliveries?page&pageSize&customerId&status` -> `Page<JiraDeliveryView>`.
- `GET /integrations/vault-status` -> `{ backend, environment, isProduction }`.

## Health
- `GET /healthz` -> `200 { "status": "ok" }`.
- `GET /readyz` -> `200 { "status": "ready", "checks": { "database": "up", "vault": "up" } }` or `503 { "status": "unavailable", "checks": { ... "down" } }`.
